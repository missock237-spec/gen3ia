/**
 * BENCHMARKS DES GÉANTS — harnais commun (socle 5.4).
 *
 * Chaque benchmark suit le même protocole que les géants et PUBLIE les
 * scores mêmes s'ils sont inférieurs. Les datasets/protesseurs absents de
 * l'environnement sont DÉCLARÉS : le test est sauté avec la raison précise —
 * jamais de score fabriqué sur données synthétiques présentées comme réelles.
 */

import { readFileSync } from "node:fs";

export interface ProtocoleBenchmark {
  readonly nom: string;
  readonly dataset: string;
  readonly professeur: string;
  /** Le dataset est-il présent localement ? */
  readonly datasetLocal: boolean;
  /** Raison du saut si non exécutable. */
  readonly raisonSaut?: string;
}

/** Charge un dataset JSON local, ou lève une erreur claire. */
export function chargerDatasetLocal(chemin: string): unknown {
  return JSON.parse(readFileSync(chemin, "utf-8"));
}

/** PSNR — métrique image RÉELLE (utilisable dès qu'un dataset d'évaluation
 *  d'images est disponible ; validée sur données synthétiques ci-dessous). */
export function psnr(reference: Float32Array, test: Float32Array, max = 1): number {
  let mse = 0;
  for (let i = 0; i < reference.length; i++) {
    const d = reference[i] - test[i];
    mse += d * d;
  }
  mse /= reference.length;
  return mse === 0 ? Infinity : 10 * Math.log10((max * max) / mse);
}

/** Précision à choix multiples (protocole MMLU/GPQA : argmax + abstention). */
export function precisionChoixMultiple(scores: readonly number[], reponseCorrecte: number, seuilAbstention = 0): "correct" | "incorrect" | "abstention" {
  const trie = [...scores].sort((a, b) => b - a);
  if (trie[0] - trie[1] < seuilAbstention) return "abstention";
  return scores.indexOf(Math.max(...scores)) === reponseCorrecte ? "correct" : "incorrect";
}
