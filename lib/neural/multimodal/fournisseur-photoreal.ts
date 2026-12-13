/**
 * FOURNISSEUR PHOTORÉALISTE LOCAL — vrai moteur de diffusion (SD-Turbo,
 * poids ouverts, ONNX) tournant sur CPU dans ce service. AUCUNE API d'inférence
 * tierce : les poids sont téléchargés une fois (cache disque) puis tout est local.
 *
 * Pipeline (sur le modèle SD-Turbo, 512×512, Euler 1 pas — turbo) :
 *   prompt FR → lexique FR→EN → CLIP q8 → latents N(0,1)·σ_max (graine
 *   déterministe) → UNet fp32 → x0 = xt − σ·ε → VAE fp32 → PNG.
 *
 * HONNÊTETÉ : sans modèles présents/téléchargeables, renvoie null → le
 * composeur structurel typé prend le relais. Le niveau de réalisme annoncé
 * est "photoréaliste-local" (sd-turbo) — étiquette distincte du réseau.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
import type { PlanScene } from "./encodeur-prompt-scene";
import type { FournisseurImages } from "./generateur-images";
import { avecReessaisPhotoreal } from "./retry-photoreal";

/** Moteur ORT natif chargé une seule fois (createRequire hors bundler — même
 *  technique que le fournisseur de diffusion conditionnelle). */
type MoteurOrt = {
  ort: typeof import("onnxruntime-node");
  AutoTokenizer: {
    from_pretrained: (chemin: string, options?: Record<string, unknown>) => Promise<{
      (texte: string, options?: Record<string, unknown>): { input_ids: unknown };
    }>;
  };
};
let moteurCharge: MoteurOrt | null = null;

async function chargerMoteur(): Promise<MoteurOrt | null> {
  if (moteurCharge) return moteurCharge;
  try {
    // require hors bundler (même technique que le fournisseur de diffusion).
    // ATTENTION : exports CJS d'onnxruntime-node PLATS (InferenceSession, Tensor…)
    // — déstructurer une clé « ort » donnerait undefined.
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const ort = require("onnxruntime-node");
    const { AutoTokenizer } = await import("@huggingface/transformers");
    moteurCharge = { ort, AutoTokenizer: AutoTokenizer as unknown as MoteurOrt["AutoTokenizer"] };
    return moteurCharge;
  } catch {
    return null; // onnxruntime-node absent → repli composeur
  }
}

/** Dossier des poids (UNet fp32 pour CPU, VAE fp32, CLIP q8, tokenizer, scheduler). */
export function dossierModelesPhotoreal(): string {
  return process.env.GEN3_MODELES_PHOTOREAL || path.join(process.cwd(), "cache-modeles", "sd-turbo");
}

/** Tous les poids requis sont-ils présents (taille > 0) ?
 *  CLIP : clip_q8.onnx OU clip_fp16/clip_fp32 (+ .data).
 *  UNet : unet_fp32.onnx (requis en mode strict CPU) ; les anciens bundles q8/fp16 ne sont pas acceptés par le mode strict. */
export function modelesPhotorealPresents(): boolean {
  const base = dossierModelesPhotoreal();
  const clipOk = statNonVide(path.join(base, "clip_q8.onnx"))
    || (statNonVide(path.join(base, "clip_fp16.onnx")) && statNonVide(path.join(base, "clip_fp16.onnx.data")))
    || (statNonVide(path.join(base, "clip_fp32.onnx")) && statNonVide(path.join(base, "clip_fp32.onnx.data")));
  if (!clipOk) return false;
  const unetOk = statNonVide(path.join(base, fichierUnet(base)));
  if (!unetOk) return false;
  for (const f of ["vae_fp32.onnx", "tokenizer/tokenizer.json", "scheduler/scheduler_config.json"]) {
    if (!statNonVide(path.join(base, f))) return false;
  }
  return true;
}
function statNonVide(p: string): boolean {
  try {
    return statSync(p).size > 0;
  } catch {
    return false;
  }
}

/** Contrôle préalable du mode photo strict : aucune substitution silencieuse. */
async function empreinteFichier(chemin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(chemin);
    stream.on("data", (bloc: Buffer) => hash.update(bloc));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export async function verifierDisponibilitePhotoreal(): Promise<{ ok: boolean; raison?: string }> {
  if (!photorealActive()) return { ok: false, raison: "GEN3_PHOTOREAL=1 est requis pour activer le moteur photoréaliste local." };
  // Le chemin strict CPU accepte uniquement l'export FP32 : l'EP CPU
  // d'ONNX Runtime ne sait pas exécuter les opérateurs FP16 du UNet.
  const selection = process.env.GEN3_PHOTOREAL_UNET;
  if (selection !== "unet_fp32.onnx") {
    return { ok: false, raison: "Le mode CPU strict exige GEN3_PHOTOREAL_UNET=unet_fp32.onnx." };
  }
  if (!modelesPhotorealPresents()) return { ok: false, raison: "Les poids SD-Turbo/ONNX requis sont absents ou incomplets." };
  const manifestPath = path.join(dossierModelesPhotoreal(), "model_manifest.json");
  if (!statNonVide(manifestPath)) return { ok: false, raison: "model_manifest.json est requis pour valider le modèle UNet sélectionné." };
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { file?: string; sha256?: string };
    const modelPath = path.join(dossierModelesPhotoreal(), selection);
    const digest = await empreinteFichier(modelPath);
    if (manifest.file !== selection || manifest.sha256 !== digest) {
      return { ok: false, raison: "L'empreinte SHA-256 du modèle UNet ne correspond pas au manifeste." };
    }
  } catch {
    return { ok: false, raison: "Le manifeste du modèle UNet est invalide ou illisible." };
  }
  return { ok: true };
}

/** Le service est-il autorisé à lancer le moteur (coût CPU élevé) ? */
export function photorealActive(): boolean {
  return process.env.GEN3_PHOTOREAL === "1";
}

/** Traduction minimale FR→EN : SD-Turbo est entraîné en anglais ; les
 *  prompts gen3 sont en français. Lexique couvrant les sujets usuels ;
 *  les mots inconnus passent tels quels (l'anglais reste dominant). */
const LEXIQUE_FR_EN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(un|une|le|la|l'|les|des|du|de la|d')\b/gi, " "],
  [/\bhomme\b|\bmonsieur\b/gi, "man"],
  [/\bfemme\b|\bdame\b|\bmadame\b/gi, "woman"],
  [/\benfant\b|\bb[ée]b[ée]\b/gi, "child"],
  [/\bgar[çc]on\b/gi, "boy"],
  [/\bfille\b/gi, "girl"],
  [/\bpersonnage\b|\bpersonne\b|\bvisage\b|\bportrait\b/gi, "person portrait"],
  [/\bchat\b|\bchaton\b/gi, "cat"],
  [/\bchien\b|\bchiot\b/gi, "dog"],
  [/\bcheval\b/gi, "horse"],
  [/\boiseau\b/gi, "bird"],
  [/\blion\b/gi, "lion"],
  [/\bours\b/gi, "bear"],
  [/\blapin\b/gi, "rabbit"],
  [/\barbre\b/gi, "tree"],
  [/\bfleur\b|\brose\b/gi, "flower"],
  [/\bfor[êe]t\b/gi, "forest"],
  [/\bmontagne\b/gi, "mountain"],
  [/\bmer\b|\boc[ée]an\b/gi, "ocean"],
  [/\blac\b/gi, "lake"],
  [/\brivi[èe]re\b/gi, "river"],
  [/\bville\b/gi, "city"],
  [/\brue\b/gi, "street"],
  [/\bmaison\b/gi, "house"],
  [/\bch[âa]teau\b/gi, "castle"],
  [/\bvoiture\b|\bautomobile\b/gi, "car"],
  [/\bbateau\b|\bvoilier\b|\bnavire\b/gi, "boat"],
  [/\bavion\b/gi, "airplane"],
  [/\btrain\b/gi, "train"],
  [/\bvelo\b|\bv[ée]lo\b/gi, "bicycle"],
  [/\bciel\b/gi, "sky"],
  [/\bnuit\b/gi, "at night"],
  [/\bjour\b|\bplein-jour\b/gi, "in daylight"],
  [/\bsoleil\b/gi, "sun"],
  [/\blune\b/gi, "moon"],
  [/\bneige\b/gi, "snow"],
  [/\bplage\b/gi, "beach"],
  [/\bchamp\b/gi, "field"],
  [/\bjardin\b/gi, "garden"],
  [/\bsalon\b/gi, "living room"],
  [/\bcuisine\b/gi, "kitchen"],
  [/\bvolcan\b/gi, "volcano"],
  [/\bchute\b|\bcascade\b/gi, "waterfall"],
  [/\bdans\b/gi, "in"],
  [/\bsur\b/gi, "on"],
  [/\bde\b/gi, "of"],
  [/\bavec\b/gi, "with"],
  [/\bsous\b/gi, "under"],
  [/\bdevant\b/gi, "in front of"],
  [/\bprofil\b/gi, "profile view"],
  [/\bsouriant\b/gi, "smiling"],
  [/\bbarbe\b/gi, "with a beard"],
  [/\blunettes\b/gi, "wearing glasses"],
  [/\bchapeau\b/gi, "wearing a hat"],
  [/\brobe\b/gi, "in a dress"],
  [/\bvieux\b/gi, "elderly"],
  [/\bjeune\b/gi, "young"],
];
const SUFFIXE_QUALITE = "photograph, realistic photo, natural lighting, sharp focus, high detail";

export function traduirePromptFrEn(prompt: string): string {
  let traduit = " " + prompt.toLowerCase() + " ";
  for (const [re, en] of LEXIQUE_FR_EN) traduit = traduit.replace(re, ` ${en} `);
  const nettoi = traduit.replace(/\s+/g, " ").trim();
  return `${nettoi}, ${SUFFIXE_QUALITE}`.slice(0, 380);
}

// ── half ↔ float (I/O du UNet fp16) ─────────────────────────────────────
export function halfVersFloat(u16: Uint16Array): Float32Array {
  const f = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i];
    const s = (h & 0x8000) >>> 15, e = (h & 0x7c00) >>> 10, m = h & 0x03ff;
    let v: number;
    if (e === 0) v = m * 2 ** -24;
    else if (e === 31) v = m ? NaN : Infinity;
    else v = (1 + m / 1024) * 2 ** (e - 15);
    f[i] = s ? -v : v;
  }
  return f;
}
export function floatVersHalf(f32: Float32Array): Uint16Array {
  const u = new Uint16Array(f32.length);
  const buf = new DataView(new ArrayBuffer(4));
  for (let i = 0; i < f32.length; i++) {
    buf.setFloat32(0, f32[i]);
    const x = buf.getUint32(0);
    const s = (x >>> 16) & 0x8000;
    const e = ((x >>> 23) & 0xff) - 112;
    const m = x & 0x7fffff;
    if (e <= 0) { u[i] = s; continue; }
    if (e >= 31) { u[i] = s | 0x7c00; continue; }
    u[i] = s | (e << 10) | (m >>> 13);
  }
  return u;
}

/** mulberry32 : gaussiennes déterministes via Box-Muller (graine = repro). */
export function rngGaussien(graine: number): () => number {
  let a = graine >>> 0;
  const uni = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(uni() + 1e-12)) * Math.cos(2 * Math.PI * uni());
}

// ── encodeur PNG (zlib natif, zéro dépendance) ──────────────────────────
const TABLE_CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf: Buffer) => { let c = -1; for (const b of buf) c = TABLE_CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const bloc = (type: string, data: Buffer) => {
  const t = Buffer.from(type, "ascii");
  const l = Buffer.alloc(4); l.writeUInt32BE(data.length);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([l, t, data, c]);
};
export function ecrirePngPhotoreal(largeur: number, hauteur: number, rgb: Buffer): Buffer {
  const brut = Buffer.alloc((largeur * 3 + 1) * hauteur);
  for (let y = 0; y < hauteur; y++) { brut[y * (largeur * 3 + 1)] = 0; rgb.copy(brut, y * (largeur * 3 + 1) + 1, y * largeur * 3, (y + 1) * largeur * 3); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largeur, 0); ihdr.writeUInt32BE(hauteur, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloc("IHDR", ihdr), bloc("IDAT", zlib.deflateSync(brut, { level: 6 })), bloc("IEND", Buffer.alloc(0))]);
}

// ── sessions ORT — SÉQUENTIELLES : chargées à la demande puis LIBÉRÉES
// (pic RAM = la plus grosse session : UNet fp16 ~2 Go ; CLIP fp32 + data
// externes supportés — clip_q8.onnx utilisé si la quantification a abouti).
function fichierClip(base: string): string {
  for (const f of ["clip_q8.onnx", "clip_fp16.onnx", "clip_fp32.onnx"]) {
    if (existsSync(path.join(base, f))) return f;
  }
  return path.join(base, "clip_q8.onnx");
}
function fichierUnet(base: string): string {
  // FP32 est le format compatible avec les opérateurs CPU d'ONNX Runtime.
  const requested = process.env.GEN3_PHOTOREAL_UNET;
  if (requested === "unet_fp32.onnx" || requested === "unet_fp16.onnx" || requested === "unet_q8.onnx") return requested;
  if (existsSync(path.join(base, "unet_fp32.onnx"))) return "unet_fp32.onnx";
  // Compatibilité des anciens bundles ; préférer FP32 pour les nouveaux exports.
  if (existsSync(path.join(base, "unet_q8.onnx"))) return "unet_q8.onnx";
  return "unet_fp16.onnx";
}
const SESSION_OPTS: import("onnxruntime-node").InferenceSession.SessionOptions = {
  graphOptimizationLevel: "all",
  intraOpNumThreads: Math.max(1, Number.parseInt(process.env.GEN3_PHOTOREAL_CPU_THREADS ?? "2", 10) || 2),
  executionMode: "sequential",
  // Contrat matériel : aucune session d’inférence ne peut utiliser CUDA.
  executionProviders: ["CPUExecutionProvider"],
};

// Une seule génération photoréaliste par processus : le UNet est le pic RAM
// principal sur le VPS CPU. La file est FIFO et libère le verrou même en cas
// d'erreur afin qu'une requête échouée ne bloque jamais les suivantes.
let fileInference: Promise<void> = Promise.resolve();

async function executerInferenceEnSerie<T>(operation: () => Promise<T>): Promise<T> {
  const precedent = fileInference;
  let liberer!: () => void;
  fileInference = new Promise<void>((resolve) => {
    liberer = resolve;
  });
  await precedent;
  try {
    return await operation();
  } finally {
    liberer();
  }
}
async function sessionEphemere(base: string, fichier: string): Promise<import("onnxruntime-node").InferenceSession | null> {
  const moteur = await chargerMoteur();
  if (!moteur) return null;
  try {
    return await moteur.ort.InferenceSession.create(path.join(base, fichier), SESSION_OPTS);
  } catch (erreur) {
    console.error(`[photoreal] session ${fichier} échouée:`, erreur instanceof Error ? erreur.message : erreur);
    return null;
  }
}

/** Fournisseur photoréaliste : implémente le contrat FournisseurImages.
 *  Lève une exception si le moteur ou ses poids sont indisponibles. Le mode
 *  strict du chat propage cette erreur sans repli structurel. */
export class FournisseurPhotorealLocal implements FournisseurImages {
  readonly nom = "gen3-photoreal-local (sd-turbo)";
  readonly largeur = 512;
  readonly hauteur = 512;
  readonly niveauRealisme = "photoréaliste-local" as const;

  async generer(plan: PlanScene): Promise<Buffer> {
    // Réessais bornés : uniquement pour les incidents transitoires identifiés.
    // Une panne de poids/configuration ou une OOM ne doit pas être relancée en boucle.
    return executerInferenceEnSerie(() =>
      avecReessaisPhotoreal(() => this.genererSansConcurrence(plan), {
        maxAttempts: Number.parseInt(process.env.GEN3_PHOTOREAL_MAX_ATTEMPTS ?? "2", 10) || 2,
      }),
    );
  }

  private async genererSansConcurrence(plan: PlanScene): Promise<Buffer> {
    const base = dossierModelesPhotoreal();
    const graine = lireGraine(plan);
    const T = process.env.GEN3_PHOTOREAL_PAS ? parseInt(process.env.GEN3_PHOTOREAL_PAS, 10) : 1;
    const moteur = await chargerMoteur();
    if (!moteur) throw new Error("moteur absent");

    // 1) prompt FR → EN → jetons CLIP (77, pad=eos) → embeddings, session libérée
    const tokenizer = await moteur.AutoTokenizer.from_pretrained(path.join(base, "tokenizer"), { localFilesOnly: true });
    const enc = tokenizer(traduirePromptFrEn(plan.prompt), { padding: "max_length", max_length: 77 });
    // transformers v4 : input_ids est un Tensor (data BigInt64Array) ; v3 : tableau (imbriqué)
    const idsObj = enc.input_ids as { data?: ArrayLike<bigint | number> } | unknown[];
    let liste: number[];
    if (idsObj && !Array.isArray(idsObj) && "data" in idsObj && idsObj.data) {
      liste = Array.from(idsObj.data, (v) => Number(v));
    } else {
      const a = idsObj as unknown[];
      const plat = (Array.isArray(a[0]) ? a[0] : a) as unknown[];
      liste = plat.map((v) => Number(v));
    }
    const inputIds = new BigInt64Array(77);
    for (let i = 0; i < 77; i++) inputIds[i] = BigInt(Number.isFinite(liste[i]) ? liste[i] : 0);
    const sessionClip = await sessionEphemere(base, fichierClip(base));
    if (!sessionClip) throw new Error("session CLIP indisponible");
    let cacheeFloat: Float32Array;
    try {
      const outCLIP = await sessionClip.run({ input_ids: new moteur.ort.Tensor("int64", inputIds, [1, 77]) });
      const donnees = outCLIP.last_hidden_state.data as Float32Array | Uint16Array;
      // Normaliser les embeddings CLIP en FP32 pour le UNet CPU ONNX.
      cacheeFloat = donnees instanceof Uint16Array ? halfVersFloat(donnees) : Float32Array.from(donnees);
    } finally {
      await sessionClip.release();
    }

    // 2) UNet : latents déterministes × σ_max, Euler 1..N pas — session libérée ensuite
    const sched = JSON.parse(readFileSync(path.join(base, "scheduler/scheduler_config.json"), "utf8")) as { sigma_max?: number };
    const sigmaMax = sched.sigma_max ?? 14.6146;
    const CH = 4, D = 64;
    const gauss = rngGaussien(graine);
    const latents = new Float32Array(CH * D * D);
    for (let i = 0; i < latents.length; i++) latents[i] = gauss() * sigmaMax;
    const Tenseur = moteur.ort.Tensor as unknown as new (type: string, data: unknown, dims: number[]) => import("onnxruntime-node").Tensor;
    const sessionUnet = await sessionEphemere(base, fichierUnet(base));
    if (!sessionUnet) throw new Error("session UNet indisponible");
    let timestep = 999;
    try {
      for (let pas = 0; pas < T; pas++) {
        const sigma = sigmaMax * (1 - pas / T);
        const sigmaNext = sigmaMax * (1 - (pas + 1) / T);
        const lt = new Float32Array(latents.length);
        for (let i = 0; i < latents.length; i++) lt[i] = latents[i] * (sigma / sigmaMax);
        const outUNet = await sessionUnet.run({
          sample: new Tenseur("float32", lt, [1, CH, D, D]),
          timestep: new Tenseur("int64", BigInt64Array.from([BigInt(timestep)]), [1]),
          encoder_hidden_states: new Tenseur("float32", cacheeFloat, [1, 77, 1024]),
        });
        const sortieUNet = Object.values(outUNet)[0].data as Float32Array;
        const eps = sortieUNet instanceof Float32Array ? sortieUNet : Float32Array.from(sortieUNet);
        for (let i = 0; i < latents.length; i++) latents[i] = latents[i] * (sigma / sigmaMax) - (sigma - sigmaNext) * eps[i];
        timestep = Math.max(1, Math.round(timestep * (1 - 1 / T)));
      }
    } finally {
      await sessionUnet.release();
    }

    // 3) VAE fp32 → RGB 512×512 → PNG — session libérée
    const sessionVae = await sessionEphemere(base, "vae_fp32.onnx");
    if (!sessionVae) throw new Error("session VAE indisponible");
    let v: Float32Array;
    try {
      const x0 = new Float32Array(latents.length);
      for (let i = 0; i < x0.length; i++) x0[i] = latents[i] / 0.18215;
      const outVAE = await sessionVae.run({ latent_sample: new moteur.ort.Tensor("float32", x0, [1, CH, D, D]) });
      v = Object.values(outVAE)[0].data as Float32Array;
    } finally {
      await sessionVae.release();
    }
    const L = 512;
    const rgb = Buffer.alloc(L * L * 3);
    for (let c = 0; c < 3; c++) for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) {
      const val = Math.max(0, Math.min(1, v[(c * L + y) * L + x] / 2 + 0.5));
      rgb[(y * L + x) * 3 + c] = Math.round(val * 255);
    }
    return ecrirePngPhotoreal(L, L, rgb);
  }
}

/** Graine du plan (déterministe si fournie, sinon dérivée du prompt →
 *  reproductible par prompt mais variée entre prompts). */
function lireGraine(plan: PlanScene): number {
  const env = process.env.GEN3_PHOTOREAL_GRAINE;
  if (env) return parseInt(env, 10) >>> 0;
  let h = 2166136261;
  for (const c of plan.prompt) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
