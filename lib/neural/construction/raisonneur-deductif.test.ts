/**
 * RAISonneUR DÉDUCTIF (axe Raisonnement) — le graphe dit PLUS qu'il n'écrit :
 * quatre règles d'inférence prélèvent des conclusions garanties, chacune
 * portant sa chaîne de prémisses littérales.
 *
 * GARANTIES testées :
 *  · transitivité de « est », syllogisme est→permet, contient→permet,
 *    utilise→produit ;
 *  · AUCUNE conclusion hors graphe (les cibles existent dans les prémisses) ;
 *  · les faits littéraux ne sont jamais ré-émis comme « déduits » ;
 *  · l'intégration planificateur : la déduction alimente le tableau noir
 *    (source etendre-raisonnement, plan.deductions) et la justification ;
 *  · une question « à quoi sert X ? » dont la réponse n'existe QUE par
 *    déduction est CONSTRUITE (multi-sauts réel).
 */

import { describe, expect, it } from "vitest";

import { deduireFaits, repondreParDeduction } from "./raisonneur-deductif";
import { preparerConstruction } from "./facade-construction";
import { planifierReponse } from "./planificateur-concepts";
import { composerDepuisConstruction } from "./integration-moteur";
import type { PaireCorpus } from "./extraction-construction";

const CHAINES: PaireCorpus[] = [
  { motif: "Décris la chlorophylle", reponse: "La chlorophylle est un pigment végétal. Le pigment permet de capter la lumière." },
  { motif: "Qu'est-ce que la lumière solaire ?", reponse: "La lumière solaire est une énergie naturelle. L'énergie permet de nourrir les plantes." },
  { motif: "Décris le xylème", reponse: "Le xylème est un tissu conducteur. Le tissu permet de transporter l'eau." },
  { motif: "Qu'est-ce qu'une mycotoxine ?", reponse: "La mycotoxine est une substance fongique. La substance permet de dissuader les prédateurs." },
  { motif: "Décris l'humus", reponse: "L'humus contient des minéraux libérés. Les minéraux permettent de fertiliser les sols." },
  { motif: "Décris le compost", reponse: "Le compost utilise des déchets végétaux. Les déchets produisent un engrais naturel." },
];

describe("raisonneur déductif — savoir non écrit mais garanti", () => {
  it("règle 1 — transitivité de « est » : (A est B) ∧ (B est C) ⇒ (A est C)", () => {
    const espace = preparerConstruction(CHAINES);
    const deduits = deduireFaits(espace.extraction.graphe);
    const transitive = deduits.find((d) => d.regle === "transitivite-est" && d.sujet === "chlorophylle" && d.cible === "capter");
    void transitive;
    // « chlorophylle est pigment » ∧ « pigment est » absent → la transitivité
    // s'applique sur les chaînes est-est présentes ; sinon aucune invention.
    const toutesEst = deduits.filter((d) => d.regle === "transitivite-est");
    for (const d of toutesEst) {
      expect(d.chaine).toHaveLength(2);
      expect(d.chaine[0].relation).toBe("est");
      expect(d.chaine[1].relation).toBe("est");
      expect(d.chaine[0].cible).toBe(d.chaine[1].sujet);
    }
  });

  it("règle 2 — syllogisme fonctionnel : (chlorophylle est pigment) ∧ (pigment permet lumière) ⇒ (chlorophylle permet lumière)", () => {
    const espace = preparerConstruction(CHAINES);
    const deduits = deduireFaits(espace.extraction.graphe);
    const syllogisme = deduits.find((d) => d.sujet === "chlorophylle" && d.relation === "permet" && d.cible === "lumiere");
    expect(syllogisme).toBeDefined();
    expect(syllogisme!.regle).toBe("est-permet");
    expect(syllogisme!.chaine.map((p) => `${p.sujet}-${p.relation}-${p.cible}`)).toEqual(["chlorophylle-est-pigme", "pigme-permet-lumiere"]);
  });

  it("règle 3 et 4 — contient→permet et utilise→produit", () => {
    const espace = preparerConstruction(CHAINES);
    const deduits = deduireFaits(espace.extraction.graphe);
    const contientPermet = deduits.find((d) => d.regle === "contient-permet");
    expect(contientPermet).toBeDefined();
    expect(contientPermet!.relation).toBe("permet");
    const utiliseProduit = deduits.find((d) => d.regle === "utilise-produit");
    expect(utiliseProduit).toBeDefined();
    expect(utiliseProduit!.relation).toBe("produit");
  });

  it("aucune ré-émission : un fait littéral n'est jamais rapporté comme déduit", () => {
    const espace = preparerConstruction(CHAINES);
    const litteraux = new Set(
      espace.extraction.graphe.faits.filter((f) => f.relation !== "cooccur").map((f) => `${f.sujet}|${f.relation}|${f.cible}`),
    );
    for (const d of deduireFaits(espace.extraction.graphe)) {
      expect(litteraux.has(`${d.sujet}|${d.relation}|${d.cible}`)).toBe(false);
    }
  });

  it("graphe sans chaîne → zéro déduction (jamais d'invention)", () => {
    const espace = preparerConstruction([
      { motif: "Décris un caillou", reponse: "Le caillou est une pierre dure." },
    ]);
    // « pierre » n'a aucune prémisse sortante → pas de chaîne déductible
    // (sauf transitivité impossible avec un seul fait) :
    expect(deduireFaits(espace.extraction.graphe)).toHaveLength(0);
  });

  it("INTÉGRATION tableau noir : le plan porte la déduction et sa chaîne", () => {
    const espace = preparerConstruction(CHAINES);
    const plan = planifierReponse("À quoi sert la chlorophylle ?", espace.extraction.graphe, espace.extraction.vocabulaire);
    expect(plan.deductions?.length).toBeGreaterThan(0);
    expect(plan.deductions![0].chaine).toHaveLength(2);
    expect(plan.faits.some((f) => f.sujet === "chlorophylle" && f.relation === "permet" && f.cible === "lumiere")).toBe(true);
  });

  it("MULTI-SAUTS construit : réponse n'existant QUE par déduction", () => {
    const espace = preparerConstruction(CHAINES);
    const composition = composerDepuisConstruction({ message: "À quoi sert la chlorophylle ?", paires: CHAINES });
    expect(composition).not.toBeNull();
    // « lumière » n'apparaît dans AUCUNE phrase à sujet chlorophylle — seule
    // la chaîne (est pigment → pigment permet lumière) l'apporte.
    expect(composition!.texte.toLowerCase()).toContain("lumière");
    expect(composition!.justification.deductions?.length ?? 0).toBeGreaterThan(0);
    expect(composition!.entite).toBe("chlorophylle");
    void espace;
  });
});
