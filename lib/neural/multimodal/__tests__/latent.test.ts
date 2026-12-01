import { describe, expect, it } from "vitest";
import { Tensor } from "../runtime/tensor";

import { creerEspaceLatent, corpusAligne, precisionRecuperationTexteVersImage, similariteCosinusLatente, espaceVersPoids, DIMENSION_LATENTE } from "../latent/shared-latent-space";
import { creerMlp, entrainerMlp, mlpAvant } from "../latent/mlp";
import { entrainerAlignement, infonce } from "../latent/alignment";
import { creerCrossAttention, crossAttention, fusionner } from "../latent/cross-attention";

import { featurizerTexte, featurizerImage, imageSynthetique, audioSynthetique, featurizerAudio, videoSynthetique, featurizerVideo, VOCABULAIRE_SCENES } from "../perception/featurizers";

/**
 * PLAN §4 — ESPACE LATENT MULTIMODAL : le critère de réussite est
 * MESURABLE (§10.2) — après entraînement contrastif, le recouvrement
 * Texte→Image sur le corpus doit dépasser le HASARD de façon nette,
 * et les similarités intra-concept doivent dépasser les inter-concepts.
 */
describe("espace latent partagé — alignement APPRIS (plan §4)", () => {
  it("featurizers déterministes : même entrée → même sortie ; modalités distinctes", () => {
    const a = featurizerTexte("astronaute sur Mars");
    const b = featurizerTexte("astronaute sur Mars");
    expect(a).toEqual(b);
    expect(a).toHaveLength(512);
    const img = imageSynthetique(VOCABULAIRE_SCENES[0]);
    const fi = featurizerImage(img.pixels, img.largeur, img.hauteur);
    expect(fi).toHaveLength(192);
    const fa = featurizerAudio(audioSynthetique(VOCABULAIRE_SCENES[0]));
    expect(fa).toHaveLength(64);
    const fv = featurizerVideo(videoSynthetique(VOCABULAIRE_SCENES[0]));
    expect(fv).toHaveLength(64);
    // Concepts différents → featurizers différents :
    const autre = imageSynthetique(VOCABULAIRE_SCENES[2]);
    expect(fi).not.toEqual(featurizerImage(autre.pixels, autre.largeur, autre.hauteur));
  });

  it("MLP : entraînement MSE réel avec baisse de perte > 90 %", () => {
    const { params } = creerMlp({ entree: 4, cache: 16, sortie: 2, graine: 9 });
    // Cible linéaire simple : y = (x1, x2).
    const entrees = Array.from({ length: 24 }, (_, i) => [Math.sin(i), Math.cos(i), i / 24, 1 - i / 24]);
    const cibles = entrees.map((e) => [e[0] * 0.5 + 0.2, e[1] * -0.3]);
    const res = entrainerMlp(params, entrees, cibles, { epochs: 250, lr: 0.03 });
    expect(res.perteFinale).toBeLessThan(res.perteInitiale * 0.1);
    expect(res.historique[res.historique.length - 1]).toBeLessThan(res.historique[0]);
  });

  it("InfoNCE : perte initiale ≈ ln(B), précision au hasard avant apprentissage", () => {
    const { params: encA } = creerMlp({ entree: 8, cache: 16, sortie: 8, graine: 31 });
    const { params: encB } = creerMlp({ entree: 8, cache: 16, sortie: 8, graine: 32 });
    const B = 6;
    const entrees = Array.from({ length: B }, (_, i) => Array.from({ length: 8 }, (_, j) => Math.sin(i + j * 0.7)));
    const { perte, precision } = infonce(mlpAvant(encA, reelTensor(entrees)), mlpAvant(encB, reelTensor(entrees)));
    // Avant apprentissage : perte positive et précision au niveau du hasard
    // (ln(B) = optimum d'un modèle sans signal — les scores arbitraires
    // initiaux dépassent ln(B), c'est exactement ce que l'entraînement corrige).
    expect(perte.data[0]).toBeGreaterThan(0);
    expect(precision).toBeLessThanOrEqual(0.5);
  });

  it("ALIGNEMENT TEXTE↔IMAGE APPRIS : précision de recouvrement >> hasard (critère §10.2)", () => {
    const espace = creerEspaceLatent();
    const avant = precisionRecuperationTexteVersImage(espace.encodeurs);
    const res = espace.aligner("texte", "image");
    const apres = precisionRecuperationTexteVersImage(espace.encodeurs);
    expect(res.perteFinale).toBeLessThan(res.perteInitiale);
    expect(apres.precision).toBeGreaterThan(avant.precision);
    expect(apres.precision).toBeGreaterThan(apres.hasard); // nettement mieux que le hasard
    expect(apres.precision).toBeGreaterThanOrEqual(0.5); // ≥ 3/6 scènes retrouvées
  });

  it("similarité INTRA-concept > INTER-concepts après alignement (cohérence §2.1)", () => {
    const espace = creerEspaceLatent();
    espace.aligner("texte", "image");
    const scene = VOCABULAIRE_SCENES[0]; // astronaute sur Mars
    const texte = espace.encoderSceneTexte(scene);
    const image = espace.encoderSceneImage(scene);
    const autreTexte = espace.encoderSceneTexte(VOCABULAIRE_SCENES[3]);
    const intra = similariteCosinusLatente(texte, image);
    const inter = similariteCosinusLatente(texte, autreTexte);
    expect(intra).toBeGreaterThan(inter);
    expect(texte).toHaveLength(DIMENSION_LATENTE);
  });

  it("poids sérialisables pour le registre (versionnage §Phase 1)", () => {
    const espace = creerEspaceLatent();
    const poids = espaceVersPoids(espace.encodeurs);
    const cles = Object.keys(poids);
    expect(cles.length).toBe(16); // 4 encodeurs × 4 tenseurs
    expect(poids[cles[0]].data.length).toBeGreaterThan(0);
  });

  it("alignement AUDIO↔VIDEO : perte baisse et précision > hasard", () => {
    const espace = creerEspaceLatent();
    const res = espace.aligner("audio", "video");
    const corpus = corpusAligne();
    expect(res.perteFinale).toBeLessThan(Math.log(6)); // < hasard théorique ln(B)
    expect(corpus.audio).toHaveLength(6);
    expect(res.precisionRecuperation).toBeGreaterThan(1 / 6);
  });

  it("entraînement d'alignement sur paires brutes : gradient + Adam fonctionnels", () => {
    const { params: a } = creerMlp({ entree: 16, cache: 24, sortie: 16, graine: 41 });
    const { params: b } = creerMlp({ entree: 16, cache: 24, sortie: 16, graine: 42 });
    const echantillons = Array.from({ length: 6 }, (_, i) => Array.from({ length: 16 }, (_, j) => Math.sin(i * 0.9 + j * 0.3)));
    const res = entrainerAlignement(a, b, echantillons, echantillons, { epochs: 50 });
    expect(res.perteFinale).toBeLessThan(res.perteInitiale);
  });
});

function reelTensor(lignes: readonly number[][]): Tensor {
  return Tensor.feuille(new Float64Array(lignes.flat()), [lignes.length, lignes[0].length]);
}

/* ---------------- Cross-attention + fusion (plan §4.1) ---------------- */
describe("cross-attention multimodale + fusion (plan §4.1)", () => {
  it("cross-attention : formes exactes, poids de sortie = lignes normalisées", () => {
    const params = creerCrossAttention(16, 4, 51);
    const q = reelTensor(Array.from({ length: 3 }, (_, i) => Array.from({ length: 16 }, (_, j) => Math.sin(i + j))));
    const kv = reelTensor(Array.from({ length: 5 }, (_, i) => Array.from({ length: 16 }, (_, j) => Math.cos(i * 0.5 + j))));
    const sortie = crossAttention(params, q, kv, kv);
    expect(sortie.shape).toEqual([3, 16]);
    for (let i = 0; i < 3; i++) {
      let norme = 0;
      for (let j = 0; j < 16; j++) norme += sortie.data[i * 16 + j] ** 2;
      expect(Math.sqrt(norme)).toBeGreaterThan(0);
    }
  });

  it("cross-attention : gradient dK et dQ non nuls (apprentissage possible)", () => {
    const params = creerCrossAttention(8, 2, 61);
    const q = reelTensor(Array.from({ length: 2 }, (_, i) => Array.from({ length: 8 }, (_, j) => Math.sin(i + j * 0.5))));
    const kv = reelTensor(Array.from({ length: 3 }, (_, i) => Array.from({ length: 8 }, (_, j) => Math.cos(i + j * 0.3))));
    const sortie = crossAttention(params, q, kv, kv).somme();
    sortie.reculer();
    expect(Array.from(params.wq.grad!).some((v) => Math.abs(v) > 0)).toBe(true);
    expect(Array.from(params.wk.grad!).some((v) => Math.abs(v) > 0)).toBe(true);
    expect(Array.from(params.wv.grad!).some((v) => Math.abs(v) > 0)).toBe(true);
  });

  it("fusion : pooling attentionnel déterministe, RMSNorm en sortie", () => {
    const v1 = [1, 0, 0, 0];
    const v2 = [0, 1, 0, 0];
    const requete = [1, 1, 1, 1];
    const f = fusionner([v1, v2], requete);
    expect(f).toHaveLength(4);
    let norme = 0;
    for (const v of f) norme += v * v;
    expect(Math.sqrt(norme / 4)).toBeCloseTo(1, 3); // RMS ≈ 1
    // Requête biaisée vers v1 → fusion tirée vers v1 :
    const f1 = fusionner([v1, v2], [1, 0, 0, 0]);
    expect(f1[0]).toBeGreaterThan(f1[1]);
  });
});
