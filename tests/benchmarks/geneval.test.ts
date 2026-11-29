/**
 * BENCHS IMAGE (GenEval + HPSv2) — protocole géant, exécution honnête.
 *
 * Cible du plan : égaler SD 3.5 Large sur GenEval et HPSv2 avec ≤ 4 Go VRAM.
 * ÉTAT RÉEL : SD 3.5 Large n'est pas téléchargé localement, aucune
 * distillation d'image n'a eu lieu, les datasets GenEval/HPSv2 ne sont pas
 * présents. Tests sautés avec raison ; le harnais métrique est validé sur
 * données synthétiques étiquetées comme telles (PSNR partagé avec la vidéo).
 */
import { describe, expect, it } from "vitest";

import { precisionChoixMultiple, ProtocoleBenchmark, psnr } from "./harnais";

const GENEVAL: ProtocoleBenchmark = {
  nom: "GenEval",
  dataset: "geneval (non présent localement)",
  professeur: "Stable Diffusion 3.5 Large (poids ouverts — à télécharger hors ligne)",
  datasetLocal: false,
  raisonSaut: "dataset + poids professeur absents — distillation image planifiée (semaines 5-6)",
};

describe("bench image (GenEval + HPSv2)", () => {
  it.skip(`protocole ${GENEVAL.nom} — SAUTÉ : ${GENEVAL.raisonSaut}`, () => {
    // (squelette : génération 480 images → détection d'objets → taux de conformité)
  });

  it.skip("protocole HPSv2 — SAUTÉ : même raison (dataset de préférences humaines absent)", () => {
    // (squelette : classement par paires → score de préférence)
  });

  it("harnais image : PSNR + protocole de choix multiples validés (synthétique étiqueté)", () => {
    const reference = new Float32Array(512).map((_, i) => (Math.sin(i / 9) + 1) / 2);
    const reconstruite = reference.map((v, i) => Math.max(0, Math.min(1, v + Math.sin(i / 3) * 0.05)));
    const psnrImage = psnr(reference, reconstruite);
    // Protocole MMLU/GPQA sur un mini-jouet étiqueté (validation du harnais).
    const verdicts = [0, 1, 2, 3].map((rep) => precisionChoixMultiple([0.1, 0.5, 0.3, 0.2], rep, 0.1));
    console.log("HARNAIS IMAGE (synthétique):", JSON.stringify({ psnrImage: +psnrImage.toFixed(1), verdicts }));
    expect(psnrImage).toBeGreaterThan(15);
    expect(verdicts).toEqual(["incorrect", "correct", "incorrect", "incorrect"]);
    expect(precisionChoixMultiple([0.5, 0.48, 0.1, 0.1], 0, 0.1)).toBe("abstention");
  });
});
