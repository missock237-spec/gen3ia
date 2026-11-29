/**
 * BENCH AUDIO (SongEval) — protocole géant, exécution honnête.
 *
 * Cible du plan : 8/10 en qualité vocale sur SongEval, structure de chanson
 * cohérente (couplet/refrain/pont/tempo/tonalité fournis par le SNN).
 * ÉTAT RÉEL : Suno v6 / ElevenLabs Music v2.5 inaccessibles hors ligne ici ;
 * SongEval absent localement. Test sauté avec raison ; la métrique spectrale
 * du harnais est validée sur données synthétiques étiquetées.
 */
import { describe, expect, it } from "vitest";

import { ProtocoleBenchmark } from "./harnais";
import { psnr } from "./harnais";

const SONGEVAL: ProtocoleBenchmark = {
  nom: "SongEval",
  dataset: "songeval (non présent localement)",
  professeur: "Suno v6 / ElevenLabs Music v2.5 (non accessibles hors ligne ici)",
  datasetLocal: false,
  raisonSaut: "dataset + professeurs absents — distillation audio planifiée (semaines 7-8)",
};

/** Similarité spectrale (proxy de fidélité audio du harnais — RÉELLE
 *  mathématiquement, à brancher sur SongEval quand il sera disponible). */
export function similariteSpectrale(reference: Float32Array, test: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < reference.length; i++) {
    dot += reference[i] * test[i];
    na += reference[i] * reference[i];
    nb += test[i] * test[i];
  }
  return dot / (Math.sqrt(na * nb) || 1);
}

describe("bench audio (SongEval)", () => {
  it.skip(`protocole ${SONGEVAL.nom} — SAUTÉ : ${SONGEVAL.raisonSaut}`, () => {
    // (squelette : 100 extraits → évaluation vocale → structure validée par le plan SNN)
  });

  it("harnais audio : similarité spectrale validée sur données synthétiques étiquetées", () => {
    const reference = new Float32Array(1024).map((_, i) => Math.sin((2 * Math.PI * 8 * i) / 1024));
    const memeSignal = Float32Array.from(reference);
    const autreTonalite = new Float32Array(1024).map((_, i) => Math.sin((2 * Math.PI * 31 * i) / 1024));
    const sMeme = similariteSpectrale(reference, memeSignal);
    const sAutre = similariteSpectrale(reference, autreTonalite);
    console.log("HARNAIS AUDIO (synthétique):", JSON.stringify({ sMeme: +sMeme.toFixed(3), sAutre: +sAutre.toFixed(3), psnrMeme: psnr(reference, memeSignal) === Infinity ? "Infinity" : +psnr(reference, memeSignal).toFixed(0) }));
    expect(sMeme).toBeGreaterThan(0.99);
    expect(sAutre).toBeLessThan(0.1); // orthogonales dans ce cas
  });
});
