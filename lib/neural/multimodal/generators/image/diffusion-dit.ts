/**
 * GEN3-VISION — DIFFUSION LATENTE (plan §3.2).
 *
 * Architecture cible du plan, à échelle pilote HONNÊTE :
 *  - VAE-lite : projections linéaires image 8×8×3 (192) ↔ latent (24) ;
 *  - Noise scheduler COSINUS (DDPM) — α̅_t contrôlable ;
 *  - Dénoiseur DiT-lite : tokens = patches du latent + embedding du pas de
 *    temps, CONDITIONNEMENT par le vecteur TEXTE de l'espace latent
 *    partagé (cross-attention, plan §4) ;
 *  - Image-to-image (rebruitage) et inpainting (masque latent) ;
 *  - Entraînement RÉEL : MSE de bruit sur le corpus synthétique aligné.
 *
 * Le critère de fidélité au prompt (§10.1) est MESURÉ : le latent généré
 * sous condition « scène A » doit être plus proche du latent propre de la
 * scène A que de toute autre scène.
 */

import { Adam, collecterParametres, initHe, Tensor, zeros, prng } from "../../runtime/tensor";
import { creerCrossAttention, crossAttention, type CrossAttentionParams } from "../../latent/cross-attention";

/* --------------------------- VAE-lite --------------------------- */

export interface VaeParams {
  readonly enc: Tensor; // (dImage × latent)
  readonly bEnc: Tensor;
  readonly dec: Tensor; // (latent × dImage)
  readonly bDec: Tensor;
  readonly dImage: number;
}

export function creerVae(dImage = 192, latent = 24, graine = 500): VaeParams {
  return {
    enc: initHe(dImage, latent, graine), bEnc: zeros(1, latent),
    dec: initHe(latent, dImage, graine + 1), bDec: zeros(1, dImage),
    dImage,
  };
}

/** Encode une image (aplatie) vers le latent. */
export function encoderVae(vae: VaeParams, pixels: readonly number[]): number[] {
  const x = Tensor.feuille(new Float64Array(pixels), [1, pixels.length]);
  return Array.from(x.matmul(vae.enc).plusBiais(vae.bEnc).tanh().data);
}

/** Décode un latent vers une image (valeurs [0,1]). */
export function decoderVae(vae: VaeParams, latent: readonly number[]): number[] {
  const x = Tensor.feuille(new Float64Array(latent), [1, latent.length]);
  return Array.from(x.matmul(vae.dec).plusBiais(vae.bDec).sigmoide().data);
}

/* --------------------------- Noise scheduler (cosinus) --------------------------- */

/** α̅_t (cosine schedule) : contrôle le mélange signal/bruit à chaque pas. */
export function alphaBarCosinus(t: number, T: number): number {
  const s = 0.008;
  const f = Math.cos(((t / T + s) / (1 + s)) * (Math.PI / 2)) ** 2;
  const f0 = Math.cos((s / (1 + s)) * (Math.PI / 2)) ** 2;
  return Math.min(1, Math.max(1e-5, f / f0));
}

/** Rebruitage DDPM : x_t = √α̅_t·x_0 + √(1−α̅_t)·ε. */
export function rebruiter(x0: readonly number[], t: number, T: number, bruit: readonly number[]): number[] {
  const a = alphaBarCosinus(t, T);
  return x0.map((v, i) => Math.sqrt(a) * v + Math.sqrt(1 - a) * bruit[i]);
}

/** Un pas de débruitage DDPM : x_t → x_{t−1} (transition exacte via x̂₀). */
export function denoiserUnPas(xT: readonly number[], epsilonPred: readonly number[], t: number, T: number, bruit: number | null): number[] {
  const abT = alphaBarCosinus(t, T);
  const abT1 = alphaBarCosinus(t - 1, T);
  const sigma = t > 1 ? Math.sqrt(Math.max(0, 1 - abT1)) * 0.1 : 0;
  return xT.map((v, i) => {
    // x̂₀ = (x_t − √(1−α̅_t)·ε) / √α̅_t, puis transition vers t−1.
    const x0Est = (v - Math.sqrt(1 - abT) * epsilonPred[i]) / Math.sqrt(Math.max(1e-9, abT));
    const epsilonSuivant = epsilonPred[i] + sigma * (bruit ?? 0);
    return Math.sqrt(abT1) * x0Est + Math.sqrt(Math.max(0, 1 - abT1)) * epsilonSuivant;
  });
}

/* --------------------------- Dénoiseur DiT-lite --------------------------- */

export interface DitParams {
  readonly embeddingTemps: Tensor; // pasMax × dModel
  readonly wPatch: Tensor; // dModel × dimLatent (tokens = patches + temps)
  readonly attention: CrossAttentionParams;
  readonly wTexte: Tensor; // dModel × dCondition
  readonly wSortie: Tensor; // dModel × dimLatent
  readonly bSortie: Tensor;
  readonly dModel: number;
  readonly patches: number;
  readonly dimLatent: number;
  readonly pasMax: number;
}

export function creerDit(dimLatent = 24, patches = 4, dModel = 48, pasMax = 16, graine = 600, dCondition = 32): DitParams {
  const taillePatch = Math.max(1, Math.floor(dimLatent / patches));
  return {
    embeddingTemps: initHe(pasMax, dModel, graine).fois(0.3),
    wPatch: initHe(taillePatch, dModel, graine + 1),
    attention: creerCrossAttention(dModel, 4, graine + 2),
    wTexte: initHe(dCondition, dModel, graine + 3),
    wSortie: initHe(dModel, taillePatch, graine + 4).fois(0.3),
    bSortie: zeros(1, taillePatch),
    dModel,
    patches,
    dimLatent,
    pasMax,
  };
}

/** Passe avant TENSORISÉE du dénoiseur (pour l'entraînement avec gradients). */
export function predireBruitTenseur(params: DitParams, xT: Tensor, pas: number, conditionTexte: Tensor): Tensor {
  const taillePatch = Math.floor(params.dimLatent / params.patches);
  const patchesData = new Float64Array(params.patches * taillePatch);
  for (let i = 0; i < params.patches; i++) {
    for (let d = 0; d < taillePatch; d++) patchesData[i * taillePatch + d] = xT.data[i * taillePatch + d];
  }
  const patches = Tensor.feuille(patchesData, [params.patches, taillePatch]);
  // Tokens : projection patch → dModel, puis biais temporel (embedding du pas).
  const tokens = patches.matmul(params.wPatch).plusBiais(params.embeddingTemps.lignes([Math.max(0, Math.min(params.pasMax - 1, pas))]));
  // Conditionnement texte : 4 tokens virtuels projetés.
  const cond = conditionTexte.matmul(params.wTexte).lignes([0, 0, 0, 0]);
  // Cross-attention patches ↔ texte + RÉSIDUEL (les patches conservent
  // leur propre information — gradient non dégénéré).
  const attendu = crossAttention(params.attention, tokens, cond, cond).plusFacteur(tokens, 1);
  // Sortie : retour vers l'espace latent (prédiction du bruit).
  return attendu.matmul(params.wSortie).plusBiais(params.bSortie);
}

/** Version numérique (échantillonnage) : ε̂ depuis un vecteur latent. */
export function predireBruit(params: DitParams, xT: readonly number[], pas: number, conditionTexte: readonly number[]): number[] {
  const x = Tensor.feuille(new Float64Array(xT), [1, xT.length]);
  const cond = Tensor.feuille(new Float64Array(conditionTexte), [1, conditionTexte.length]);
  return Array.from(predireBruitTenseur(params, x, pas, cond).data);
}

/**
 * Échantillonnage DDIM DÉTERMINISTE (amélioration maintenance) : aucun
 * bruit réinjecté pendant la chaîne — le conditionnement texte s'exprime
 * pleinement et la génération est reproductible (même condition → même
 * latent). L'option bruit reste disponible via genererLatentStochastique.
 */
export function genererLatent(params: DitParams, conditionTexte: readonly number[], pasMax: number, graine = 99): number[] {
  const alea = prng(graine);
  let x = Array.from({ length: params.dimLatent }, () => alea() * 2 - 1);
  for (let t = pasMax; t >= 1; t--) {
    const eps = predireBruit(params, x, t, conditionTexte);
    const abT = alphaBarCosinus(t, pasMax);
    const abT1 = alphaBarCosinus(t - 1, pasMax);
    // x̂₀ puis saut déterministe : x_{t−1} = √α̅_{t−1}·x̂₀
    x = x.map((v, i) => {
      const x0Est = (v - Math.sqrt(1 - abT) * eps[i]) / Math.sqrt(Math.max(1e-9, abT));
      return Math.sqrt(abT1) * x0Est;
    });
  }
  return x;
}

/** Variante stochastique (conservée pour la diversité créative). */
export function genererLatentStochastique(params: DitParams, conditionTexte: readonly number[], pasMax: number, graine = 99): number[] {
  const alea = prng(graine);
  let x = Array.from({ length: params.dimLatent }, () => alea() * 2 - 1);
  for (let t = pasMax; t >= 1; t--) {
    const eps = predireBruit(params, x, t, conditionTexte);
    x = denoiserUnPas(x, eps, t, pasMax, alea() * 2 - 1);
  }
  return x;
}

/** Entraînement du dénoiseur : MSE(ε̂, ε) sur le corpus synthétique aligné. */
export function entrainerDit(
  params: DitParams,
  echantillons: readonly { latent: readonly number[]; condition: readonly number[] }[],
  options: { epochs?: number; lr?: number; pasMax?: number; graine?: number } = {},
): { perteInitiale: number; perteFinale: number; historique: readonly number[] } {
  const epochs = options.epochs ?? 120;
  const pasMax = options.pasMax ?? 16;
  const alea = prng(options.graine ?? 777);
  const paramsListe = collecterParametres(params.embeddingTemps, params.wPatch, params.wSortie, params.bSortie, params.attention.wq, params.attention.wk, params.attention.wv);
  const opt = new Adam(paramsListe, options.lr ?? 0.02);
  const historique: number[] = [];
  let perteInitiale = 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (const echantillon of echantillons) {
      opt.zeroGrads();
      const pas = Math.floor(alea() * (pasMax - 1)) + 1;
      const bruit = Array.from({ length: echantillon.latent.length }, () => alea() * 2 - 1);
      const xT = rebruiter(echantillon.latent, pas, pasMax, bruit);
      const x = Tensor.feuille(new Float64Array(xT), [1, xT.length]);
      const cond = Tensor.feuille(new Float64Array(echantillon.condition), [1, echantillon.condition.length]);
      const cible = Tensor.feuille(new Float64Array(bruit), [1, bruit.length]);
      // Aplatir les patches → un vecteur latent (P×taillePatch → 1×dimLatent).
      const sortie = predireBruitTenseur(params, x, pas, cond);
      const epsVec = aplatir(sortie);
      const perte = epsVec.mse(cible);
      if (perteInitiale === 0) perteInitiale = perte.data[0];
      perte.reculer();
      opt.pas();
    }
    if (epoch % Math.max(1, Math.floor(epochs / 8)) === 0) {
      const dernier = echantillons[0];
      const bruitZero = new Array<number>(dernier.latent.length).fill(0);
      const xT = rebruiter(dernier.latent, 8, pasMax, bruitZero);
      const evaluation = aplatir(predireBruitTenseur(params, Tensor.feuille(new Float64Array(xT), [1, xT.length]), 8, Tensor.feuille(new Float64Array(dernier.condition), [1, dernier.condition.length]))).mse(Tensor.feuille(new Float64Array(bruitZero), [1, bruitZero.length])).data[0];
      historique.push(evaluation);
    }
  }
  const dernier = echantillons[0];
  const pas = 8;
  const bruit = Array.from({ length: dernier.latent.length }, () => 0);
  const xT = rebruiter(dernier.latent, pas, pasMax, bruit);
  const perteFinale = aplatir(predireBruitTenseur(params, Tensor.feuille(new Float64Array(xT), [1, xT.length]), pas, Tensor.feuille(new Float64Array(dernier.condition), [1, dernier.condition.length]))).mse(Tensor.feuille(new Float64Array(bruit), [1, bruit.length])).data[0];
  return { perteInitiale, perteFinale, historique };
}

/** Aplatissage (T×D → 1×T·D) — conserve le graphe de gradient. */
function aplatir(x: Tensor): Tensor {
  return Tensor.operation(new Float64Array(x.data), [1, x.data.length], [x], (out) => {
    for (let i = 0; i < x.data.length; i++) x.grad![i] += out.grad![i];
  });
}
