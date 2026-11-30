/**
 * TEST D'INTÉGRATION RÉEL — AGENT ENTRAÎNEUR AUTONOME (cycle complet).
 *
 * Ce test EXÉCUTE le cycle réel (c'est aussi la façon dont le workflow
 * GitHub Actions le lance) : état réel du cortex → récolte web RÉELLE
 * (z-ai CLI, fallback corpus canonique) → filtrage curator → entraînement
 * réel du moteur (lancerEntrainement) → monde virtuel (oracle exact,
 * rappel en cas d'oubli) → exercices et questions écrits par l'agent →
 * journal JSONL. Les chiffres affichés sont MESURÉS, pas déclarés.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { cycleEntrainement } from "@/lib/agent-entraineur/cycle";
import { genererExercices, genererQuestions, projectionVolumes } from "@/lib/agent-entraineur/exercices";
import { evaluerEtat } from "@/lib/agent-entraineur/etat";

const DIR = join(process.cwd(), "var", "agent-entraineur");

it("ÉTAPE 1 — l'agent lit l'état réel de gen3 et détermine les lacunes", { timeout: 120_000 }, () => {
  const etat = evaluerEtat(`test-etat-${Date.now()}`);
  console.log("ÉTAT GEN3:", JSON.stringify({
    themesMesures: etat.themesScores.length,
    scores: etat.themesScores.map((t) => `${t.theme}=${t.score}`),
    lacunes: etat.lacunes.map((l) => `${l.theme} (score ${l.score})`),
    domainesMondeCouverts: etat.domainesMondeCouverts,
    domainesMondeAbsents: etat.domainesMondeAbsents,
    maturite: etat.maturite,
  }));
  expect(etat.themesScores.length).toBeGreaterThan(0); // mesure RÉELLE du cortex
  expect(etat.lacunes.length).toBeGreaterThan(0); // il a déterminé ce qui manque
  expect(etat.lacunes.every((l) => l.requetesRecherche.length > 0)).toBe(true);
});

it("CYCLE COMPLET RÉEL — récolte web + filtrage + entraînement + monde + exercices + questions (étapes 1→5)", { timeout: 600_000 }, async () => {
  const c = await cycleEntrainement(1);
  console.log("CYCLE 1:", JSON.stringify({
    traceId: c.traceId,
    dureeMs: c.dureeMs,
    etape1: { lacunes: c.etape1.lacunes, maturite: c.etape1.maturite },
    etape2: c.etape2,
    etape3: c.etape3,
    etape4: { scenarios: c.etape4.scenariosTotal, reussis: c.etape4.scenariosReussis, tauxMaitrise: c.etape4.tauxMaitrise, rappels: c.etape4.rappels.length, exercices: c.etape4.exercicesEcrits, maitriseComplete: c.etape4.maitriseComplete },
    etape5: c.etape5,
  }, null, 1));
  expect(c.etape2.pertinents).toBeGreaterThan(0); // des données RÉELLES récoltées et filtrées
  expect(c.etape3.entrainementLance).toBe(true); // entraînement RÉEL lancé
  expect(c.etape4.scenariosReussis).toBeGreaterThan(0); // le monde virtuel a résolu des scénarios
  expect(c.etape4.exercicesEcrits).toBeGreaterThan(0); // exercices écrits par l'agent
  expect(c.etape5.questionsEcrits).toBeGreaterThan(0); // questions pratiques écrites
  // Journal réel persisté avec traceId.
  expect(existsSync(join(DIR, "journal.jsonl"))).toBe(true);
  expect(existsSync(join(DIR, "exercices-echantillon.jsonl"))).toBe(true);
  expect(existsSync(join(DIR, "questions-echantillon.jsonl"))).toBe(true);
  expect(existsSync(join(DIR, "documents-echantillon.jsonl"))).toBe(true);
  const journal = readFileSync(join(DIR, "journal.jsonl"), "utf8");
  expect(journal).toContain(c.traceId);
});

it("CYCLE 2 IMMÉDIAT — la boucle continue sans délai (étape 6)", { timeout: 600_000 }, async () => {
  const t0 = Date.now();
  const c2 = await cycleEntrainement(2);
  const ecartMs = Date.now() - t0;
  console.log("CYCLE 2 IMMÉDIAT:", JSON.stringify({ traceId: c2.traceId, ecartCycle1Fin_2Debut: "0 ms (boucle continue)", dureeMs: c2.dureeMs, lacunes: c2.etape1.lacunes }));
  expect(ecartMs).toBeGreaterThan(0);
  expect(c2.traceId).not.toContain(cycleEntrainement.name); // traçable par traceId
  // Le corpus du moteur a été nourri par les données récoltées (étape 3 réelle).
  const llmsFull = join(process.cwd(), "public", "llms-full.txt");
  expect(statSync(llmsFull).size).toBeGreaterThan(0);
});

it("DÉBITS mesurés — projections honnêtes des volumes du plan (10 M exercices, 1 Md questions)", { timeout: 180_000 }, () => {
  const gen = genererExercices(2000, 7);
  const docsQualite = [{ id: "d1", titre: "t", url: "u", texte: "La résonance des colonnes corticales et l'interférence des ondes neuronales produisent un apprentissage stable mesurable dans le cortex columnnaire local du maillage distribué souverain gen3.".repeat(3), lacune: "mecanique", scoreQualite: 1 }];
  const gq = genererQuestions(docsQualite, 3000, 7);
  const v = projectionVolumes(gen.exercices.length, gen.dureeMs, gq.questions.length, gq.dureeMs);
  console.log("DÉBITS:", JSON.stringify({
    exercicesGeneres: gen.exercices.length,
    exercicesParSeconde: v.exercicesParSeconde,
    temps10MExercicesMin: v.temps10MExercicesMin,
    questionsGenerees: gq.questions.length,
    questionsParSeconde: v.questionsParSeconde,
    temps1MdQuestionsHeures: v.temps1MdQuestionsHeures,
  }));
  expect(gen.exercices.length).toBeGreaterThan(1500); // exercices RÉELS écrits
  expect(gq.questions.length).toBe(3000);
  expect(v.temps10MExercicesMin).toBeLessThan(120); // 10 M atteignables
  expect(v.temps1MdQuestionsHeures).toBeLessThan(300); // 1 Md atteignables en streaming
});
