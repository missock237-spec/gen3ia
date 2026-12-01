import "server-only";

/**
 * G-AKAE — BENCHMARKS DE PERFORMANCE (mission §17).
 *
 * Mesures RÉELLES (performance.now + process.memoryUsage), scénarios
 * reproductibles (graines fixes), jeux de validation indépendants.
 * Renvoie aussi le coût par expérience et le débit (opérations/s).
 */

import { memoireTestCorpus } from "./corpus-test";
import { ModeleMasque } from "../discovery/self-supervised/moteur-self-supervise";
import { simulerPhysique } from "../discovery/simulation/moteur-simulation";
import { RegistreProtocoles, protocoleRelationLineaire, concevoirExperience, ExecuterExperiment, analyserResultats, verifierReproductibilite } from "../discovery/experiments/moteur-experiments";

export interface BenchPerf {
  readonly scenario: string;
  readonly latenceMs: number;
  readonly debitOpsParSec: number;
  readonly ramDeltaMo: number;
  readonly cpuMs: number;
  readonly exactitude: number | null;
  readonly graine: number;
}

/** Bench 1 — masked prediction sur le corpus de test indépendant. */
export function benchSelfSupervise(graine = 42): BenchPerf {
  const rssAvant = process.memoryUsage().rss;
  const cpuAvant = process.cpuUsage().user;
  const t0 = performance.now();
  const modele = new ModeleMasque();
  const corpus = memoireTestCorpus.slice(0, 30);
  const sequences = corpus.map((t) => t.toLowerCase().match(/[a-zà-ÿ0-9]{2,}/g) ?? []).filter((s) => s.length > 4);
  modele.apprendre(sequences.slice(1));
  const evalResult = modele.evaluerMasque(sequences[0]);
  const latenceMs = Math.round((performance.now() - t0) * 100) / 100;
  const cpuMs = Math.round((process.cpuUsage().user - cpuAvant) / 1000);
  const ramDeltaMo = Math.round(((process.memoryUsage().rss - rssAvant) / 1024 / 1024) * 100) / 100;
  return {
    scenario: "self_supervised_masked_prediction",
    latenceMs,
    debitOpsParSec: Math.round((evalResult.nMasques / Math.max(0.001, latenceMs / 1000)) * 10) / 10,
    ramDeltaMo,
    cpuMs,
    exactitude: Math.round(evalResult.precision * 1000) / 1000,
    graine,
  };
}

/** Bench 2 — simulation RK4 (100 pas physiques réels). */
export function benchSimulation(graine = 42): BenchPerf {
  const rssAvant = process.memoryUsage().rss;
  const cpuAvant = process.cpuUsage().user;
  const t0 = performance.now();
  const serie = simulerPhysique(4, 0.2, [1, 0], 10, 0.01);
  const latenceMs = Math.round((performance.now() - t0) * 100) / 100;
  const cpuMs = Math.round((process.cpuUsage().user - cpuAvant) / 1000);
  const ramDeltaMo = Math.round(((process.memoryUsage().rss - rssAvant) / 1024 / 1024) * 100) / 100;
  return {
    scenario: "simulation_rk4_oscillateur",
    latenceMs,
    debitOpsParSec: Math.round((serie.length / Math.max(0.001, latenceMs / 1000)) * 10) / 10,
    ramDeltaMo,
    cpuMs,
    exactitude: null, // simulation déterministe — pas de tâche de classification
    graine,
  };
}

/** Bench 3 — expérience complète isolée (conception → exécution → analyse → rejeu). */
export function benchExperience(graine = 42): BenchPerf & { coutParExperienceMs: number; reproductible: boolean } {
  const rssAvant = process.memoryUsage().rss;
  const cpuAvant = process.cpuUsage().user;
  const t0 = performance.now();
  const registre = new RegistreProtocoles();
  registre.enregistrer("relation-lineaire", protocoleRelationLineaire);
  const exp = concevoirExperience({
    hypotheseId: `bench-${graine}`,
    protocole: "relation-lineaire",
    variableIndep: "a",
    variableDep: "b",
    niveaux: [0, 5, 10, 15, 20],
    facteursFixes: { penteReelle: 2, bruit: 0.05 },
  });
  const resultats = new ExecuterExperiment(registre).executer(exp, { ms: 5_000, memMo: 256, operations: 16 });
  const rapport = analyserResultats(resultats, 0.3);
  const reproductible = verifierReproductibilite(resultats, registre);
  const latenceMs = Math.round((performance.now() - t0) * 100) / 100;
  const cpuMs = Math.round((process.cpuUsage().user - cpuAvant) / 1000);
  const ramDeltaMo = Math.round(((process.memoryUsage().rss - rssAvant) / 1024 / 1024) * 100) / 100;
  return {
    scenario: "experience_isolee_complete",
    latenceMs,
    debitOpsParSec: Math.round((resultats.essais.length / Math.max(0.001, latenceMs / 1000)) * 10) / 10,
    ramDeltaMo,
    cpuMs,
    exactitude: rapport ? Math.round(rapport.ecartMesure * 1000) / 1000 : null,
    graine,
    coutParExperienceMs: latenceMs,
    reproductible,
  };
}

/** Suite complète de benchmarks (scénarios reproductibles, graines fixes). */
export function suiteBenchmarks(): { benches: BenchPerf[]; experience: BenchPerf & { coutParExperienceMs: number; reproductible: boolean }; date: string } {
  return {
    benches: [benchSelfSupervise(), benchSimulation()],
    experience: benchExperience(),
    date: new Date().toISOString(),
  };
}
