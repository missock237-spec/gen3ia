/**
 * TESTS DES MATHÉMATIQUES D'ONDES (ÉTAPE C) — valeurs EXACTES, calculées à
 * la main : la cohérence de phase, le gain de résonance, le conflit et
 * l'activation contextuelle sont des opérations FORMELLES (pas des
 * métaphores). Chaque assertion vérifie une propriété mathématique nommée.
 */

import { describe, expect, it } from "vitest";

import {
  activationContextuelle,
  coherencePhase,
  conflitRepresentations,
  cosinusOndes,
  gainResonance,
  norme,
} from "./mathematique-ondes";

describe("cohérence de phase (paramètre d'ordre de Kuramoto)", () => {
  it("phases identiques → synchronisation totale r = 1", () => {
    expect(coherencePhase([0, 0, 0])).toBeCloseTo(1, 12);
    expect(coherencePhase([1.2, 1.2, 1.2, 1.2])).toBeCloseTo(1, 12);
  });

  it("phases uniformément réparties (π d'écart) → r = 0", () => {
    expect(coherencePhase([0, Math.PI])).toBeCloseTo(0, 12);
    // 4 phases aux quatre vents (0, π/2, π, 3π/2) → somme nulle :
    expect(coherencePhase([0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2])).toBeCloseTo(0, 12);
  });

  it("cas intermédiaire connu : deux phases à 2π/3 → r = 0,5", () => {
    // |e^{i0} + e^{i2π/3}| = |1 + (-1/2 + i√3/2)| = |1/2 + i√3/2| = 1 → r = 1/2.
    expect(coherencePhase([0, (2 * Math.PI) / 3])).toBeCloseTo(0.5, 12);
  });

  it("champ vide → 0 (jamais de NaN)", () => {
    expect(coherencePhase([])).toBe(0);
  });
});

describe("gain de résonance g = max(0, cos)²", () => {
  it("ondes alignées → renforcement maximal g = 1", () => {
    expect(gainResonance([1, 0], [2, 0])).toBeCloseTo(1, 12);
  });

  it("ondes orthogonales → aucun renforcement g = 0", () => {
    expect(gainResonance([1, 0], [0, 1])).toBeCloseTo(0, 12);
  });

  it("ondes opposées → aucun renforcement (la ressemblance gagne, jamais l'opposition)", () => {
    expect(gainResonance([1, 0], [-1, 0])).toBe(0);
  });

  it("cas exact connu : cos = 0,5 → g = 0,25", () => {
    // [1,0] vs [1,1] : cos = 1/√2 → g = 0,5 ; et [2,0] vs [1,√3] : cos = 0,5 → g = 0,25.
    expect(gainResonance([2, 0], [1, Math.sqrt(3)])).toBeCloseTo(0.25, 12);
  });

  it("vecteur nul → gain 0 (jamais de NaN)", () => {
    expect(gainResonance([0, 0], [1, 1])).toBe(0);
  });
});

describe("conflit de représentations max(0, -cos)", () => {
  it("représentations opposées → conflit total 1 (base de la détection de contradictions)", () => {
    expect(conflitRepresentations([1, 0], [-1, 0])).toBeCloseTo(1, 12);
  });

  it("représentations identiques ou orthogonales → conflit nul", () => {
    expect(conflitRepresentations([1, 0], [1, 0])).toBe(0);
    expect(conflitRepresentations([1, 0], [0, 1])).toBe(0);
  });

  it("conflit partiel connu : angle 120° → conflit = 0,5", () => {
    expect(conflitRepresentations([1, 0], [Math.cos((2 * Math.PI) / 3), Math.sin((2 * Math.PI) / 3)])).toBeCloseTo(0.5, 12);
  });
});

describe("activation contextuelle α = max(0, cos) · A", () => {
  it("onde pertinente activée proportionnellement à son amplitude ; onde hors contexte à 0", () => {
    const act = activationContextuelle(
      [
        { representation: [1, 0], amplitude: 1.5 }, // alignée au contexte
        { representation: [0, 1], amplitude: 1.5 }, // orthogonale
        { representation: [-1, 0], amplitude: 1.5 }, // opposée (porte = 0)
      ],
      [1, 0],
    );
    expect(act[0]).toBeCloseTo(1.5, 6); // α = 1 × 1,5
    expect(act[1]).toBeCloseTo(0, 6);
    expect(act[2]).toBeCloseTo(0, 6);
  });

  it("doublement de l'amplitude double l'activation (l'amplitude n'est pas décorative)", () => {
    const faible = activationContextuelle([{ representation: [1, 0], amplitude: 0.5 }], [1, 0]);
    const forte = activationContextuelle([{ representation: [1, 0], amplitude: 1.0 }], [1, 0]);
    expect(forte[0]).toBeCloseTo(faible[0] * 2, 12);
  });
});

describe("outils — norme et cosinus", () => {
  it("norme euclidienne exacte", () => {
    expect(norme([3, 4])).toBe(5);
  });

  it("cosinus exact connu : cos 45° = √2/2", () => {
    expect(cosinusOndes([1, 0], [1, 1])).toBeCloseTo(Math.SQRT1_2, 12);
  });
});
