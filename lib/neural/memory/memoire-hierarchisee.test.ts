/**
 * TESTS MÉMOIRE HIÉRARCHISÉE (ÉTAPES D + J) — les règles dures :
 *  M1. Provenance/confiance/statut à la création (CONFIRMÉ réservé).
 *  M2. Jamais d'auto-promotion : un PROBABLE ne devient CONFIRMÉ que par
 *      corpus/utilisateur — la tentative par dialogue est REFUSÉE et tracée.
 *  M3. Dédoublonnage (ré-observation enrichit l'historique, pas la table).
 *  M4. CONTRADICTION détectée par conflit directionnel — les deux versions
 *      coexistent, la nouvelle est marquée CONTRADICTOIRE (jamais écrasée).
 *  M5. Oubli sélectif : confiance faible + âge élevé, CONFIRMÉ épargné.
 *  M6. Recherches sémantique et contextuelle (rappel hiérarchisé).
 */

import { describe, expect, it } from "vitest";

import {
  MemoireHierarchisee,
  representationSujet,
} from "./memoire-hierarchisee";

describe("mémoire hiérarchisée — règles dures de fiabilité", () => {
  it("M1 — statut et confiance dérivés de la source (CONFIRMÉ réservé au corpus/utilisateur)", () => {
    const m = new MemoireHierarchisee();
    const corpus = m.retenir({ sujet: "chlorophylle", relation: "est", cible: "pigment", source: "corpus", representation: representationSujet("chlorophylle est pigment") });
    const dialogue = m.retenir({ sujet: "xylème", relation: "est", cible: "tissu", source: "dialogue", representation: representationSujet("xyleme est tissu") });
    expect(corpus.connaissance.statut).toBe("CONFIRME");
    expect(corpus.connaissance.confiance).toBe(1);
    expect(dialogue.connaissance.statut).toBe("PROBABLE");
    expect(dialogue.connaissance.confiance).toBeLessThan(1);
    expect(dialogue.connaissance.provenance.phraseOrigine ?? null).toBeNull();
  });

  it("M2 — jamais d'auto-promotion : la confirmation par dialogue est refusée et tracée", () => {
    const m = new MemoireHierarchisee();
    const { connaissance } = m.retenir({ sujet: "mycélium", relation: "est", cible: "réseau", source: "dialogue", representation: representationSujet("mycelium est reseau") });
    const refusee = m.confirmer(connaissance.id, "dialogue");
    expect(refusee?.statut).toBe("PROBABLE"); // inchangé
    expect(refusee?.historique.some((h) => h.changement.includes("REFUSÉE"))).toBe(true);
    // Et par l'utilisateur → confirmée :
    const confirmee = m.confirmer(connaissance.id, "utilisateur");
    expect(confirmee?.statut).toBe("CONFIRME");
  });

  it("M3 — dédoublonnage : le même fait enrichit l'historique, pas la table", () => {
    const m = new MemoireHierarchisee();
    const premiere = m.retenir({ sujet: "spéléologie", relation: "est", cible: "étude", source: "corpus", representation: representationSujet("speleologie est etude") });
    const seconde = m.retenir({ sujet: "spéléologie", relation: "est", cible: "étude", source: "dialogue", representation: representationSujet("speleologie est etude") });
    expect(seconde.doublon).toBe(true);
    expect(seconde.connaissance.id).toBe(premiere.connaissance.id);
    expect(premiere.connaissance.historique.length).toBe(2);
    expect(m.statistiques().total).toBe(1);
  });

  it("M4 — CONTRADICTION : conflit directionnel sur le même sujet+relation → les deux versions coexistent", () => {
    const m = new MemoireHierarchisee();
    const v1 = [...representationSujet("petrographie sédimentaire est étude")];
    m.retenir({ sujet: "pétrographie", relation: "est", cible: "étude des roches", source: "corpus", representation: v1 });
    // Version opposée : représentation = -v1 (direction diamétralement contraire).
    const opposee = v1.map((x) => -x);
    const resultat = m.retenir({ sujet: "pétrographie", relation: "est", cible: "art de la guerre", source: "dialogue", representation: opposee });
    expect(resultat.contradictionAvec).not.toBeNull();
    expect(resultat.connaissance.statut).toBe("CONTRADICTOIRE");
    expect(resultat.connaissance.confiance).toBeLessThanOrEqual(0.6);
    expect(m.contradictions()).toHaveLength(1);
    expect(m.statistiques().total).toBe(2); // les deux versions sont conservées
  });

  it("M5 — oubli sélectif : faible confiance + vieux → oublié ; CONFIRMÉ épargné", () => {
    const m = new MemoireHierarchisee();
    m.retenir({ sujet: "brontologie", relation: "est", cible: "étude", source: "systeme", representation: representationSujet("brontologie est etude") });
    m.retenir({ sujet: "gemmologie", relation: "est", cible: "science", source: "corpus", representation: representationSujet("gemmologie est science") });
    m.avancerTemps(40 * 24 * 3600 * 1000); // 40 jours
    const oublies = m.oubliSelectif(0.6);
    expect(oublies).toBe(1); // la connaissance système (confiance 0.5) sort
    const restants = m.exporterEtat().connaissances.map((c) => c.sujet);
    expect(restants).toContain("gemmologie"); // CONFIRMÉE épargnée
    expect(restants).not.toContain("brontologie");
  });

  it("M6 — recherche sémantique par sujet + contextuelle par onde", () => {
    const m = new MemoireHierarchisee();
    m.retenir({ sujet: "chlorophylle", relation: "est", cible: "pigment", source: "corpus", representation: representationSujet("chlorophylle") });
    m.retenir({ sujet: "chlorose", relation: "est", cible: "symptôme", source: "dialogue", representation: representationSujet("chlorose") });
    const sem = m.chercherSemantique("chlorophylle");
    expect(sem.length).toBeGreaterThanOrEqual(1);
    expect(sem[0].statut).toBe("CONFIRME"); // triée par confiance
    const ctx = m.chercherContextuel(representationSujet("chlorophylle"));
    expect(ctx.length).toBeGreaterThanOrEqual(1);
  });
});
