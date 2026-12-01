import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CorpusMultimodal, LICENCES_AUTORISEES } from "../../training/multimodal-datasets";
import { GestionnaireCheckpoints, emaPoids, splitEntrainementValidation } from "../../training/checkpoint-manager";
import { entrainerAlignementMultimodal, consoliderModele, pipelineApprentissageMultimodal } from "../../training/alignment-training";
import { coherenceSemantique, coherenceTemporelle, synchronisationAudiovisuelle, coherenceIdentite, corrigerCible } from "../synchronization/coherence";
import { suiteBenchmarksMultimodaux, comparerBaseline } from "../evaluation/benchmarks";
import { creerEspaceLatent } from "../latent/shared-latent-space";
import { creerVae } from "../generators/image/diffusion-dit";
import { imageSynthetique, featurizerImage, VOCABULAIRE_SCENES } from "../perception/featurizers";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "gen3-train-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

function corpusGouverne(): CorpusMultimodal {
  const corpus = new CorpusMultimodal("corpus-test");
  for (const scene of VOCABULAIRE_SCENES) {
    const img = imageSynthetique(scene);
    corpus.ingerer({ id: `t-${scene.id}`, modalite: "texte", description: scene.mots[0], provenance: "synthetique-gen3ia", licence: "synthetique", qualite: 0.9, metadonnees: { concept: scene.id }, donnees: scene.mots[0] });
    corpus.ingerer({ id: `i-${scene.id}`, modalite: "image", description: scene.mots[0], provenance: "synthetique-gen3ia", licence: "synthetique", qualite: 0.9, metadonnees: { concept: scene.id }, donnees: img.pixels.slice(0, 96) });
    corpus.ingerer({ id: `a-${scene.id}`, modalite: "audio", description: scene.mots[0], provenance: "synthetique-gen3ia", licence: "synthetique", qualite: 0.85, metadonnees: { concept: scene.id }, donnees: [scene.teinte / 360, scene.mouvement] });
  }
  return corpus;
}

/* ---------------- §6.2 — gouvernance des corpus ---------------- */
describe("PLAN §6.2 — corpus multimodaux gouvernés", () => {
  it("ingestion : licence refusée, qualité basse, doublons, malveillant", () => {
    const corpus = new CorpusMultimodal();
    expect(LICENCES_AUTORISEES.has("cc-by")).toBe(true);
    expect(corpus.ingerer({ id: "ok", modalite: "texte", description: "texte propre", provenance: "test", licence: "cc0", qualite: 0.8, metadonnees: {}, donnees: "x" })).toBe(true);
    expect(corpus.ingerer({ id: "lic", modalite: "texte", description: "x", provenance: "test", licence: "gpl-incompatible", qualite: 0.9, metadonnees: {}, donnees: "y" })).toBe(false);
    expect(corpus.ingerer({ id: "q", modalite: "texte", description: "x", provenance: "test", licence: "cc0", qualite: 0.1, metadonnees: {}, donnees: "z" })).toBe(false);
    expect(corpus.ingerer({ id: "dup", modalite: "texte", description: "texte propre", provenance: "test", licence: "cc0", qualite: 0.8, metadonnees: {}, donnees: "x" })).toBe(false);
    expect(corpus.ingerer({ id: "mal", modalite: "texte", description: "<script>alert(1)</script>", provenance: "test", licence: "cc0", qualite: 0.9, metadonnees: {}, donnees: "m" })).toBe(false);
    expect(corpus.rejets).toHaveLength(4);
    expect(corpus.valides).toHaveLength(1);
  });

  it("paires multimodales : texte ↔ cible par concept partagé", () => {
    const corpus = corpusGouverne();
    const paires = corpus.pairesMultimodales();
    expect(paires).toHaveLength(12); // 6 images + 6 audio appariés à leur texte
    expect(paires[0].texte.metadonnees.concept).toBe(paires[0].cible.metadonnees.concept);
  });

  it("empreintes SHA-256 : chaque échantillon validé est traçable", () => {
    const corpus = corpusGouverne();
    for (const e of corpus.valides) expect(e.empreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(corpus.statistiques().texte).toBe(6);
  });
});

/* ---------------- §6.3 — checkpoints + rollback + EMA ---------------- */
describe("PLAN §6.3 — checkpoints incrémentaux, validation, rollback automatique", () => {
  it("sauvegarde incrémentale + meilleurSousSeuil + restauration", async () => {
    const gestionnaire = new GestionnaireCheckpoints("modele-test", dir);
    await gestionnaire.sauvegarder({ format: "gen3-weights-1", tenseurs: { w: { shape: [1, 1], data: [1] } } }, 0.5, "v0");
    await gestionnaire.sauvegarder({ format: "gen3-weights-1", tenseurs: { w: { shape: [1, 1], data: [2] } } }, 0.3, "v1");
    await gestionnaire.sauvegarder({ format: "gen3-weights-1", tenseurs: { w: { shape: [1, 1], data: [3] } } }, 0.7, "v2 (régression)");
    expect(await gestionnaire.lister()).toHaveLength(3);
    const meilleur = await gestionnaire.meilleurSousSeuil(0.35);
    expect(meilleur?.version).toBe(1);
    const restaure = await gestionnaire.charger(1);
    expect(restaure.poids.tenseurs.w.data).toEqual([2]);
  });

  it("promotion/refus : métrique améliorée → promu ; régression → ROLLBACK", async () => {
    const gestionnaire = new GestionnaireCheckpoints("modele-promo", dir);
    const poids1 = { format: "gen3-weights-1" as const, tenseurs: { w: { shape: [1, 1], data: [1] } } };
    const poids2 = { format: "gen3-weights-1" as const, tenseurs: { w: { shape: [1, 1], data: [2] } } };
    const r1 = await gestionnaire.evaluerEtPromouvoir(poids1, 0.4, true, "premier");
    expect(r1.promu).toBe(true);
    const r2 = await gestionnaire.evaluerEtPromouvoir(poids2, 0.2, true, "amélioration");
    expect(r2.promu).toBe(true);
    const r3 = await gestionnaire.evaluerEtPromouvoir({ format: "gen3-weights-1", tenseurs: { w: { shape: [1, 1], data: [9] } } }, 0.8, true, "régression");
    expect(r3.promu).toBe(false);
    expect(r3.rollback).toBe(true);
    expect(r3.checkpoint?.metriqueValidation).toBe(0.2); // retour au meilleur
  });

  it("EMA des poids : lissage stabilisant pour la consolidation", () => {
    const courant = { format: "gen3-weights-1" as const, tenseurs: { w: { shape: [1], data: [1] } } };
    const precedent = { format: "gen3-weights-1" as const, tenseurs: { w: { shape: [1], data: [0] } } };
    const ema = emaPoids(courant, precedent, 0.5);
    expect(ema.tenseurs.w.data).toEqual([0.5]);
  });

  it("split 80/20 : validation hors corpus d'entraînement", () => {
    const { entrainement, validation } = splitEntrainementValidation(Array.from({ length: 10 }, (_, i) => i), 42);
    expect(entrainement).toHaveLength(8);
    expect(validation).toHaveLength(2);
    expect(new Set([...entrainement, ...validation]).size).toBe(10);
  });
});

/* ---------------- §6.1 — pipeline des 5 étapes ---------------- */
describe("PLAN §6.1 — pipeline d'apprentissage multimodal (alignement + consolidation)", () => {
  it("alignement entraîné : précision > hasard, promotion au registre, poids persistants", async () => {
    const ancienCwd = process.cwd();
    process.chdir(dir);
    try {
      const corpus = corpusGouverne();
      const resultat = await pipelineApprentissageMultimodal(corpus, dir);
      expect(resultat.alignement.precisionApres).toBeGreaterThan(resultat.alignement.hasard);
      expect(resultat.alignement.promu).toBe(true);
      expect(resultat.consolidation.consolide).toBe(true);
      // Poids persistés sur disque :
      expect(existsSync(join(dir, "var/gen3ia-modeles"))).toBe(true);
      const espace = await import("../../training/alignment-training").then((m) => m.chargerEspaceLatentVersionne());
      expect(espace).not.toBeNull();
    } finally {
      process.chdir(ancienCwd);
    }
  }, 120_000);
});

/* ---------------- §7 — synchronisation + correction ciblée ---------------- */
describe("PLAN §7 — cohérence multimodale et correction ciblée", () => {
  const espace = creerEspaceLatent();
  espace.aligner("texte", "image");
  const scene = VOCABULAIRE_SCENES[1];

  it("A. sémantique : la scène appariée passe, la scène étrangère échoue", () => {
    const texte = espace.encoderSceneTexte(scene);
    const imageBonne = espace.encoderSceneImage(scene);
    const imageMauvaise = espace.encoderSceneImage(VOCABULAIRE_SCENES[3]);
    expect(coherenceSemantique(texte, imageBonne).valide).toBe(true);
    expect(coherenceSemantique(texte, imageMauvaise).valide).toBe(false);
  });

  it("B. temporelle : dérive lente validée, saut brutal → corriger frame-N", () => {
    const stables = Array.from({ length: 5 }, (_, t) => Array.from({ length: 24 }, (_, i) => Math.sin(i * 0.1 + t * 0.05)));
    expect(coherenceTemporelle(stables).valide).toBe(true);
    const avecSaut = [...stables.slice(0, 3), stables[0].map((v) => -v * 3), stables[4]];
    const verdict = coherenceTemporelle(avecSaut);
    expect(verdict.valide).toBe(false);
    expect(verdict.elementConcerne).toContain("frame-");
    expect(verdict.action).toBe("corriger");
  });

  it("C. audiovisuel : segments dans la tolérance validés, dérive → corriger", () => {
    const bon = synchronisationAudiovisuelle({ segments: [{ texte: "a", debutS: 0, finS: 2, audioMs: 2050 }] });
    expect(bon.valide).toBe(true);
    const mauvais = synchronisationAudiovisuelle({ segments: [{ texte: "phrase désynchronisée", debutS: 0, finS: 2, audioMs: 4200 }] });
    expect(mauvais.valide).toBe(false);
    expect(mauvais.elementConcerne).toContain("désynchronisée");
  });

  it("D. identité : entités stables validées, entité divergente nommée", () => {
    const vecteur = Array.from({ length: 16 }, (_, i) => Math.sin(i));
    const stables = [{ heros: vecteur }, { heros: vecteur.map((v) => v + 0.01) }];
    expect(coherenceIdentite(stables).valide).toBe(true);
    const divergent = [{ heros: vecteur, lieu: vecteur }, { heros: vecteur.map((v) => -v), lieu: vecteur }];
    const verdict = coherenceIdentite(divergent);
    expect(verdict.valide).toBe(false);
    expect(verdict.elementConcerne).toBe("heros");
  });

  it("boucle de correction ciblée : régénère l'élément signalé jusqu'à validation", async () => {
    let corrections = 0;
    const verdicts = [
      coherenceSemantique([1, 0, 0], [0.92, 0.1, 0]),
      { nom: "temporal-consistency", score: 0.2, seuil: 0.4, valide: false, elementConcerne: "frame-3", action: "corriger" as const },
    ];
    const resultat = await corrigerCible({
      verdicts,
      corriger: async (element) => {
        corrections += 1;
        expect(element).toBe("frame-3"); // SEULEMENT l'élément concerné
        return { nom: "temporal-consistency", score: 0.9, seuil: 0.4, valide: true, elementConcerne: null, action: "valider" as const };
      },
      essaisMax: 3,
    });
    expect(resultat.valide).toBe(true);
    expect(corrections).toBe(1);
  });
});

/* ---------------- §10 — benchmarks multimodaux ---------------- */
describe("PLAN §10 — benchmarks multimodaux mesurés (§10.2)", () => {
  it("suite complète : chaque benchmark exécute un test RÉEL avec seuil", async () => {
    const ancienCwd = process.cwd();
    process.chdir(dir);
    try {
      const espace = creerEspaceLatent();
      espace.aligner("texte", "image");
      const vae = creerVae(192, 24, 900);
      const { resultats, reussiteGlobale } = await suiteBenchmarksMultimodaux(espace, vae);
      expect(resultats.map((r) => r.nom)).toEqual(["texte-vers-image", "image-vers-texte", "texte-vers-audio", "audio-vers-texte", "texte-vers-video"]);
      for (const r of resultats) {
        expect(Number.isFinite(r.score)).toBe(true);
        expect(r.detail.length).toBeGreaterThan(0);
      }
      expect(reussiteGlobale).toBeGreaterThan(0.4); // majorité des transformations validées
      const imageVersTexte = resultats.find((r) => r.nom === "image-vers-texte")!;
      expect(imageVersTexte.reussi).toBe(true);
    } finally {
      process.chdir(ancienCwd);
    }
  }, 120_000);

  it("baseline + régressions : un recul au-delà de la tolérance est signalé", () => {
    const actuels = [{ nom: "bench-x", score: 0.8, seuil: 0.7, reussi: true, detail: "" }];
    const baseline = { date: "avant", scores: { "bench-x": 0.9 } };
    const { regressions } = comparerBaseline(actuels, baseline, 0.05);
    expect(regressions).toHaveLength(1);
    const sansRegressions = comparerBaseline([{ nom: "bench-x", score: 0.88, seuil: 0.7, reussi: true, detail: "" }], baseline, 0.05);
    expect(sansRegressions.regressions).toHaveLength(0);
  });
});
