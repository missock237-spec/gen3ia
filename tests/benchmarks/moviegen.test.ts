/**
 * BENCH MOVIEGENBENCH (vidéo) — protocole géant, exécution honnête.
 *
 * Cible du plan : égaler Veo 3.1 à échelle réduite (480p–720p, 4–8 s).
 * ÉTAT RÉEL : le professeur Veo 3.1 n'est PAS accessible hors ligne dans cet
 * environnement, aucune distillation vidéo n'a encore eu lieu, et le dataset
 * MovieGenBench n'est pas présent localement. Le test est SAUTÉ avec la
 * raison précise — aucun score n'est fabriqué. Le harnais (métriques,
 * protocole) est validé sur données synthétiques étiquetées comme telles.
 */
import { describe, expect, it } from "vitest";

import { psnr, ProtocoleBenchmark } from "./harnais";

const PROTOCOLE: ProtocoleBenchmark = {
  nom: "MovieGenBench",
  dataset: "movie-gen-bench (meta, non distribué publiquement)",
  professeur: "Veo 3.1 / Kling 3.0 (non accessible hors ligne ici)",
  datasetLocal: false,
  raisonSaut: "dataset absent + professeur non distillé — la distillation vidéo est planifiée (semaines 9-12 du plan)",
};

describe("bench vidéo (MovieGenBench)", () => {
  it.skip(`protocole ${PROTOCOLE.nom} — SAUTÉ : ${PROTOCOLE.raisonSaut}`, () => {
    // (squelette du protocole réel, à activer quand dataset + professeur existent)
  });

  it("harnais vidéo : PSNR validé sur données synthétiques étiquetées", () => {
    const reference = new Float32Array(256).map((_, i) => (i % 17) / 17);
    const identique = Float32Array.from(reference);
    const bruitee = reference.map((v, i) => v + ((i % 7) - 3) * 0.02);
    const psnrIdentique = psnr(reference, identique);
    const psnrBruit = psnr(reference, bruitee);
    console.log("HARNAIS VIDEO (synthétique):", JSON.stringify({ psnrIdentique: psnrIdentique === Infinity ? "Infinity" : +psnrIdentique.toFixed(1), psnrBruit: +psnrBruit.toFixed(1) }));
    expect(psnrIdentique).toBeGreaterThan(60); // identique → PSNR très élevé
    expect(psnrBruit).toBeGreaterThan(20);
    expect(psnrBruit).toBeLessThan(psnrIdentique);
  });
});
