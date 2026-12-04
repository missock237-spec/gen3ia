import "server-only";

/**
 * RECONNAISSANCE ONNX — pont vers les modèles entraînés à GRANDE ÉCHELLE sur
 * GPU Colab (notebook `colab/gen3-entrainement-colab.ipynb`, demande
 * propriétaire 2026-12-04 : « entraîner gen3 à grande échelle avec un GPU »).
 *
 * Le notebook exporte des ResNet-18 (image 3×224×224, audio mel 3×128×128,
 * vidéo 16×3×224×224) + un DistilBERT d'intention, avec leurs étiquettes
 * `*-etiquettes.json` dans lib/neural/entrainement-datasets/modeles/. Ce
 * module les charge via onnxruntime-node (import DYNAMIQUE — le paquet peut
 * être absent) en appliquant LE MÊME PRÉTRAITEMENT qu'au training (ImageNet,
 * mel 128×128, 16 trames ffmpeg).
 *
 * FAIL-SOFT DE BOUT EN BOUT : sans onnxruntime-node, sans modèle présent ou
 * sur entrée illisible → null et les classifieurs CPU gen3
 * (classifieur-softmax.ts) restent actifs. Un modèle GPU manquant ne casse
 * JAMAIS le moteur. L'exactitude renvoyée est celle mesurée au notebook
 * (traçabilité honnête, jamais gonflée).
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

export interface EtiquettesOnnx {
  nom: string;
  modalite: string;
  type: string;
  classes: readonly string[];
  metriques: { exactitude: number; source?: string };
  entree: readonly number[] | string;
}

export interface PredictionOnnx {
  classe: string;
  confiance: number;
  /** Exactitude TEST mesurée au notebook (traçabilité honnête). */
  exactitudeEntrainement: number;
  top: ReadonlyArray<{ classe: string; score: number }>;
}

const DOSSIER_MODELES = join(process.cwd(), "lib/neural/entrainement-datasets/modeles");

interface SessionChargee {
  session: import("onnxruntime-node").InferenceSession;
  ort: typeof import("onnxruntime-node");
  etiquettes: EtiquettesOnnx;
}

const cacheSessions = new Map<string, Promise<SessionChargee | null> | null>();

/** Charge (et met en cache) une session ONNX + ses étiquettes, fail-soft.
 *  InferenceSession.create est ASYNCHRONE — la promesse est mémorisée. */
function chargerModele(nom: string): Promise<SessionChargee | null> {
  const enCache = cacheSessions.get(nom);
  if (enCache) return enCache;
  if (enCache === null) return Promise.resolve(null); // déjà tenté et absent
  const charge = (async (): Promise<SessionChargee | null> => {
    try {
      const ort = await import("onnxruntime-node");
      const chemin = join(DOSSIER_MODELES, `${nom}.onnx`);
      const cheminEtiquettes = join(DOSSIER_MODELES, `${nom}-etiquettes.json`);
      if (!existsSync(chemin) || !existsSync(cheminEtiquettes)) return null;
      const session = await ort.InferenceSession.create(chemin, { executionProviders: ["cpu"] });
      const etiquettes = JSON.parse(readFileSync(cheminEtiquettes, "utf8")) as EtiquettesOnnx;
      return { session, ort, etiquettes };
    } catch {
      return null; // fail-soft : paquet ou fichier absent, modèle illisible
    }
  })();
  cacheSessions.set(nom, charge);
  return charge;
}

/** Softmax honnête sur les logits renvoyés par la session. */
function meilleurDe(logits: { data: Float32Array; dims: readonly number[] }, etiquettes: EtiquettesOnnx): PredictionOnnx {
  const largeur = Math.min(logits.dims.at(-1) ?? etiquettes.classes.length, etiquettes.classes.length);
  const scores = Array.from({ length: largeur }, (_, i) => ({ classe: etiquettes.classes[i]!, score: logits.data[i]! }));
  const max = Math.max(...scores.map((s) => s.score));
  const exps = scores.map((s) => Math.exp(s.score - max));
  const somme = exps.reduce((a, b) => a + b, 0) || 1;
  const probas = scores.map((s, i) => ({ classe: s.classe, score: exps[i]! / somme }))
    .sort((a, b) => b.score - a.score);
  return {
    classe: probas[0]!.classe,
    confiance: Math.round(probas[0]!.score * 1000) / 1000,
    exactitudeEntrainement: etiquettes.metriques.exactitude,
    top: probas.slice(0, 3),
  };
}

async function executer(
  charge: SessionChargee,
  nomEntree: string,
  forme: readonly number[],
  donnees: Float32Array,
): Promise<PredictionOnnx | null> {
  try {
    const tensor = new charge.ort.Tensor("float32", donnees, [...forme]);
    const sorties = await charge.session.run({ [nomEntree]: tensor });
    const cle = charge.session.outputNames[0] ?? Object.keys(sorties)[0]!;
    const brut = sorties[cle] as unknown as { data: Float32Array; dims: readonly number[] };
    return meilleurDe(brut, charge.etiquettes);
  } catch {
    return null;
  }
}

/* ─── IMAGE (3×224×224, normalisation ImageNet — même prétraitement qu'au GPU) ─── */
const MOYENNES = [0.485, 0.456, 0.406];
const ECARTS = [0.229, 0.224, 0.225];

export async function reconnaitreImageOnnx(buffer: Buffer, nomModele = "objets"): Promise<PredictionOnnx | null> {
  const charge = await chargerModele(nomModele);
  if (!charge) return null;
  try {
    const { data } = await sharp(buffer, { failOn: "none" }).resize(224, 224, { fit: "fill" })
      .removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixels = new Float32Array(3 * 224 * 224);
    for (let i = 0; i < 224 * 224; i++) {
      for (let c = 0; c < 3; c++) pixels[c * 224 * 224 + i] = (data[i * 3 + c]! / 255 - MOYENNES[c]!) / ECARTS[c]!;
    }
    return await executer(charge, charge.session.inputNames[0] ?? "pixels", [1, 3, 224, 224], pixels);
  } catch {
    return null;
  }
}

/* ─── AUDIO : mel 128×128 (4 s) réimplémenté en TS PUR sur la FFT existante ─── */
const NB_MELS = 128;

const hzVersMel = (f: number): number => 2595 * Math.log10(1 + f / 700);
const melVersHz = (m: number): number => 700 * (Math.pow(10, m / 2595) - 1);
const BORNES_MEL = Array.from({ length: NB_MELS + 2 }, (_, i) =>
  melVersHz((hzVersMel(80) * (NB_MELS + 1) + hzVersMel(8000) * i) / (NB_MELS + 1)));

function fftRadix2(re: number[], im: number[]): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wRe = Math.cos(angle), wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k]!, uIm = im[i + k]!;
        const vRe = re[i + k + len / 2]! * curRe - im[i + k + len / 2]! * curIm;
        const vIm = re[i + k + len / 2]! * curIm + im[i + k + len / 2]! * curRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/** Spectrogramme mel 128×128 (128 trames × 128 bandes, fenêtre 1024/Hann). */
function spectreMel(pcm: Float32Array, fe: number): Float32Array {
  const N = 1024;
  const hop = 512;
  const nbTrames = 128;
  const sortie = new Float32Array(NB_MELS * NB_MELS);
  const tramesUtilisees = Math.max(1, Math.min(nbTrames, Math.floor((pcm.length - N) / hop) + 1));
  const depart0 = Math.max(0, Math.floor((pcm.length - tramesUtilisees * hop) / 2));
  for (let t = 0; t < tramesUtilisees; t++) {
    const depart = depart0 + t * hop;
    if (depart + N > pcm.length) break;
    const re = new Array<number>(N).fill(0);
    const im = new Array<number>(N).fill(0);
    for (let i = 0; i < N; i++) {
      const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
      re[i] = pcm[depart + i]! * hann;
    }
    fftRadix2(re, im);
    const bins = N / 2;
    const spectre = new Float64Array(bins);
    for (let k = 0; k < bins; k++) spectre[k] = (re[k]! ** 2 + im[k]! ** 2) / N;
    for (let m = 0; m < NB_MELS; m++) {
      const kBas = Math.max(1, Math.floor(BORNES_MEL[m]! / (fe / N)));
      const kCentre = Math.floor(BORNES_MEL[m + 1]! / (fe / N));
      const kHaut = Math.min(bins - 1, Math.ceil(BORNES_MEL[m + 2]! / (fe / N)));
      let e = 0;
      for (let k = kBas; k <= kHaut; k++) {
        const poids = k <= kCentre ? (k - kBas) / Math.max(1, kCentre - kBas) : (kHaut - k) / Math.max(1, kHaut - kCentre);
        if (poids > 0) e += poids * spectre[k]!;
      }
      sortie[t * NB_MELS + m] = 10 * Math.log10(Math.max(1e-12, e));
    }
  }
  return sortie;
}

export async function reconnaitreAudioOnnx(buffer: Buffer, nomModele = "langues"): Promise<PredictionOnnx | null> {
  const charge = await chargerModele(nomModele);
  if (!charge) return null;
  try {
    const { execFileSync } = await import("node:child_process");
    const brut = execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0",
      "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], { maxBuffer: 64 * 1024 * 1024, input: buffer }) as Buffer;
    const pcm = new Float32Array(brut.length >> 2);
    for (let i = 0; i < pcm.length; i++) pcm[i] = brut.readFloatLE(i * 4);
    if (pcm.length < 4096) return null;
    const mel = spectreMel(pcm, 16000);
    // Normalisation par la moyenne/écart globaux (comme DsAudio du notebook).
    let m = 0;
    for (const v of mel) m += v;
    m /= mel.length;
    let v = 0;
    for (const val of mel) v += (val - m) ** 2;
    const ecart = Math.sqrt(v / mel.length) || 1;
    for (let i = 0; i < mel.length; i++) mel[i] = (mel[i]! - m) / ecart;
    const entree = new Float32Array(3 * 128 * 128);
    for (let i = 0; i < 128 * 128; i++) {
      for (let c = 0; c < 3; c++) entree[c * 128 * 128 + i] = mel[i]!;
    }
    return await executer(charge, charge.session.inputNames[0] ?? "pixels", [1, 3, 128, 128], entree);
  } catch {
    return null;
  }
}

/* ─── VIDÉO : 16 trames uniformes (ffmpeg image2pipe) → ResNet late fusion ─── */
export async function reconnaitreActionOnnx(cheminVideo: string, nomModele = "actions"): Promise<PredictionOnnx | null> {
  const charge = await chargerModele(nomModele);
  if (!charge) return null;
  try {
    const { execFileSync } = await import("node:child_process");
    const brut = execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", cheminVideo,
      "-vf", "fps=16,scale=224:224", "-frames:v", "16", "-f", "image2pipe", "-vcodec", "mjpeg", "-"],
      { maxBuffer: 32 * 1024 * 1024 }) as Buffer;
    const meta = await sharp(brut, { failOn: "none" }).metadata();
    const canaux = meta.channels ?? 3;
    const parTrame = 224 * 224 * canaux;
    const nbTrames = Math.min(16, Math.floor(brut.length / parTrame));
    if (nbTrames === 0) return null;
    const entree = new Float32Array(16 * 3 * 224 * 224);
    for (let t = 0; t < nbTrames; t++) {
      const { data } = await sharp(brut, { failOn: "none" })
        .extract({ left: 0, top: t * 224, width: 224, height: 224 })
        .removeAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let i = 0; i < 224 * 224; i++) {
        for (let c = 0; c < 3; c++) {
          entree[t * 3 * 224 * 224 + c * 224 * 224 + i] = (data[i * 3 + c]! / 255 - MOYENNES[c]!) / ECARTS[c]!;
        }
      }
    }
    return await executer(charge, charge.session.inputNames[0] ?? "trames", [1, 16, 3, 224, 224], entree);
  } catch {
    return null;
  }
}

/** Réinitialise le cache des sessions ONNX (tests / rechargement à chaud). */
export function reinitialiserCacheOnnx(): void {
  cacheSessions.clear();
}
