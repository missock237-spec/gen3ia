/**
 * FOURNISSEUR PHOTORÉALISTE LOCAL — vrai moteur de diffusion (SD-Turbo,
 * poids ouverts, ONNX) tournant sur CPU dans ce service. AUCUNE API d'inférence
 * tierce : les poids sont téléchargés une fois (cache disque) puis tout est local.
 *
 * Pipeline (sur le modèle SD-Turbo, 512×512, Euler 1 pas — turbo) :
 *   prompt FR → lexique FR→EN → CLIP q8 → latents N(0,1)·σ_max (graine
 *   déterministe) → UNet fp16 → x0 = xt − σ·ε → VAE fp32 → PNG.
 *
 * HONNÊTETÉ : sans modèles présents/téléchargeables, renvoie null → le
 * composeur structurel typé prend le relais. Le niveau de réalisme annoncé
 * est "photoréaliste-local" (sd-turbo) — étiquette distincte du réseau.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, statSync, readFileSync } from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
import type { PlanScene } from "./encodeur-prompt-scene";
import type { FournisseurImages } from "./generateur-images";
import { avecReessaisPhotoreal, verifierPngPhotoreal } from "./retry-photoreal";
import {
  agrandirDeterministe,
  evaluerPhotorealisme,
  type RapportQualite,
} from "./qualite-photoreal";
import {
  construirePlanificateurEuler,
  normaliserEntreeUnet,
  pasEuler,
  type ConfigPlanificateur,
} from "./planificateur-euler";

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
/** VERROU single-flight : UN SEUL moteur photoréaliste à la fois — deux
 *  générations concurrentes sur le VPS 2 Go = asphyxie mémoire garantie. */
let lotPhotorealEnCours: Promise<Buffer[] | null> | null = null;

async function chargerMoteur(): Promise<MoteurOrt | null> {
  if (moteurCharge) return moteurCharge;
  try {
    // Import EXTERNE direct (les deux paquets sont dans
    // serverExternalPackages — next.config.ts) : le createRequire historique
    // était cassé dans le bundle minifié (« a is not a function », constat
    // 2026-12-13 12:14). Exports CJS d'onnxruntime-node PLATS
    // (InferenceSession, Tensor…) : gérer l'interro interop default/named.
    const mod = await import("onnxruntime-node");
    const ort = ((mod as unknown as { default?: typeof mod }).default ?? mod) as typeof mod;
    if (typeof ort.InferenceSession?.create !== "function") {
      throw new Error("onnxruntime-node: InferenceSession indisponible (interop CJS)");
    }
    const { AutoTokenizer } = await import("@huggingface/transformers");
    if (typeof AutoTokenizer?.from_pretrained !== "function") {
      throw new Error("transformers: AutoTokenizer indisponible");
    }
    moteurCharge = { ort, AutoTokenizer: AutoTokenizer as unknown as MoteurOrt["AutoTokenizer"] };
    return moteurCharge;
  } catch (erreur) {
    // Traçabilité (constat 2026-12-13 : un échec silencieux ici produisait
    // « moteur absent » sans aucune cause — @huggingface/transformers bundlé
    // par Next échouait au runtime alors que le test standalone réussissait).
    console.error(
      "[photoreal] chargerMoteur échoué:",
      erreur instanceof Error ? erreur.message : String(erreur),
    );
    return null; // composants HF indisponibles → repli composeur
  }
}

/** Dossier des poids (UNet fp16, VAE fp32, CLIP q8, tokenizer, scheduler). */
export function dossierModelesPhotoreal(): string {
  return process.env.GEN3_MODELES_PHOTOREAL || path.join(process.cwd(), "cache-modeles", "sd-turbo");
}

/** Tous les poids requis sont-ils présents (taille > 0) ?
 *  CLIP : clip_q8.onnx OU clip_fp16 (+ .data) OU clip_fp32 — la conversion
 *  exporte le fp32 en FICHIER UNIQUE à poids intégrés (1,36 Go, sans .data) :
 *  sa présence seule suffit (sessionEphemere charge un .onnx autoportant).
 *  UNet : unet_q8.onnx (quantifié, préféré — session ~0,5 Go) OU unet_fp16.onnx. */
export function modelesPhotorealPresents(): boolean {
  const base = dossierModelesPhotoreal();
  const clipOk = statNonVide(path.join(base, "clip_q8.onnx"))
    || (statNonVide(path.join(base, "clip_fp16.onnx")) && statNonVide(path.join(base, "clip_fp16.onnx.data")))
    || statNonVide(path.join(base, "clip_fp32.onnx"));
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

/** Le service est-il autorisé à lancer le moteur (coût CPU élevé) ? */
export function photorealActive(): boolean {
  // DÉFAUT ACTIF (constat 2026-12-13) : l env GEN3_PHOTOREAL de
  // ecosystem.config.cjs n atteignait jamais le daemon pm2 (restart simple
  // sans startOrRestart) → photorealActive() faux → composeur schématique.
  // La vraie garde est modelesPhotorealPresents() (poids sur disque) et le
  // garde NODE_ENV=test ci-dessous ; l env ne sert plus qu à DÉSACTIVER
  // explicitement (GEN3_PHOTOREAL=0).
  if (process.env.NODE_ENV === "test") return false;
  if (process.env.GEN3_PHOTOREAL === "0") return false;
  return true;
}

// ── Traduction FR→EN — DÉPLACÉE dans enrichissement-prompt.ts (plan
//    d'action 2026-12-13 étape 2 : lexique partagé par TOUS les
//    fournisseurs — HF, worker GPU et SD-Turbo local) ; ré-exporté ici pour
//    compatibilité (tests et tokenizer du UNet local). ────────────────────
import { traduirePromptFrEn } from "./enrichissement-prompt";
export { traduirePromptFrEn };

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
  // q8 préféré : session ~0,5 Go (RAM VPS 2 Go) — fp16 ~2 Go en repli.
  // unet_fp32 (export LoRA 2026-12, branche hybrid-photoreal-retry) : sélection
  // EXPLICITE via GEN3_PHOTOREAL_UNET uniquement — jamais préféré automatiquement :
  // session ~1,7 Go, interdit au repli par défaut du VPS (constat OOM 2026-12-13).
  const requested = process.env.GEN3_PHOTOREAL_UNET;
  if (requested === "unet_fp32.onnx" || requested === "unet_fp16.onnx" || requested === "unet_q8.onnx") return requested;
  if (existsSync(path.join(base, "unet_q8.onnx"))) return "unet_q8.onnx";
  return "unet_fp16.onnx";
}
/** Options de session ÉCONOME EN MÉMOIRE (constat OOM 2026-12-13 : le
 *  chargement du UNet fp16 tuait le processus sur le VPS 2 Go) :
 *  · graphOptimizationLevel « basic » — le niveau « all » applique le
 *    constant folding, qui alloue une SECONDE copie des poids (~1,7 Go)
 *    au chargement → pic total ~4,5 Go > RAM 2 Go + swap libre → SIGKILL
 *    silencieux (ni PHOTOREAL_OK ni PHOTOREAL_ECHEC dans les logs) ;
 *  · enableCpuMemArena false — désactive l'arène d'allocation CPU (copie
 *    supplémentaire) au profit d'allocations directes plus faciles à
 *    paginer ;
 *  · intraOpNumThreads 2 : conservé (le VPS a 2 vCPU). */
const SESSION_OPTS: import("onnxruntime-node").InferenceSession.SessionOptions = {
  graphOptimizationLevel: "basic",
  enableCpuMemArena: false,
  intraOpNumThreads: 2,
  executionMode: "sequential",
};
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

// Une seule génération photoréaliste par processus (branche hybrid-photoreal-retry) :
// le UNet est le pic RAM principal sur le VPS CPU. La file est FIFO et libère le
// verrou même en cas d'erreur afin qu'une requête échouée ne bloque jamais les suivantes.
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

/** Contrôle préalable du mode photo strict (branche hybrid-photoreal-retry) :
 *  aucune substitution silencieuse — poids fp32 requis et manifeste SHA-256.
 *  La garde d'activation (photorealActive) reste aux points d'entrée : ce
 *  préflight ne juge que la COHÉRENCE des poids (défaut actif depuis le
 *  constat 2026-12-13 : la vraie garde est le contenu du disque). */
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

/** Fournisseur photoréaliste : implémente le contrat FournisseurImages.
 *  Lève une exception si le moteur est indisponible — la façade retombe
 *  alors sur le composeur structurel (étiquette honnête conservée). */
export class FournisseurPhotorealLocal implements FournisseurImages {
  readonly nom = "gen3-photoreal-local (sd-turbo)";
  readonly largeur = 512;
  readonly hauteur = 512;
  readonly niveauRealisme = "photoréaliste-local" as const;

  async generer(plan: PlanScene): Promise<Buffer> {
    // File d'inférence en série (branche hybrid-photoreal-retry) : le UNet est
    // le pic RAM principal sur le VPS CPU — une seule génération à la fois,
    // verrou FIFO libéré même en cas d'erreur.
    return executerInferenceEnSerie(() =>
      // Réessais bornés : uniquement pour les incidents transitoires identifiés
      // (timeout, connexion reset…) — une panne de poids/configuration ou une
      // OOM n'est jamais relancée en boucle. Le contrôle PNG (CRC, structure,
      // filtres) rejette une sortie malformée sans la livrer.
      avecReessaisPhotoreal(async () => {
        const png = (await this.genererLot(plan, 1))[0];
        verifierPngPhotoreal(png);
        return png;
      }, { maxAttempts: Number.parseInt(process.env.GEN3_PHOTOREAL_MAX_ATTEMPTS ?? "2", 10) || 2 }),
    );
  }

  /** LOT (mandat 2026-12-12) : le moteur interne gen3 reste le pilote — il
   *  fabrique le plan (prompt enrichi, graines, pas) et appelle les composants
   *  Hugging Face comme des outils : tokenizer + text encoder (CLIP) une fois
   *  par lot, UNet et VAE en sessions ORT réutilisées, N graines distinctes
   *  (graine + index). Emballé à 24 (RAM) ; par défaut 10 par requête.
   *
   *  EXÉCUTION EN PROCESSUS ENFANT (constat 2026-12-13 : le chargement ONNX
   *  dans le process pm2 dépassait max_memory_restart 3G → app tuée en pleine
   *  génération, requête coupée). Le spawn tourne hors pm2 : poids chargés
   *  librement (RAM+swap), app légère, bundling Next hors de cause. Repli
   *  in-process si le spawn échoue (contextes sans tsx : tests locaux). */
  async genererLot(plan: PlanScene, nombre = 10): Promise<Buffer[]> {
    if (lotPhotorealEnCours) {
      throw new Error("génération photoréaliste déjà en cours — un seul moteur à la fois (RAM 2 Go)");
    }
    const lancer = this.genererLotEnfant(plan, nombre).finally(() => { lotPhotorealEnCours = null; });
    lotPhotorealEnCours = lancer;
    const lotSpawn = await lancer.catch((erreur) => {
      console.warn(
        "[photoreal] spawn enfant indisponible :",
        erreur instanceof Error ? erreur.message : String(erreur),
      );
      return null;
    });
    if (lotSpawn) return lotSpawn;
    // Repli in-process UNIQUEMENT hors production (constat 13:18 : le
    // chargement ONNX dans le process pm2 dépassait max_memory_restart 3G →
    // app tuée → requête coupée à 180 s). En production : échec honnête →
    // composeur schématique, la boîte survit toujours.
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "moteur photoréaliste enfant indisponible (mémoire du VPS) — repli composition neuronale",
      );
    }
    const base = dossierModelesPhotoreal();
    const graine = lireGraine(plan);
    const T = process.env.GEN3_PHOTOREAL_PAS ? parseInt(process.env.GEN3_PHOTOREAL_PAS, 10) : 1;
    const moteur = await chargerMoteur();
    if (!moteur) throw new Error("moteur absent");
    const cacheeHalf = await embeddingsCLIP(moteur, base, plan.prompt);
    const sessionUnet = await sessionEphemere(base, fichierUnet(base));
    if (!sessionUnet) throw new Error("session UNet indisponible");
    const sessionVae = await sessionEphemere(base, "vae_fp32.onnx");
    if (!sessionVae) { await sessionUnet.release(); throw new Error("session VAE indisponible"); }
    try {
      const n = Math.max(1, Math.min(24, nombre));
      const images: Buffer[] = [];
      for (let k = 0; k < n; k++) {
        images.push(await produireImage(moteur, base, sessionUnet, sessionVae, cacheeHalf, (graine + k * 7919) >>> 0, T));
      }
      return images;
    } finally {
      await sessionUnet.release();
      await sessionVae.release();
    }
  }

  /** Génération via le processus enfant scripts/photoreal-lot.mts (tsx) —
   *  null si le spawn n'aboutit pas (tsx absent, échec moteur, timeout). */
  private async genererLotEnfant(plan: PlanScene, nombre: number): Promise<Buffer[] | null> {
    const { execFile } = await import("node:child_process");
    const { readFile, mkdtemp, rm } = await import("node:fs/promises");
    const os = await import("node:os");
    // GARDE MÉMOIRE (constat 12:45 : spawn lancé avec ~800 Mo disponibles →
    // asphyxie complète du VPS). Sous le seuil, ne pas lancer : échec propre
    // → repli schématique honnête, la boîte survit. Le seuil est réglable
    // via GEN3_PHOTOREAL_MEM_MIN (défaut 1400 Mo ; 1000 en production avec
    // le plafond ulimit enfant + single-flight + swap 3G comme amortisseurs
    // — constat 16:49 : drop_caches laisse ~1055 Mo disponibles, l'app
    // occupant ~910 Mo, et le moteur complet a prouvé son exécution dans
    // ces limites en standalone à 10:46).
    const meminfo = await readFile("/proc/meminfo", "utf8").catch(() => "");
    const memDispoKo = parseInt(meminfo.match(/MemAvailable:\s+(\d+)\s*kB/)?.[1] ?? "999999999", 10);
    const seuilMo = Math.max(600, parseInt(process.env.GEN3_PHOTOREAL_MEM_MIN ?? "1400", 10) || 1400);
    if (memDispoKo < seuilMo * 1024) {
      throw new Error(`mémoire insuffisante (${Math.round(memDispoKo / 1024)} Mo disponibles, ${seuilMo} requis)`);
    }
    // Le script enfant importe le présent module : résolu depuis le RÉPERTOIRE
    // DU PROJET (cwd du daemon) — jamais depuis le bundle .next.
    const racineProjet = process.cwd();
    const script = path.join(racineProjet, "scripts", "photoreal-lot.mts");
    if (!existsSync(script)) return null;
    const tsxLocal = path.join(racineProjet, "node_modules", ".bin", "tsx");
    const binaire = existsSync(tsxLocal) ? tsxLocal : "tsx";
    const tmp = await mkdtemp(path.join(os.tmpdir(), "photoreal-"));
    const prompt = typeof plan.prompt === "string" ? plan.prompt.slice(0, 600) : "rendu photoréaliste";
    const graine = lireGraine(plan);
    const pas = process.env.GEN3_PHOTOREAL_PAS ? parseInt(process.env.GEN3_PHOTOREAL_PAS, 10) : 1;
    const args = [script, prompt, String(Math.max(1, Math.min(10, nombre))), String(pas), tmp, String(graine)];
    try {
      const stdout = await new Promise<string>((resoudre, rejeter) => {
        // ENVELOPPE ulimit (constat 12:45 : app 1,4 Go + enfant ~2,5 Go ont
        // asphyxié 2 Go RAM + 3 Go swap → VPS entièrement gelé, site 000).
        // Plafond 4,2 Go VIRTUEL : assez pour mmap 1,73 G (UNet) + CLIP
        // 1,36 G + runtime tsx/node — s'il déborde il MEURT LUI-MÊME (repli
        // schématique honnête) au lieu de tuer la boîte.
        const enveloppe = `ulimit -v 4200000; exec "$@"`;
        execFile("/bin/bash", ["-c", enveloppe, "_", binaire, ...args], {
          cwd: racineProjet,
          timeout: 15 * 60_000,
          maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, GEN3_PHOTOREAL_PAS: String(pas) },
        }, (erreur, stdoutBrut) => {
          if (erreur) rejeter(erreur instanceof Error ? erreur : new Error(String(erreur)));
          else resoudre(String(stdoutBrut));
        });
      });
      const ligne = stdout.split("\n").find((l) => l.startsWith("PHOTOREAL_LOT "));
      if (!ligne) throw new Error("sortie enfant sans PHOTOREAL_LOT");
      const lot = JSON.parse(ligne.slice("PHOTOREAL_LOT ".length)) as { files: string[]; secondes: number };
      const images: Buffer[] = [];
      for (const fichier of lot.files) {
        images.push(await readFile(fichier, { encoding: null }));
      }
      console.log(`[photoreal] lot enfant OK: ${images.length} image(s) en ${lot.secondes}s (processus isolé)`);
      return images;
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/** Étage 1 (composant HF : tokenizer + text encoder CLIP) — une fois par lot.
 *  transformers v4 remplit le padding avec des 0 : après le premier EOS (49407)
 *  tout jeton doit être EOS (sinon embeddings hors vocabulaire → rendu cassé). */
async function embeddingsCLIP(moteur: MoteurOrt, base: string, prompt: string): Promise<Uint16Array> {
  const tokenizer = await moteur.AutoTokenizer.from_pretrained(path.join(base, "tokenizer"), { localFilesOnly: true });
  const enc = tokenizer(traduirePromptFrEn(prompt), { padding: "max_length", max_length: 77 });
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
  const iEos = liste.indexOf(49407);
  liste = liste.map((v, i) => (iEos >= 0 && i > iEos) || v === 0 ? 49407 : v);
  const inputIds = new BigInt64Array(77);
  for (let i = 0; i < 77; i++) inputIds[i] = BigInt(Number.isFinite(liste[i]) ? liste[i] : 49407);
  const sessionClip = await sessionEphemere(base, fichierClip(base));
  if (!sessionClip) throw new Error("session CLIP indisponible");
  try {
    const outCLIP = await sessionClip.run({ input_ids: new moteur.ort.Tensor("int64", inputIds, [1, 77]) });
    const donnees = outCLIP.last_hidden_state.data as Float32Array | Uint16Array;
    // clip_q8 → fp32 ; repli clip_fp16 → déjà en half
    return donnees instanceof Uint16Array ? donnees : floatVersHalf(Float32Array.from(donnees));
  } finally {
    await sessionClip.release();
  }
}

/** Étages 2-3 pour UNE image : latents déterministes (graine) × σ_max → Euler
 *  1..N pas (composant HF UNet) → VAE fp32 (composant HF) → RGB → PNG.
 *  Sessions passées en argument (réutilisées sur tout le lot) — jamais
 *  libérées ici : le lot gère leur cycle de vie. */
async function produireImage(
  moteur: MoteurOrt,
  base: string,
  sessionUnet: import("onnxruntime-node").InferenceSession,
  sessionVae: import("onnxruntime-node").InferenceSession,
  cacheeHalf: Uint16Array,
  graine: number,
  T: number,
): Promise<Buffer> {
  // 2) UNet : latents déterministes × σ_max, puis pas d'Euler EXACTS du
  //    bundle (planning `trailing` + betas `scaled_linear`, cf.
  //    planificateur-euler.ts). Le planning linéaire maison et la double
  //    mise à l'échelle σ/σ_max sont supprimés : ils cassaient tout pas > 1.
  const configSched = JSON.parse(
    readFileSync(path.join(base, "scheduler/scheduler_config.json"), "utf8"),
  ) as ConfigPlanificateur;
  const plan = construirePlanificateurEuler(configSched, T);
  const CH = 4, D = 64;
  const gauss = rngGaussien(graine);
  let latents: Float32Array = new Float32Array(CH * D * D);
  for (let i = 0; i < latents.length; i++) latents[i] = gauss() * plan.sigmas[0];
  const Tenseur = moteur.ort.Tensor as unknown as new (type: string, data: unknown, dims: number[]) => import("onnxruntime-node").Tensor;
  for (let pas = 0; pas < plan.pas; pas++) {
    const sigma = plan.sigmas[pas];
    const sigmaSuivant = plan.sigmas[pas + 1];
    const entree = normaliserEntreeUnet(latents, sigma);
    const outUNet = await sessionUnet.run({
      sample: new Tenseur("float16", floatVersHalf(entree), [1, CH, D, D]),
      timestep: new Tenseur("int64", BigInt64Array.from([BigInt(plan.timesteps[pas])]), [1]),
      encoder_hidden_states: new Tenseur("float16", cacheeHalf, [1, 77, 1024]),
    });
    const eps = halfVersFloat(Object.values(outUNet)[0].data as Uint16Array);
    latents = pasEuler(latents, eps, sigma, sigmaSuivant, plan.predictionType);
  }

  // 3) VAE fp32 → RGB 512×512 → PNG
  const facteurVae = lireFacteurEchelleVae(base);
  const x0 = new Float32Array(latents.length);
  for (let i = 0; i < x0.length; i++) x0[i] = latents[i] / facteurVae;
  const outVAE = await sessionVae.run({ latent_sample: new moteur.ort.Tensor("float32", x0, [1, CH, D, D]) });
  const v = Object.values(outVAE)[0].data as Float32Array;
  const L = 512;
  const rgb = Buffer.alloc(L * L * 3);
  for (let c = 0; c < 3; c++) for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) {
    const val = Math.max(0, Math.min(1, v[(c * L + y) * L + x] / 2 + 0.5));
    rgb[(y * L + x) * 3 + c] = Math.round(val * 255);
  }
  // 4) MESURE (constat 2026-12-14 : la cascade renvoyait « non-evaluee ») —
  //    score calculé sur les pixels NATIFS, avant agrandissement, pour rester
  //    comparable au barème du service Python.
  rapportQualiteCourant = evaluerPhotorealisme(rgb, L, L);

  // 5) AGRANDISSEMENT déterministe : le service Python fait du Real-ESRGAN,
  //    ici aucun détail n'est inventé (cf. `methode` dans qualite-photoreal).
  const facteur = lireFacteurUpscale();
  if (facteur > 1) {
    const agrandi = agrandirDeterministe(rgb, L, L, facteur);
    return ecrirePngPhotoreal(agrandi.largeur, agrandi.hauteur, Buffer.from(agrandi.pixels));
  }
  return ecrirePngPhotoreal(L, L, rgb);
}

/** Dernier rapport de qualité produit par ce module (chemin Node). Permet
 *  aux appelants de renseigner `validationQualite` sans re-décoder le PNG :
 *  le score est calculé sur les pixels natifs, AVANT agrandissement. */
let rapportQualiteCourant: RapportQualite | null = null;

export function dernierRapportQualite(): RapportQualite | null {
  return rapportQualiteCourant;
}

/** Facteur d'agrandissement déterministe du chemin Node (défaut ×2, 1 pour
 *  désactiver). Ce n'est PAS de la restauration neuronale : voir
 *  qualite-photoreal.ts — Real-ESRGAN reste le rôle du service Python. */
export function lireFacteurUpscale(): number {
  const brut = parseInt(process.env.GEN3_PHOTOREAL_UPSCALE ?? "2", 10);
  return Number.isFinite(brut) ? Math.max(1, Math.min(4, brut)) : 2;
}

/** Dimensions réellement produites par le chemin Node (après agrandissement). */
export function dimensionsPhotoreal(): string {
  const cote = 512 * lireFacteurUpscale();
  return `${cote}x${cote}`;
}

/** Facteur d'échelle latent→pixels déclaré par le VAE du bundle (0.18215
 *  pour SD 1.x/2.x) — lu plutôt que codé en dur : un bundle dérivé avec un
 *  autre VAE ne doit pas produire une image délavée ou saturée. */
export function lireFacteurEchelleVae(base: string): number {
  try {
    const cfg = JSON.parse(readFileSync(path.join(base, "vae/config.json"), "utf8")) as { scaling_factor?: number };
    return typeof cfg.scaling_factor === "number" && cfg.scaling_factor > 0 ? cfg.scaling_factor : 0.18215;
  } catch {
    return 0.18215;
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
