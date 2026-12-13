/**
 * FOURNISSEUR DIFFUSION LOCAL — gen3 (demande : entraîné sur CIFAR-10 /
 * CelebA / COCO via Kaggle, générer des images avec les données réelles)
 *
 * Le UNet entraîné (export ONNX, 0,93M paramètres) débuisse un bruit fixé
 * par graine via onnxruntime-node (CPU, sans torch) — échantillonneur DDIM
 * déterministe (40 pas), mêmes formules que l'échantillonnage Python.
 *
 * HONNÊTETÉ (étiquette `niveauRealisme`) : le rendu reste "structurel-local"
 * — le modèle est une ÉBAUCHE apprise sur CPU (perte documentée) ; il est
 * étiqueté fournisseur "gen3-diffusion-local-32" et NE PRÉTEND PAS au
 * photoréalisme réseau. Activé par GEN3_DIFFUSION=1 avec présence du ONNX ;
 * sinon la façade retombe sur le composeur structurel (inchangé).
 */

import "server-only";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { PlanScene } from "./encodeur-prompt-scene";
import type { RenduImage } from "./generateur-images";
import { ecrirePNG } from "./generateur-images";

/**
 * CLASSES DE LA DIFFUSION CONDITIONNELLE (entraînée CIFAR-10 + CelebA) :
 * 0 avion, 1 automobile, 2 oiseau, 3 chat, 4 cerf, 5 chien, 6 grenouille,
 * 7 cheval, 8 bateau, 9 camion, 10 visage (CelebA). Le prompt français est
 * mappé par lexique ; SANS classe reconnue → null (la façade retombe sur le
 * composeur structurel typé) — jamais d'image hors-sujet.
 */
export const NOMS_CLASSES = [
  "avion", "automobile", "oiseau", "chat", "cerf", "chien", "grenouille", "cheval", "bateau", "camion", "visage",
] as const;

const LEXIQUE_CLASSES: ReadonlyArray<readonly [RegExp, number]> = [
  [/\b(avion|a[ée]ronef|jet|biplan)\b/i, 0],
  [/\b(voiture|automobile|auto)\b/i, 1],
  [/\b(oiseau|mouette|corbeau|pigeon|canard)\b/i, 2],
  [/\b(chat|chaton)\b/i, 3],
  [/\b(cerf|biche)\b/i, 4],
  [/\b(chien|chiot)\b/i, 5],
  [/\b(grenouille)\b/i, 6],
  [/\b(cheval|jument|poulain)\b/i, 7],
  [/\b(bateau|navire|voilier|barque)\b/i, 8],
  [/\b(camion)\b/i, 9],
  [/\b(homme|femme|enfant|visage|portrait|personne|personnage|monsieur|dame)\b/i, 10],
];

/** Classe du prompt français, ou null si rien de reconnu. */
export function classeDuPrompt(prompt: string): number | null {
  for (const [re, c] of LEXIQUE_CLASSES) {
    if (re.test(prompt)) return c;
  }
  return null;
}

export const T_PAS = 500;
export const PAS_DDIM = 40;
export const TAILLE = 32;

/** Chemin du modèle ONNX (artefact d'entraînement dans le dépôt). */
export function cheminOnnx(): string {
  return process.env.GEN3_DIFFUSION_ONNX ?? join(process.cwd(), "assets", "gen3-diffusion-unet.onnx");
}

/** Œuvre du composeur : graine déterministe du plan → bruit reproductible. */
function graineDuPlan(plan: PlanScene): number {
  let h = 2166136261;
  const s = `${plan.prompt}|${plan.eclairage}|${plan.cadrage}|${plan.sujet}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** PRNG déterministe (xorshift 32 bits) → gaussiennes Box-Muller. */
function bruitDeterministe(graine: number, n: number): Float32Array {
  let s = graine || 1;
  const out = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    const u1 = (s % 4294967296) / 4294967296;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    const u2 = (s % 4294967296) / 4294967296;
    const g = Math.sqrt(-2 * Math.log(Math.max(u1, 1e-12))) * Math.cos(2 * Math.PI * u2);
    out[i] = Math.max(-6, Math.min(6, g));
    acc += out[i] * out[i];
  }
  const rms = Math.sqrt(acc / n) || 1;
  for (let i = 0; i < n; i++) out[i] /= rms;
  return out;
}

/** ᾱ_t du calendrier DDPM (β linéaire 1e-4 → 0,02 sur 500 pas). */
export function alphaCumule(): Float64Array {
  const alphas = new Float64Array(T_PAS);
  let cumul = 1;
  for (let t = 0; t < T_PAS; t++) {
    const beta = 1e-4 + ((0.02 - 1e-4) * t) / (T_PAS - 1);
    cumul *= 1 - beta;
    alphas[t] = cumul;
  }
  return alphas;
}

/** Types minimaux du moteur ONNX (sans dépendre du paquet natif) : le wasm
 *  d'onnxruntime-web et le natif partagent la même surface utilisée ici. */
interface TensorOnnx {
  data: Float32Array | ArrayBufferLike;
  dims: readonly number[];
}
interface SessionOnnx {
  run: (alimentations: Record<string, unknown>) => Promise<Record<string, TensorOnnx>>;
}
interface MoteurOnnx {
  ort: {
    Tensor: new (type: string, donnees: Float32Array | BigInt64Array, dims: readonly number[]) => object;
    InferenceSession: { create: (chemin: string, options?: Record<string, unknown>) => Promise<SessionOnnx> };
  };
  fournisseurs: string[];
}

/** Chargement du moteur ONNX : wasm (onnxruntime-web, universel — aucun
 *  binding natif, fonctionne dans Next ET vitest) d'abord ; le module natif
 *  onnxruntime-node via require CJS en repli (via createRequire, hors
 *  bundler). Les .wasm sont résolus par chemin absolu du dist du paquet. */
async function chargerMoteurOnnx(): Promise<MoteurOnnx | null> {
  try {
    const { createRequire } = await import("node:module");
    const requiert = createRequire(import.meta.url);
    const nomWeb = ["onnxruntime", "web"].join("-");
    const ort = requiert(nomWeb) as unknown as MoteurOnnx["ort"] & { env: { wasm: { wasmPaths: string } } };
    const dossierDist = join(process.cwd(), "node_modules", nomWeb, "dist") + "/";
    ort.env.wasm.wasmPaths = dossierDist;
    return { ort, fournisseurs: ["wasm"] };
  } catch {
    try {
      const requiert2 = createRequireFn();
      const nomNode = ["onnxruntime", "node"].join("-");
      const ort = requiert2(nomNode) as unknown as MoteurOnnx["ort"];
      return { ort, fournisseurs: ["CPUExecutionProvider"] };
    } catch {
      return null;
    }
  }
}

function createRequireFn(): (id: string) => unknown {
  // séparée pour rester hors portée des bundlers (require dynamique CJS)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("node:module").createRequire(import.meta.url);
}

/** Génération DDIM complète → RenduImage honnête, ou null si indisponible. */
export async function tenterDiffusionLocale(plan: PlanScene): Promise<RenduImage | null> {
  if (process.env.GEN3_DIFFUSION !== "1") return null;
  // CONDITIONNEMENT PROMPT → CLASSE : sans classe reconnue, pas de génération
  // neuronale (elle serait hors-sujet) — null → composeur structurel typé.
  const classe = classeDuPrompt(plan.prompt);
  if (classe === null) return null;
  const chemin = cheminOnnx();
  if (!existsSync(chemin)) return null;
  // Moteur ONNX universel (wasm) puis natif en repli — voir chargerMoteurOnnx.
  const moteur = await chargerMoteurOnnx();
  if (!moteur) return null;

  const meta = JSON.parse(readFileSync(join(chemin, "..", "export-onnx.json"), "utf-8")) as {
    pas_entrainement: number;
  };
  const session = await moteur.ort.InferenceSession.create(chemin, { executionProviders: moteur.fournisseurs });

  const alphas = alphaCumule();
  const bruit = bruitDeterministe(graineDuPlan(plan), 3 * TAILLE * TAILLE);
  let donnees = Float32Array.from(bruit);
  const forme = [1, 3, TAILLE, TAILLE] as const;

  const indicesPas: number[] = [];
  for (let i = 0; i < PAS_DDIM; i++) indicesPas.push(Math.round((i * (T_PAS - 1)) / (PAS_DDIM - 1)));

  // boucle DDIM de PAS_DDIM-1 → 1 puis pas final vers x0 (même algorithme que Python)
  for (let i = PAS_DDIM - 1; i >= 0; i--) {
    const tMaintenant = indicesPas[i];
    const tb = new moteur.ort.Tensor("int64", BigInt64Array.from([BigInt(tMaintenant)]), [1]);
    const cb = new moteur.ort.Tensor("int64", BigInt64Array.from([BigInt(classe)]), [1]);
    const image = new moteur.ort.Tensor("float32", donnees, [...forme]);
    const sortie = await session.run({ image, pas_t: tb, classe: cb });
    const eps = sortie["bruit_predit"].data as Float32Array;
    const ac = alphas[tMaintenant];
    const acp = i >= 1 ? alphas[indicesPas[i - 1]] : 1;
    const suivant = new Float32Array(eps.length);
    for (let j = 0; j < eps.length; j++) {
      const x0 = (donnees[j] - Math.sqrt(1 - ac) * eps[j]) / Math.sqrt(ac);
      suivant[j] = Math.sqrt(acp) * x0 + (i >= 1 ? Math.sqrt(1 - acp) * eps[j] : 0);
    }
    donnees = suivant;
  }

  // NCHW [-1,1] → RGB [0,255], agrandis ×8 (256×256, plus proche voisin)
  const pixels = Buffer.alloc(256 * 256 * 3);
  for (let y = 0; y < 256; y++) {
    const sy = Math.floor(y / 8);
    for (let px = 0; px < 256; px++) {
      const sx = Math.floor(px / 8);
      const i = (sy * TAILLE + sx) * 3;
      pixels[(y * 256 + px) * 3] = Math.round(Math.max(0, Math.min(1, (donnees[i] + 1) / 2)) * 255);
      pixels[(y * 256 + px) * 3 + 1] = Math.round(Math.max(0, Math.min(1, (donnees[i + 1] + 1) / 2)) * 255);
      pixels[(y * 256 + px) * 3 + 2] = Math.round(Math.max(0, Math.min(1, (donnees[i + 2] + 1) / 2)) * 255);
    }
  }
  return {
    png: ecrirePNG(256, 256, pixels),
    largeur: 256,
    hauteur: 256,
    // étiquette honnête : ébauche apprise sur CPU — PAS "photoréaliste-réseau"
    niveauRealisme: "structurel-local",
    fournisseur: `gen3-diffusion-local-32 ${NOMS_CLASSES[classe]} (${meta.pas_entrainement} pas d'entraînement)`,
  };
}
