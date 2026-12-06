import "server-only";

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  AutoTokenizer,
  StyleTextToSpeech2Model,
  Tensor,
  env,
} from "@huggingface/transformers";

import { METADONNEES_VOIX, VOIX_DEFAUT, type VoixLocale, estVoixLocale } from "./voix-locales";

/**
 * MOTEUR TTS LOCAL — voix neuronale Kokoro-82M, 100 % interne.
 *
 * La parole humaine de Gen3 est produite par un modèle neural TTS DÉDIÉ
 * dont les poids sont VENDUS dans le dépôt (public/models/kokoro —
 * Kokoro-82M v1.0 quantisé q8, ~92 Mo + voix 0,5 Mo) et par une
 * phonémisation espeak-ng LOCALE (binaire système, aucune API). Aucune
 * requête réseau : `env.allowRemoteModels = false` verrouille le chargement
 * hors ligne, aucun point de code ne construit d'URL distante.
 *
 * Chaîne (validée de bout en bout) :
 *   texte → normalisation (lexique de marque) → espeak-ng --ipa (fr-fr /
 *   en-us / en-gb) → nettoyage vers le vocabulaire Kokoro → tokenizer →
 *   StyleTextToSpeech2 (vecteur de style = voix .bin vendue) → PCM 24 kHz →
 *   WAV PCM16 (+ transposition ffmpeg locale pour la voix masculine FR).
 *
 * Honnêteté : les limites sont documentées dans les métadonnées (voix
 * masculine FR dérivée par transposition, accents régionaux absents) —
 * jamais de faux « réalisme Edge ».
 */

/** Répertoire des poids vendus (servis aussi au navigateur via /models/kokoro). */
export const DIR_POIDS_TTS = join(process.cwd(), "public", "models", "kokoro");

const FREQUENCE_ECHANTILLONNAGE = 24_000;
const TAILLE_STYLE = 256;
const MAX_ENTREES = 509; // plafond d'entrées du tokenizer Kokoro (2 tokens spéciaux déduits)
const MAX_CARACTERES = 4000;
/** Lexique de prononciation des marques/noms propres (avant phonémisation). */
const LEXIQUE_PRONONCIATION: ReadonlyArray<[RegExp, string]> = [
  [/gen3ia/gi, "génésia"],
  [/gen3/gi, "gén trois"],
  [/kokoro/gi, "kokoro"],
];

/* ------------------------------------------------------------------ */
/* Chargement hors ligne du modèle (singleton, paresseux)              */
/* ------------------------------------------------------------------ */

let chargement: Promise<{ modele: StyleTextToSpeech2Model; tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>> }> | null = null;

function poidsPresents(): boolean {
  return (
    existsSync(join(DIR_POIDS_TTS, "config.json")) &&
    existsSync(join(DIR_POIDS_TTS, "tokenizer.json")) &&
    existsSync(join(DIR_POIDS_TTS, "onnx", "model_quantized.onnx"))
  );
}

function chargerModele() {
  if (!chargement) {
    if (!poidsPresents()) {
      throw new Error("Poids TTS locaux absents (public/models/kokoro) — moteur de parole indisponible.");
    }
    // Verrouillage hors ligne : aucun chargement distant possible.
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.useFS = true;
    chargement = (async () => {
      const tokenizer = await AutoTokenizer.from_pretrained(DIR_POIDS_TTS);
      const modele = await StyleTextToSpeech2Model.from_pretrained(DIR_POIDS_TTS, { dtype: "q8" });
      return { modele, tokenizer };
    })();
  }
  return chargement;
}

/* ------------------------------------------------------------------ */
/* Phonémisation espeak-ng locale                                       */
/* ------------------------------------------------------------------ */

let binaireEspeak: string | null | undefined;

/** Résout le binaire espeak-ng (une seule fois) : env ESPEAK_NG_PATH puis PATH. */
function resoudreEspeak(): string | null {
  if (binaireEspeak !== undefined) return binaireEspeak;
  const candidats = [process.env.ESPEAK_NG_PATH, "espeak-ng"].filter(Boolean) as string[];
  for (const candidat of candidats) {
    try {
      execFileSync(candidat, ["--version"], { stdio: "ignore" });
      binaireEspeak = candidat;
      return binaireEspeak;
    } catch {
      /* candidat suivant */
    }
  }
  binaireEspeak = null;
  return null;
}

/** Caractères IPA admis dans la sortie (le reste est filtré). */
const IPA_AUTORISES = " \n,.;:!?-ˈˌː";
/** Remplacements espeak → vocabulaire Kokoro (convention du pipeline). */
const REMPLACEMENTS_IPA = new Map<string, string>([
  ["\u02b2", "j"], // ʲ palatalisé → j
  ["r", "\u0279"], // r → ɹ
  ["x", "k"],
  ["\u026c", "l"], // ɬ
  ["\u027e", "t"], // ɾ
  ["\u035a", ""],
  ["\u0361", ""],
  ["\u032f", ""],
]);

/** Phonémise un texte via espeak-ng local et nettoie vers le vocabulaire
 *  Kokoro. Déterministe, hors ligne. Lève si espeak-ng est absent. */
export function phonemiserTexte(texte: string, langue: "fr-fr" | "en-us" | "en-gb"): string {
  const binaire = resoudreEspeak();
  if (!binaire) {
    throw new Error("espeak-ng indisponible (phonémisation locale impossible) — installer le binaire système.");
  }
  let texteNormalise = texte;
  for (const [motif, remplacement] of LEXIQUE_PRONONCIATION) {
    texteNormalise = texteNormalise.replace(motif, remplacement);
  }
  const brut = execFileSync(binaire, ["--ipa", "-q", "-v", langue, texteNormalise], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  let sortie = "";
  for (const caractere of brut.replace(/\s*\n\s*/g, " ").trim()) {
    const remplacement = REMPLACEMENTS_IPA.get(caractere);
    if (remplacement !== undefined) {
      sortie += remplacement;
      continue;
    }
    if (IPA_AUTORISES.includes(caractere)) {
      sortie += caractere;
      continue;
    }
    // Lettres/marks/diacritiques IPA conservés (ɔ̃, ɑ̃, œ, ʁ…), le reste filtré.
    if (/[\p{L}\p{M}\p{S}]/u.test(caractere)) sortie += caractere;
  }
  return sortie.replace(/- /g, " ").replace(/\s+/g, " ").trim();
}

/* ------------------------------------------------------------------ */
/* Découpage et synthèse                                               */
/* ------------------------------------------------------------------ */

function decouperPhrases(texte: string, plafond = 280): string[] {
  const morceaux = texte
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((m) => m.trim())
    .filter(Boolean);
  const sorties: string[] = [];
  for (const morceau of morceaux) {
    if (morceau.length <= plafond) {
      sorties.push(morceau);
      continue;
    }
    // Pas de ponctuation courte : coupe aux frontières de mots.
    let restant = morceau;
    while (restant.length > plafond) {
      let coupe = restant.lastIndexOf(" ", plafond);
      if (coupe < plafond * 0.5) coupe = plafond;
      sorties.push(restant.slice(0, coupe).trim());
      restant = restant.slice(coupe).trim();
    }
    if (restant) sorties.push(restant);
  }
  return sorties.length > 0 ? sorties : [texte];
}

const VOIX_CHARGEES = new Map<string, Float32Array>();

function chargerStyleVoix(voix: string): Float32Array {
  const memo = VOIX_CHARGEES.get(voix);
  if (memo) return memo;
  const fichier = join(DIR_POIDS_TTS, "voices", `${voix}.bin`);
  if (!existsSync(fichier)) {
    throw new Error(`Voix locale absente : ${voix} (public/models/kokoro/voices).`);
  }
  const tampon = readStyleBuffer(fichier);
  VOIX_CHARGEES.set(voix, tampon);
  return tampon;
}

function readStyleBuffer(fichier: string): Float32Array {
  const tableau = readFileSync(fichier);
  return new Float32Array(
    tableau.buffer.slice(tableau.byteOffset, tableau.byteOffset + tableau.byteLength),
  );
}

/** Encode un WAV PCM16 mono 24 kHz depuis des échantillons Float32 [-1, 1]. */
export function ecrireWavPcm16(echantillons: Float32Array, frequence = FREQUENCE_ECHANTILLONNAGE): Buffer {
  const n = echantillons.length;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + n * 2, 4);
  wav.write("WAVE", 8);
  wav.write("fmt ", 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(frequence, 24);
  wav.writeUInt32LE(frequence * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) {
    const v = Math.max(-1, Math.min(1, echantillons[i]!));
    wav.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return wav;
}

/** Synthétise UN segment phonémisé en échantillons (boucle interne). */
async function synthetiserSegment(
  modele: StyleTextToSpeech2Model,
  tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>,
  phonemes: string,
  voix: string,
  vitesse: number,
): Promise<Float32Array> {
  const { input_ids } = tokenizer(phonemes, { truncation: true });
  const nb = input_ids.dims.at(-1)!;
  const decalage = TAILLE_STYLE * Math.min(Math.max(nb - 2, 0), MAX_ENTREES);
  const style = chargerStyleVoix(voix).slice(decalage, decalage + TAILLE_STYLE);
  const { waveform } = await modele({
    input_ids,
    style: new Tensor("float32", style, [1, TAILLE_STYLE]),
    speed: new Tensor("float32", [vitesse], [1]),
  });
  return waveform.data as Float32Array;
}

function concatenerAvecFondus(segments: Float32Array[], fondusMs = 12): Float32Array {
  const total = segments.reduce((s, seg) => s + seg.length, 0);
  const sortie = new Float32Array(total);
  const fondu = Math.floor((fondusMs / 1000) * FREQUENCE_ECHANTILLONNAGE);
  let curseur = 0;
  for (const segment of segments) {
    const n = segment.length;
    for (let i = 0; i < n; i += 1) {
      let facteur = 1;
      if (fondu > 0 && i < fondu && curseur + i > 0) facteur = i / fondu;
      if (fondu > 0 && i > n - fondu) facteur = Math.min(facteur, (n - i) / fondu);
      sortie[curseur + i] = segment[i]! * facteur;
    }
    curseur += n;
  }
  return sortie;
}

/** Disponibilité réelle du moteur de parole local (poids + espeak-ng). */
export async function estTtsLocalDisponible(): Promise<boolean> {
  if (!poidsPresents()) return false;
  return resoudreEspeak() !== null;
}

export interface ParoleLocale {
  wav: Buffer;
  meta: {
    moteur: string;
    voix: string;
    langue: string;
    dureeSecondes: number;
    transpositionDemiTons?: number;
    note?: string;
  };
}

/** Génère la PAROLE humaine locale (WAV PCM16 24 kHz) — aucun service
 *  externe. `pitchHz` (−50..+50, héritage prosodie) est converti en
 *  transposition douce. Lève une erreur honnête si indisponible. */
export async function genererParoleLocale(params: {
  texte: string;
  voix?: string;
  vitesse?: number;
  pitchHz?: number;
  /** it.154 — transposition EXPLICITE en demi-tons (±14), indépendante du
   *  pitch fin pitchHz : sert au CRÉATEUR DE VOIX pour poser une voix
   *  dérivée sur la base ff_siwis (enfant, bébé, voix inventées). */
  demiTonsSupplementaires?: number;
}): Promise<ParoleLocale> {
  const texte = params.texte.trim().slice(0, MAX_CARACTERES);
  if (texte.length < 1) throw new Error("Texte vide — rien à énoncer.");
  const voixDemandee = params.voix && estVoixLocale(params.voix) ? params.voix : VOIX_DEFAUT;
  const metaVoix = METADONNEES_VOIX[voixDemandee];
  const vitesse = Math.min(1.35, Math.max(0.7, params.vitesse ?? 1));
  const pitchSupplementaire = Math.max(-50, Math.min(50, params.pitchHz ?? 0)) / 25; // → ±2 demi-tons
  const demiTonsCreer = Math.max(-14, Math.min(14, params.demiTonsSupplementaires ?? 0));
  const transposition = (metaVoix.transpositionDemiTons ?? 0) + pitchSupplementaire + demiTonsCreer;

  const { modele, tokenizer } = await chargerModele();
  const phrases = decouperPhrases(texte);
  const segments: Float32Array[] = [];
  for (const phrase of phrases) {
    const phonemes = phonemiserTexte(phrase, metaVoix.langue);
    if (phonemes.length < 2) continue;
    segments.push(await synthetiserSegment(modele, tokenizer, phonemes, voixDemandee.startsWith("ff_siwis") ? "ff_siwis" : voixDemandee, vitesse));
  }
  if (segments.length === 0) throw new Error("Phonémisation vide — le texte n'a produit aucun segment énonçable.");
  let echantillons = concatenerAvecFondus(segments);

  let note: string | undefined = metaVoix.transpositionDemiTons
    ? "Voix masculine française dérivée localement (transposition de la voix ff_siwis) — aucune voix masculine FR n'est embarquée dans Kokoro v1.0."
    : undefined;

  if (Math.abs(transposition) >= 0.25) {
    const transpose = await transposerViaFfmpeg(echantillons, transposition);
    if (transpose) {
      echantillons = transpose;
      note = note
        ? note
        : `Transposition locale de ${transposition.toFixed(1)} demi-tons appliquée (prosodie demandée).`;
    } else if (!metaVoix.transpositionDemiTons) {
      note = "Transposition demandée non appliquée (ffmpeg indisponible) — voix de base livrée.";
    }
  }

  return {
    wav: ecrireWavPcm16(echantillons),
    meta: {
      moteur: "gen3-tts-kokoro-82m-local",
      voix: voixDemandee,
      langue: metaVoix.langue,
      dureeSecondes: Number((echantillons.length / FREQUENCE_ECHANTILLONNAGE).toFixed(2)),
      ...(Math.abs(transposition) >= 0.25 ? { transpositionDemiTons: Number(transposition.toFixed(2)) } : {}),
      ...(note ? { note } : {}),
    },
  };
}

/** Transposition de hauteur par ffmpeg LOCALE (asetrate + atempo : le
 *  timbre baisse sans changer la durée). Repli null si ffmpeg absent —
 *  jamais de repli réseau. */
async function transposerViaFfmpeg(echantillons: Float32Array, demiTons: number): Promise<Float32Array | null> {
  try {
    const { runFfmpeg } = await import("@/lib/video/ffmpeg");
    const dir = join(process.cwd(), "var", "tts-local");
    mkdirSync(dir, { recursive: true });
    const id = `tts-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const entree = join(dir, `${id}-in.wav`);
    const sortie = join(dir, `${id}-out.wav`);
    writeFileSync(entree, ecrireWavPcm16(echantillons));
    const facteur = Math.pow(2, demiTons / 12); // < 1 = plus grave
    const tempo = Math.min(2, Math.max(0.5, 1 / facteur)).toFixed(4);
    await runFfmpeg({
      args: [
        "-y", "-i", entree,
        "-af", `asetrate=${FREQUENCE_ECHANTILLONNAGE}*${facteur.toFixed(5)},aresample=${FREQUENCE_ECHANTILLONNAGE},atempo=${tempo}`,
        "-ac", "1",
        sortie,
      ],
      cwd: dir,
      outputDurationSec: echantillons.length / FREQUENCE_ECHANTILLONNAGE,
      outputPaths: [sortie],
    });
    const lu = readFileSync(sortie);
    // Décodage WAV PCM16 → Float32, PARCOURS DES CHUNKS (it.153b) : ffmpeg
    // insère un chunk LIST/INFO avant « data » — l'ancien offset fixe 44
    // lisait ce chunk (26 octets → 13 « échantillons ») et la voix
    // transposée sortait en ~0 s de silence. On cherche le chunk « data »
    // réellement, quel que soit l'en-tête produit.
    let offChunk = 12;
    let dataOff = -1;
    let dataLen = 0;
    while (offChunk + 8 <= lu.length) {
      const id = lu.subarray(offChunk, offChunk + 4).toString("latin1");
      const tailleChunk = lu.readUInt32LE(offChunk + 4);
      if (id === "data") {
        dataOff = offChunk + 8;
        dataLen = tailleChunk;
        break;
      }
      offChunk += 8 + tailleChunk + (tailleChunk % 2);
    }
    if (dataOff < 0) throw new Error("chunk data introuvable dans la sortie ffmpeg");
    const nbEchantillons = Math.floor(dataLen / 2);
    const sortieF32 = new Float32Array(nbEchantillons);
    for (let i = 0; i < nbEchantillons; i += 1) sortieF32[i] = lu.readInt16LE(dataOff + i * 2) / 32767;
    unlinkSync(entree);
    unlinkSync(sortie);
    return sortieF32;
  } catch {
    return null;
  }
}
