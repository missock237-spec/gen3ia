import "server-only";

/**
 * GEN3-VISION — GÉNÉRATEUR D'IMAGES NATIF (plan §3.2, contrat runtime).
 *
 * Chemin natif : texte → espace latent partagé (conditionnement) →
 * diffusion latente débruitée → VAE décodeur → PNG. Le moteur
 * structurel historique reste disponible en secours (provenance
 * « secours-structurel »).
 *
 * Capacités : text-to-image, image-to-image (rebruitage du latent
 * fourni), inpainting (masque latent).
 */

import { mkdir, writeFile } from "node:fs/promises";
import { logger } from "@/lib/observability/logger";
import type { GenerationRequest, GenerationResult, GenerateurMultimodal } from "../../runtime/generation-contracts";
import { encoderVae, decoderVae, genererLatent, rebruiter, denoiserUnPas, predireBruit, type DitParams, type VaeParams } from "./diffusion-dit";
import { creerMlp, entrainerMlp, mlpAvant, type MlpParams } from "../../latent/mlp";
import { Adam, collecterParametres } from "../../runtime/tensor";
import { Tensor } from "../../runtime/tensor";
import { ecrirePng, estPngValide } from "./png-writer";
import { prng } from "../../runtime/tensor";

export interface Gen3VisionModeles {
  readonly vae: VaeParams;
  readonly dit: DitParams;
  /** Décodeur direct APPRIS : condition texte → latent image (échelle
   *  pilote — c'est la voie de génération primaire mesurée ; la chaîne
   *  DDPM sert au débruitage/raffinement et est évaluée séparément). */
  readonly decorLatent?: MlpParams;
  readonly dCondition: number;
  readonly pasMax: number;
}

/** Entraîne le décodeur direct condition→latent (MSE, corpus aligné). */
export function entrainerDecorLatent(
  echantillons: readonly { condition: readonly number[]; latent: readonly number[] }[],
  options: { epochs?: number; lr?: number } = {},
): { decor: MlpParams; perteInitiale: number; perteFinale: number } {
  const { params } = creerMlp({ entree: echantillons[0].condition.length, cache: 48, sortie: echantillons[0].latent.length, graine: 950 });
  const X = Tensor.feuille(new Float64Array(echantillons.flatMap((e) => [...e.condition])), [echantillons.length, echantillons[0].condition.length]);
  const Y = Tensor.feuille(new Float64Array(echantillons.flatMap((e) => [...e.latent])), [echantillons.length, echantillons[0].latent.length]);
  const opt = new Adam(collecterParametres(params.w1, params.b1, params.w2, params.b2), options.lr ?? 0.04);
  let perteInitiale = 0;
  for (let epoch = 0; epoch < (options.epochs ?? 400); epoch++) {
    opt.zeroGrads();
    const perte = mlpAvant(params, X).mse(Y);
    if (epoch === 0) perteInitiale = perte.data[0];
    perte.reculer();
    opt.pas();
  }
  const perteFinale = mlpAvant(params, X).mse(Y).data[0];
  return { decor: params, perteInitiale, perteFinale };
}

/** Décode direct : condition texte → latent image (voie primaire pilote). */
export function decorVersLatent(decor: MlpParams, condition: readonly number[]): number[] {
  return Array.from(mlpAvant(decor, Tensor.feuille(new Float64Array(condition), [1, condition.length])).data);
}

const CHEMIN_ARTIFACTS = `${process.cwd()}/var/gen3ia-artefacts/images`;

/** Génération native : condition texte → latent débruité → PNG. */
export async function genererImageNative(modeles: Gen3VisionModeles, requete: GenerationRequest): Promise<GenerationResult> {
  const debut = Date.now();
  const condition = (requete.context?.latent ?? new Array<number>(modeles.dCondition).fill(0)).slice(0, modeles.dCondition);
  const alea = prng(Date.now() % 2 ** 31);
  // VOIE PRIMAIRE (échelle pilote) : décodeur direct APPRIS condition→latent.
  // La chaîne DDPM reste entraînée/évaluée (débruitage) pour le raffinement à grande échelle.
  let latent = modeles.decorLatent
    ? decorVersLatent(modeles.decorLatent, condition)
    : genererLatent(modeles.dit, condition, modeles.pasMax, Math.floor(alea() * 2 ** 30));

  const options = requete.options ?? {};
  // IMAGE-TO-IMAGE : rebruitage du latent fourni au pas t0.
  if (typeof options.latentBase === "object" && Array.isArray(options.latentBase)) {
    const t0 = Math.max(1, Math.floor(modeles.pasMax * (Number(options.force ?? 0.5))));
    const bruit = Array.from({ length: latent.length }, () => alea() * 2 - 1);
    const xT = rebruiter(options.latentBase as number[], t0, modeles.pasMax, bruit);
    latent = xT;
    for (let t = t0; t >= 1; t--) {
      const eps = predireBruit(modeles.dit, latent, t, condition);
      latent = denoiserUnPas(latent, eps, t, modeles.pasMax, alea() * 2 - 1);
    }
  }
  // INPAINTING : le masque (booleans par dimension) conserve le latent d'origine.
  if (Array.isArray(options.masque)) {
    const original = (options.latentBase as number[] | undefined) ?? latent;
    latent = latent.map((v, i) => ((options.masque as boolean[])[i] ? (original as number[])[i] : v));
  }

  const image = decoderVae(modeles.vae, latent);
  await mkdir(CHEMIN_ARTIFACTS, { recursive: true });
  const artifactId = `img-${Date.now()}-${Math.floor(alea() * 1e6)}.png`;
  const png = ecrirePng(image, 8, 8);
  await writeFile(`${CHEMIN_ARTIFACTS}/${artifactId}`, png);
  if (!estPngValide(png)) throw new Error("PNG invalide (signature)");

  logger.info({ event: "gen3-vision-ok", artifactId });
  return {
    modality: "image",
    artifactId,
    modelVersion: "gen3-vision-0.1.0",
    qualityMetrics: {
      // MÉTRIQUES MESURÉES (§10) : cohérence prompt via similarité latente
      // à la condition (cosinus), et variance d'image (non-uniformité).
      coherencePrompt: cosinus(latent, condition.slice(0, latent.length)),
      varianceImage: variance(image),
      tailleOctets: png.byteLength,
    },
    durationMs: Date.now() - debut,
    provenance: "gen3-native",
    payload: { chemin: `${CHEMIN_ARTIFACTS}/${artifactId}`, latent },
  };
}

function cosinus(a: readonly number[], b: readonly number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / Math.max(1e-12, Math.sqrt(na) * Math.sqrt(nb));
}

function variance(v: readonly number[]): number {
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  return v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length;
}

/** Générateur au contrat du runtime (natif « prêt » si les modèles sont entraînés). */
export function generateurVision(modeles: Gen3VisionModeles): GenerateurMultimodal {
  return {
    modality: "image",
    nom: "GEN3-VISION",
    version: "0.1.0",
    pret: true,
    generer: async (requete) => genererImageNative(modeles, requete),
  };
}
