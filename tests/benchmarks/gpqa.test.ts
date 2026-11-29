/**
 * BENCH GPQA (texte, graduate-level) — protocole géant, exécution honnête.
 *
 * Cible du plan : sous-ensemble GPQA restreint au domaine du corpus.
 * ÉTAT RÉEL : GPQA-diamond n'est pas présent localement (les fixtures MMLU
 * le sont — voir mmlu.test.ts qui exécute le protocole RÉELLEMENT). Test
 * sauté avec raison précise.
 */
import { describe, it } from "vitest";

import { ProtocoleBenchmark } from "./harnais";

const GPQA: ProtocoleBenchmark = {
  nom: "GPQA-diamond",
  dataset: "gpqa-diamond (non présent localement — MMLU l'est, voir mmlu.test.ts)",
  professeur: "GPT-5.x / Gemini 3.1 Pro (non accessibles hors ligne ici)",
  datasetLocal: false,
  raisonSaut: "dataset GPQA absent — le protocole de choix multiples exécute déjà sur MMLU (mmlu.test.ts)",
};

describe("bench texte (GPQA)", () => {
  it.skip(`protocole ${GPQA.nom} — SAUTÉ : ${GPQA.raisonSaut}`, () => {
    // (squelette : mêmes métriques que mmlu.test.ts — precisionChoixMultiple)
  });
});
