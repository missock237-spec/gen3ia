import "server-only";

/**
 * G-AKAE — EXPÉRIENCES A/B D'ÉVOLUTION NEURONALE (mission §11).
 *
 * Compare référence vs candidat sur LES MÊMES graines de test (jeu
 * séparé de l'entraînement), métrique par métrique :
 *  - régression détectée → rejet immédiat + trace ;
 *  - gain significatif sur score ET aucune régression → promotion possible
 *    (la promotion reste celle de OrchestrateurEvolution, contrôlée) ;
 *  - chaque A/B est sauvegardé (JSONL) avec version moteur et graines.
 */

import { mkdir, appendFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { EvaluateurArchitectureSync, ParametresNeuraux } from "./moteur-evolution-architecture";
import { evaluateurSonde, REFERENCE } from "./moteur-evolution-architecture";
import { VERSION_MOTEUR_GAKAE } from "../experiments/protocoles-isoles";

export const CHEMIN_AB = `${process.cwd()}/var/g-akae/ab.jsonl`;

/** Graines de TEST (séparées des graines de production — anti-surapprentissage). */
export const GRAINES_TEST_AB = [42, 1337, 2718] as const;

export interface ResultatAB {
  readonly reference: { readonly score: number; readonly tempsCpuMs: number; readonly memMo: number; readonly retention: number };
  readonly candidat: { readonly score: number; readonly tempsCpuMs: number; readonly memMo: number; readonly retention: number };
  readonly regressions: readonly string[];
  readonly gains: readonly string[];
  readonly verdict: "candidat_rejete" | "candidat_promotable" | "equivalent";
  readonly grainesTest: readonly number[];
  readonly versionMoteur: string;
}

/** Exécute un A/B complet référence vs candidat, métrique par métrique. */
export function experienceAB(
  candidat: ParametresNeuraux,
  evaluateur: EvaluateurArchitectureSync = evaluateurSonde,
  graines: readonly number[] = GRAINES_TEST_AB,
): ResultatAB {
  const moyenne = (runs: ReadonlyArray<{ score: number; tempsCpuMs: number; memMo: number; retention: number }>) => ({
    score: runs.reduce((s, r) => s + r.score, 0) / runs.length,
    tempsCpuMs: runs.reduce((s, r) => s + r.tempsCpuMs, 0) / runs.length,
    memMo: runs.reduce((s, r) => s + r.memMo, 0) / runs.length,
    retention: runs.reduce((s, r) => s + r.retention, 0) / runs.length,
  });
  const runsRef = graines.map((g) => evaluateur(REFERENCE, g));
  const runsCand = graines.map((g) => evaluateur(candidat, g));
  const reference = moyenne(runsRef);
  const cand = moyenne(runsCand);

  const regressions: string[] = [];
  const gains: string[] = [];
  if (cand.score < reference.score * 0.98) regressions.push(`score ${cand.score.toFixed(3)} < référence ${reference.score.toFixed(3)}`);
  else if (cand.score > reference.score * 1.02) gains.push(`score ${cand.score.toFixed(3)} > ${reference.score.toFixed(3)}`);
  if (cand.tempsCpuMs > reference.tempsCpuMs * 1.25) regressions.push(`CPU ${cand.tempsCpuMs.toFixed(0)} ms > +25 % de ${reference.tempsCpuMs.toFixed(0)} ms`);
  if (cand.memMo > reference.memMo * 1.25) regressions.push(`mémoire ${cand.memMo.toFixed(0)} Mo > +25 % de ${reference.memMo.toFixed(0)} Mo`);
  if (cand.retention < reference.retention - 0.05) regressions.push(`rétention ${cand.retention.toFixed(2)} < ${reference.retention.toFixed(2)} − 0.05 (oubli catastrophique)`);

  const verdict: ResultatAB["verdict"] = regressions.length > 0 ? "candidat_rejete" : gains.length > 0 ? "candidat_promotable" : "equivalent";
  return { reference, candidat: cand, regressions, gains, verdict, grainesTest: [...graines], versionMoteur: VERSION_MOTEUR_GAKAE };
}

/** Sauvegarde traçable de chaque A/B (JSONL, historique conservé). */
export async function sauvegarderAB(resultat: ResultatAB, chemin: string = CHEMIN_AB): Promise<void> {
  await mkdir(dirname(chemin), { recursive: true });
  await appendFile(chemin, `${JSON.stringify({ date: new Date().toISOString(), ...resultat })}\n`, "utf8");
}

/** Boucle : liste les A/B passés (reprise/lecture honnête). */
export async function lireHistoriqueAB(chemin: string = CHEMIN_AB): Promise<ReadonlyArray<ResultatAB & { date: string }>> {
  const { readFile } = await import("node:fs/promises");
  try {
    return (await readFile(chemin, "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as ResultatAB & { date: string });
  } catch {
    return [];
  }
}
