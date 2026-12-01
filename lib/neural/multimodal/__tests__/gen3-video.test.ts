import { mkdtemp, rm } from "node:fs/promises";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { creerModeleTemporel, entrainerModeleTemporel, predireFrameSuivante, resumerScene, sequencesSynthetiques, embeddingMouvement } from "../generators/video/temporal";
import { planifierDocumentaire, rendreScene, genererVideoNative, generateurVideo } from "../generators/video/gen3-video";
import { creerVae } from "../generators/image/diffusion-dit";
import { estPngValide, ecrirePng } from "../generators/image/png-writer";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "gen3-video-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/**
 * PLAN §3.4 — GEN3-VIDEO : modèle temporel réel (niveaux 1-3) +
 * production HIÉRARCHIQUE (niveau 4). Critères §10.1 : continuité
 * temporelle mesurée, plan conforme (10 min → 20×30 s → scènes 4-8 s),
 * frames PNG réelles, cohérence des prédictions.
 */
describe("GEN3-VIDEO — modèle temporel (niveaux 1-3)", () => {
  it("embedding de mouvement : différencie les transitions fortes et faibles", () => {
    const modele = creerModeleTemporel(24, 801);
    const a = Array.from({ length: 24 }, (_, i) => Math.sin(i));
    const b = a.map((v) => v + 0.5); // petit mouvement
    const c = a.map((v) => -v); // grand mouvement
    const faible = embeddingMouvement(modele, b, a);
    const fort = embeddingMouvement(modele, c, a);
    const normeFaible = Math.hypot(...faible);
    const normeFort = Math.hypot(...fort);
    expect(normeFort).toBeGreaterThan(normeFaible);
  });

  it("résumé de scène : chronologie pondérée + continuité mesurée", () => {
    const modele = creerModeleTemporel(24, 802);
    const sequence = sequencesSynthetiques(24, 1, 6).sequences[0];
    const { resume, continuite, mouvementMoyen } = resumerScene(modele, sequence);
    expect(resume).toHaveLength(24);
    expect(continuite).toBeGreaterThan(0.5); // dérive lente → continuité élevée
    expect(mouvementMoyen).toBeGreaterThan(0);
  });

  it("ENTRAÎNEMENT RÉEL : l'erreur de prédiction baisse (critère §10.1)", () => {
    const modele = creerModeleTemporel(24, 803);
    const { sequences, conditions } = sequencesSynthetiques(24, 6, 6, 901);
    const res = entrainerModeleTemporel(modele, sequences, conditions, { epochs: 120, lr: 0.03 });
    expect(res.perteFinale).toBeLessThan(res.perteInitiale);
    // Continuité des prédictions vs vérité (autoregressif) :
    expect(res.continuite).toBeGreaterThan(0.3);
  });

  it("frame conditioning : la prédiction reste proche de la frame suivante", () => {
    const modele = creerModeleTemporel(24, 804);
    const { sequences, conditions } = sequencesSynthetiques(24, 6, 6, 902);
    entrainerModeleTemporel(modele, sequences, conditions, { epochs: 120, lr: 0.03 });
    const prediction = predireFrameSuivante(modele, sequences[0][0], null, conditions[0]);
    const reel = sequences[0][1];
    const dot = prediction.reduce((s, v, i) => s + v * reel[i], 0);
    const normes = Math.sqrt(prediction.reduce((s, v) => s + v * v, 0)) * Math.sqrt(reel.reduce((s, v) => s + v * v, 0));
    expect(dot / Math.max(1e-9, normes)).toBeGreaterThan(0.2); // cosinus > 0.2
  });
});

describe("GEN3-VIDEO — production hiérarchique (niveau 4)", () => {
  it("plan : 10 minutes → 20 séquences de 30 s → scènes de 4-8 s", () => {
    const conditions = Array.from({ length: 24 }, (_, i) => Array.from({ length: 24 }, (_, j) => Math.sin(i + j)));
    const plan = planifierDocumentaire("Documentaire pilote", 600, conditions, ["astronaute sur Mars", "océan en tempête"]);
    expect(plan.sequences).toHaveLength(20);
    for (const sequence of plan.sequences) {
      expect(sequence.dureeSecondes).toBeCloseTo(30, 0);
      for (const scene of sequence.scenes) {
        expect(scene.dureeSecondes).toBeGreaterThanOrEqual(3.9);
        expect(scene.dureeSecondes).toBeLessThanOrEqual(8.1);
      }
    }
  });

  it("rendu de scène : frames PNG réelles écrites sur disque", async () => {
    const modele = creerModeleTemporel(24, 805);
    const vae = creerVae(192, 24, 900);
    const condition = Array.from({ length: 24 }, (_, i) => Math.sin(i * 0.5));
    const { frames } = await rendreScene(modele, vae, condition, 4, join(dir, "scene-test"));
    expect(frames).toHaveLength(4);
    for (const frame of frames) {
      expect(existsSync(frame)).toBe(true);
      expect(estPngValide(await readFileSync(frame))).toBe(true);
    }
    void ecrirePng;
  });

  it("génération complète : métriques mesurées + wrapper runtime conforme", async () => {
    const modele = creerModeleTemporel(24, 806);
    const vae = creerVae(192, 24, 900);
    const conditions = Array.from({ length: 4 }, (_, i) => Array.from({ length: 24 }, (_, j) => Math.cos(i * 0.4 + j * 0.2)));
    const resultat = await genererVideoNative({
      modele, vae, titre: "pilote-multimodal", dureeSecondes: 30,
      prompts: ["astronaute sur Mars", "désert la nuit"], conditions, framesParScene: 3,
    });
    expect(resultat.provenance).toBe("gen3-native");
    expect(resultat.modality).toBe("video");
    expect(resultat.qualityMetrics.nombreSequences).toBe(1);
    expect(resultat.qualityMetrics.continuiteTemporelle).toBeGreaterThan(0);
    const repertoire = resultat.payload!.repertoire as string;
    expect(readdirSync(repertoire, { recursive: true }).length).toBeGreaterThan(0);
    // Wrapper au contrat GenerationRequest :
    const genere = generateurVideo(modele, vae);
    expect(genere.modality).toBe("video");
    expect(genere.pret).toBe(true);
    const viaContrat = await genere.generer({ modality: "video", prompt: "océan en tempête", quality: "standard", compute: "cpu", options: { dureeSecondes: 30, framesParScene: 2 } });
    expect(viaContrat.qualityMetrics.nombreScenes).toBeGreaterThan(0);
  }, 60_000);
});
