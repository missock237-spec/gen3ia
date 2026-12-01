/**
 * GEN3 LATENT — PERCEPTRON MULTI-COUCHE APPRIS (plan §4.1).
 *
 * Bloc universel des encodeurs : entrée modale → Projection(in→caché)
 * SiLU → Projection(caché→D). Poids réels entraînables via le moteur de
 * tenseurs, sérialisables vers le registre (§Phase 1).
 */

import { Adam, collecterParametres, initHe, Tensor, zeros, prng } from "../runtime/tensor";

export interface MlpParams {
  readonly w1: Tensor;
  readonly b1: Tensor;
  readonly w2: Tensor;
  readonly b2: Tensor;
}

export interface MlpConfig {
  readonly entree: number;
  readonly cache: number;
  readonly sortie: number;
  readonly graine: number;
}

export function creerMlp(config: MlpConfig): { params: MlpParams; config: MlpConfig } {
  return {
    config,
    params: {
      w1: initHe(config.entree, config.cache, config.graine),
      b1: zeros(1, config.cache),
      w2: initHe(config.cache, config.sortie, config.graine + 1),
      b2: zeros(1, config.sortie),
    },
  };
}

/** Passe avant : x (lignes = échantillons) → sortie (lignes × D). */
export function mlpAvant(params: MlpParams, x: Tensor): Tensor {
  return x.matmul(params.w1).plusBiais(params.b1).silu().matmul(params.w2).plusBiais(params.b2);
}

/** Entraînement par MSE (décodeurs, têtes spécialisées). */
export function entrainerMlp(
  params: MlpParams,
  entrees: number[][],
  cibles: number[][],
  options: { epochs?: number; lr?: number; graine?: number } = {},
): { perteInitiale: number; perteFinale: number; historique: number[] } {
  const epochs = options.epochs ?? 300;
  const alea = prng(options.graine ?? 1234);
  const X = Tensor.feuille(new Float64Array(entrees.flat()), [entrees.length, entrees[0].length]);
  const Y = Tensor.feuille(new Float64Array(cibles.flat()), [cibles.length, cibles[0].length]);
  const opt = new Adam(collecterParametres(params.w1, params.b1, params.w2, params.b2), options.lr ?? 0.02);
  const historique: number[] = [];
  const permutation = () => Array.from({ length: entrees.length }, (_, i) => i).sort(() => alea() - 0.5);
  let perteInitiale = 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    opt.zeroGrads();
    const indices = epoch % 5 === 0 ? permutation() : Array.from({ length: entrees.length }, (_, i) => i);
    const sortie = mlpAvant(params, X.lignes(indices)).mse(Y.lignes(indices));
    if (epoch === 0) perteInitiale = sortie.data[0];
    if (epoch % Math.max(1, Math.floor(epochs / 10)) === 0) historique.push(sortie.data[0]);
    sortie.reculer();
    opt.pas();
  }
  const perteFinale = mlpAvant(params, X).mse(Y).data[0];
  return { perteInitiale, perteFinale, historique };
}

/** Sérialisation vers le format du registre (préfixe = identité du modèle). */
export function mlpVersPoids(params: MlpParams, config: MlpConfig, prefixe = ""): Record<string, { shape: [number, number]; data: number[] }> {
  const enc = (t: Tensor) => ({ shape: [...t.shape] as [number, number], data: Array.from(t.data) });
  const cle = (nom: string) => `${prefixe}${nom}:${config.entree}:${config.cache}:${config.sortie}`;
  return {
    [cle("w1")]: enc(params.w1),
    [cle("b1")]: enc(params.b1),
    [cle("w2")]: enc(params.w2),
    [cle("b2")]: enc(params.b2),
  };
}
