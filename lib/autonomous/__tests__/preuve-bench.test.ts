import { describe, it, expect } from "vitest";
import { suiteBenchmarks } from "../benchmarks/bench-perf";
import { executerBoucleGakae, getGakae } from "../index";

/** Preuve d'exécution des benchmarks §17 : latence/débit/RAM/CPU réels. */
describe("preuve benchmarks §17", () => {
  it("exécute la suite complète et journalise les mesures", () => {
    const suite = suiteBenchmarks();
    for (const b of suite.benches) {
      console.log(
        `[BENCH] ${b.scenario}: latence=${b.latenceMs}ms débit=${b.debitOpsParSec}ops/s RAMΔ=${b.ramDeltaMo}Mo CPU=${b.cpuMs}ms exactitude=${b.exactitude} graine=${b.graine}`,
      );
      expect(b.latenceMs).toBeGreaterThan(0);
      expect(b.debitOpsParSec).toBeGreaterThan(0);
    }
    console.log(
      `[BENCH] ${suite.experience.scenario}: coût/expérience=${suite.experience.coutParExperienceMs}ms reproductible=${suite.experience.reproductible} RAMΔ=${suite.experience.ramDeltaMo}Mo CPU=${suite.experience.cpuMs}ms`,
    );
    expect(suite.experience.coutParExperienceMs).toBeGreaterThan(0);
    expect(suite.experience.reproductible).toBe(true);
  });
});

/** Preuve d'exécution de la BOUCLE COMPLÈTE §12 : chaque étape réelle tracée. */
describe("preuve boucle de découverte §12", () => {
  it("exécute le cycle complet relié et journalise chaque étape", async () => {
    // DÉMO : réinitialise l'état persisté de la boucle (anti-répétition
    // active — un état d'un run précédent bloquerait légitimement la re-
    // exécution des mêmes objectifs).
    const { rm } = await import("node:fs/promises");
    const { CHEMIN_BOUCLE } = await import("../core/boucle-decouverte");
    await rm(CHEMIN_BOUCLE, { force: true });
    const gakae = await getGakae();
    await gakae.boucle.charger();
    await gakae.memoire.ajouter({ domaine: "physique", contenu: `Preuve boucle : le signal resonant serie${Date.now().toString(36)} transfere son energie au canal`, categorie: "OBSERVATION", provenance: "simulation", methode: "preuve", confiance: 0.5 });
    await gakae.memoire.ajouter({ domaine: "physique", contenu: `Preuve boucle : le canal resonant serie${Date.now().toString(36)} conserve son energie au signal`, categorie: "OBSERVATION", provenance: "simulation", methode: "preuve", confiance: 0.5 });
    const trace = await executerBoucleGakae();
    for (const e of trace.etapes) {
      console.log(`[BOUCLE] ${e.etape} (+${e.dureeMs}ms) → ${e.detail.slice(0, 130)}`);
    }
    console.log(`[BOUCLE] complet=${trace.complet} erreur=${trace.erreur ?? "aucune"}`);
    expect(trace.etapes.length).toBeGreaterThanOrEqual(2);
    expect(trace.etapes[0].etape).toBe("curiosite");
  });
});
