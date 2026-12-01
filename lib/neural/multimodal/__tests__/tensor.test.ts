import { describe, expect, it } from "vitest";

import { Adam, collecterParametres, depuis, initHe, Tensor, verifierGradient, zeros } from "../runtime/tensor";

/**
 * GEN3 — correctitude du moteur de tenseurs : chaque gradient est vérifié
 * par différences finies. Les modèles du plan (transformer, diffusion,
 * codecs) s'appuient sur ce socle : sans gradients justes, aucune métrique
 * d'entraînement n'est honnête (exigence §10 du plan).
 */
describe("moteur de tenseurs — gradients vérifiés par différences finies", () => {
  it("matmul : gradient d·(a·b)/da et /db exacts", () => {
    const a = initHe(3, 4, 1);
    const b = initHe(4, 2, 2);
    const perte = () => a.matmul(b).somme();
    for (const index of [0, 5, 11]) {
      const { analytique, numerique } = verifierGradient(perte, a, index);
      expect(analytique).toBeCloseTo(numerique, 5);
    }
    for (const index of [0, 7]) {
      const { analytique, numerique } = verifierGradient(perte, b, index);
      expect(analytique).toBeCloseTo(numerique, 5);
    }
  });

  it("silu + hadamard (porte SwiGLU) : gradients exacts", () => {
    const x = initHe(2, 3, 3);
    const s = initHe(2, 3, 4);
    const perte = () => x.hadamard(s.silu()).somme();
    for (const index of [0, 4, 2]) {
      const { analytique, numerique } = verifierGradient(perte, x, index);
      expect(analytique).toBeCloseTo(numerique, 5);
    }
    for (const index of [1, 5]) {
      const { analytique, numerique } = verifierGradient(perte, s, index);
      expect(analytique).toBeCloseTo(numerique, 5);
    }
  });

  it("rmsnorm : gradient exact", () => {
    const x = depuis([[1, 2, 3], [-1, 0.5, 2]]);
    const perte = () => x.rmsnorm().somme();
    for (const index of [0, 3, 5]) {
      const { analytique, numerique } = verifierGradient(perte, x, index);
      expect(analytique).toBeCloseTo(numerique, 5);
    }
  });

  it("softmax : gradient exact (ligne de 4)", () => {
    const x = depuis([[0.2, -1, 3, 0.5]]);
    const perte = () => x.softmax().somme();
    // d(somme softmax)/dx = 0 (somme des softmax = 1) — la somme analytique
    // doit être ~0 ; pour valider le gradient complet on pondère :
    const pertePonderee = () => x.softmax().hadamard(depuis([[1, 2, 3, 4]])).somme();
    const { analytique, numerique } = verifierGradient(pertePonderee, x, 2);
    expect(analytique).toBeCloseTo(numerique, 5);
    const { analytique: a2, numerique: n2 } = verifierGradient(perte, x, 1);
    expect(a2).toBeCloseTo(n2, 5);
    expect(a2).toBeCloseTo(0, 5); // somme constante
  });

  it("rope : gradient exact (rotations par paires)", () => {
    const x = initHe(4, 6, 7);
    const perte = () => x.rope().hadamard(depuis([[1, -1, 2, -2, 3, -3], [1, 1, 1, 1, 1, 1], [2, 2, 2, 2, 2, 2], [0, 1, 0, 1, 0, 1]])).somme();
    for (const index of [0, 1, 7, 12]) {
      const { analytique, numerique } = verifierGradient(perte, x, index);
      expect(analytique).toBeCloseTo(numerique, 5);
    }
  });

  it("entropie croisée : gradient exact (p − indicateur)", () => {
    const logits = initHe(3, 5, 9);
    const perte = () => logits.entropieCroisee([1, 3, 0]);
    for (const index of [0, 6, 11]) {
      const { analytique, numerique } = verifierGradient(perte, logits, index);
      expect(analytique).toBeCloseTo(numerique, 5);
    }
  });

  it("mse + normaliserLignes : gradients exacts", () => {
    const x = initHe(2, 3, 11);
    const cible = depuis([[0.5, -0.5, 1], [0, 0.2, -0.3]]);
    const perte = () => x.normaliserLignes().mse(cible);
    for (const index of [0, 4]) {
      const { analytique, numerique } = verifierGradient(perte, x, index);
      expect(analytique).toBeCloseTo(numerique, 5);
    }
  });

  it("Adam : descente de perte RÉELLE sur une régression linéaire", () => {
    // y = 2·x1 − x2 + 1 — le modèle doit converger par gradient seul.
    const alea = (graine: number) => { let a = graine >>> 0; return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296); };
    const r = alea(42);
    const N = 64;
    const X = new Float64Array(N * 2);
    const Y = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      X[i * 2] = r() * 2 - 1;
      X[i * 2 + 1] = r() * 2 - 1;
      Y[i] = 2 * X[i * 2] - X[i * 2 + 1] + 1;
    }
    const entrees = Tensor.feuille(X, [N, 2]);
    const cibles = Tensor.feuille(Y, [N, 1]);
    const w = initHe(2, 1, 5);
    const b = zeros(1, 1);
    const opt = new Adam([w, b], 0.05);
    const perte = () => entrees.matmul(w).plusBiais(b).mse(cibles);
    perte().reculer();
    const lossInitiale = perte().data[0];
    for (let step = 0; step < 200; step++) {
      opt.zeroGrads();
      perte().reculer();
      opt.pas();
    }
    const lossFinale = perte().data[0];
    expect(lossFinale).toBeLessThan(lossInitiale * 0.05); // baisse > 95 %
    expect(lossFinale).toBeLessThan(1e-2);
    // Les poids appris approchent la vérité :
    expect(w.data[0]).toBeGreaterThan(1.6);
    expect(w.data[0]).toBeLessThan(2.4);
    expect(w.data[1]).toBeGreaterThan(-1.4);
    expect(w.data[1]).toBeLessThan(-0.6);
  });

  it("collecterParametres : ne prend que les feuilles exigeGrad", () => {
    const w = initHe(2, 2, 21);
    const entree = Tensor.feuille(new Float64Array(4), [2, 2]);
    const sortie = entree.add(w.matmul(depuis([[1, 0], [0, 1]])));
    const params = collecterParametres(sortie);
    expect(params).toHaveLength(1);
    expect(params[0].id).toBe(w.id);
  });
});
