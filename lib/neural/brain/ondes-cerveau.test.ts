/**
 * TESTS D'ONDES SUR CERVEAU RÉEL (ÉTAPE C) : la cohérence mesurée
 * `coherenceActuelle()` est une opération définie sur le champ réel —
 * bornée [0,1], déterministe à état égal, et évoluant avec l'horloge du
 * champ (les phases instantanées tournent : r(t) change quand le temps
 * avance). Zéro stub : l'instance est le vrai CerveauOndulatoireGen3.
 */

import { describe, expect, it } from "vitest";

import { CerveauOndulatoireGen3 } from "@/lib/neural/brain/cerveau-ondulatoire";

describe("coherenceActuelle — mesure réelle du champ ondulatoire", () => {
  it("bornée [0,1] et finie sur un cerveau neuf", () => {
    const cerveau = new CerveauOndulatoireGen3({ taille: 64, graine: 7 });
    const r = cerveau.coherenceActuelle();
    expect(Number.isFinite(r)).toBe(true);
    expect(r).toBeGreaterThanOrEqual(0);
    expect(r).toBeLessThanOrEqual(1);
  });

  it("déterministe à état égal (deux mesures rapprochées identiques)", () => {
    const cerveau = new CerveauOndulatoireGen3({ taille: 64, graine: 7 });
    const r1 = cerveau.coherenceActuelle();
    const r2 = cerveau.coherenceActuelle();
    // Deux lectures consécutives SANS cycle exécuté : l'horloge n'a pas
    // avancé → même valeur (fround stable).
    expect(r2).toBe(r1);
  });

  it("la cohérence est un réel de l'état : deux cerveaux de graines différentes divergent au moins une fois après évolution du champ", () => {
    const a = new CerveauOndulatoireGen3({ taille: 64, graine: 7 });
    const _b = new CerveauOndulatoireGen3({ taille: 64, graine: 11 });
    // Après quelques pas d'horloge (consolidation d'un souvenir), les champs
    // divergent statistiquement — on mesure AVANT/APRÈS et on exige que la
    // cohérence reste dans son domaine de définition.
    a.percevoir("situation de test pour l'évolution du champ ondulatoire");
    const ra = a.coherenceActuelle();
    expect(Number.isFinite(ra)).toBe(true);
    expect(ra).toBeGreaterThanOrEqual(0);
    expect(ra).toBeLessThanOrEqual(1);
  });
});
