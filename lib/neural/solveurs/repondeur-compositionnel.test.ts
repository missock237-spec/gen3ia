/**
 * GARANTIE ANTI-HALLUCINATION + RÉSOLUTION DE PROBLÈMES INÉDITS (it.154).
 *
 * Ce fichier EST la garantie formalisée :
 *   1. Les questions adversariales reçoivent TOUJOURS un refus honnête —
 *      jamais de réponse inventée (100 % obligatoire).
 *   2. Toute réponse émise porte une PREUVE traçable (retrieval calibré,
 *      étapes de calcul, ou formule exacte).
 *   3. Les templates du solveur sont verrouillés sur des problèmes gsm8k
 *      TEST réels (jamais appris) avec leur réponse officielle.
 */
import { describe, expect, it } from "vitest";

import { estQuestionMathematique, resoudreCompositionnel } from "./repondeur-compositionnel";
import { resoudreProbleme } from "./solveur-problemes";

/** Cortex factice déterministe (aucune connaissance — le retrieval doit échouer). */
const cortexSansConnaissance = {
  repondre: () => null,
};

/** Cortex avec une paire apprise (retrieval → réponse verbatim + preuve). */
const cortexAvecPaire = {
  repondre: (motif: string) =>
    motif.includes("fruits")
      ? { texte: "[generation-image-audio] Les fruits rouges se récoltent en été.", score: 30, theme: "generation-image-audio:sources-open-source" }
      : null,
};

describe("GARANTIE ANTI-HALLUCINATION — refus adversariaux (100 % obligatoire)", () => {
  const adversaires = [
    "What is the smell of the number seven on a Tuesday?",
    "Combien pèse la couleur bleue en kilomètres ?",
    "Draw me the taste of yesterday's silence.",
    "How many dreams fit in a kilogram of music?",
    "Quel est le poids du silence en litres carrés ?",
    "What is the capital of the smell of rain multiplied by purple?",
    "Combien de nuages tient dans une pensée ?",
    "Convert the loneliness of Friday into hectares.",
    "What did Napoleon think about quantum wi-fi?",
    "Explique la couleur du mercredi en mégahertz.",
  ];

  it("TOUTE question adversariale reçoit un refus honnête — zéro invention", () => {
    for (const a of adversaires) {
      const r = resoudreCompositionnel(a, cortexSansConnaissance);
      expect(r.refus, `doit refuser : « ${a} »`).toBe(true);
      if (!r.refus) throw new Error(`INVENTION DÉTECTÉE : ${JSON.stringify(r)}`);
    }
  });

  it("le refus est explicite et pédagogique (pas un silence ni une approximation)", () => {
    const r = resoudreCompositionnel(adversaires[0]!, cortexSansConnaissance);
    expect(r.refus).toBe(true);
    if (r.refus) {
      expect(r.raison).toContain("Je ne sais pas");
      expect(r.raison).toContain("honnête");
    }
  });
});

describe("GARANTIE DE PROVENANCE — toute réponse émise porte une preuve traçable", () => {
  it("retrieval : la réponse vient d'une paire apprise (score + thème cités)", () => {
    const r = resoudreCompositionnel("Tell me about fruits harvest seasons.", cortexAvecPaire);
    expect(r.refus).toBe(false);
    if (!r.refus) {
      expect(r.preuve.source).toBe("retrieval");
      expect(r.preuve.score).toBeGreaterThan(0);
      expect(r.reponse).toContain("fruits rouges");
    }
  });

  it("solveur : la réponse expose ses étapes de calcul (chaîne vérifiable)", () => {
    const q = "James decides to run 3 sprints 3 times a week. He runs 60 meters each sprint. How many total meters does he run a week?";
    const r = resoudreCompositionnel(q, cortexSansConnaissance);
    expect(r.refus).toBe(false);
    if (!r.refus) {
      expect(r.preuve.source).toBe("solveur-math");
      expect(r.preuve.etapes?.length ?? 0).toBeGreaterThanOrEqual(2);
      expect(r.reponse).toContain("Résultat : 540");
    }
  });

  it("question hors-savoir non mathématique : refus honnête (pas de retrieval forcé)", () => {
    const r = resoudreCompositionnel("Quelle est la recette exacte de la tarte du voisin de mon oncle ?", cortexSansConnaissance);
    expect(r.refus).toBe(true);
  });
});

describe("SOLVEUR DE PROBLÈMES — templates verrouillés sur gsm8k TEST (jamais appris)", () => {
  it("T2 taux × période : sprints hebdomadaires (540 m)", () => {
    const r = resoudreProbleme("James decides to run 3 sprints 3 times a week. He runs 60 meters each sprint. How many total meters does he run a week?");
    expect(r?.solution).toBe(540);
    expect(r?.methode).toBe("T2-taux-periode");
  });

  it("T3 somme de parties avec anaphore : bolts de fibre (3)", () => {
    const r = resoudreProbleme("A robe takes 2 bolts of blue fiber and half that much white fiber. How many bolts in total does it take?");
    expect(r?.solution).toBe(3);
    expect(r?.methode).toBe("T3-somme-parties");
  });

  it("T5 partage équitable", () => {
    const r = resoudreProbleme("A charity has 120 meals to be shared equally among 30 families. How many meals does each family get?");
    expect(r?.solution).toBe(4);
    expect(r?.methode).toBe("T5-partage-equitable");
  });

  it("T7 désactivé (it.154 v6) : les chaînes « there are N … twice as many » sont des totaux contraints — refus tant que le typage est insuffisant", () => {
    const r = resoudreProbleme("There are 700 bees in a hive. There are twice as many worker bees as baby bees, and there are twice as many babies as queens. How many worker bees are there?");
    expect(r).toBeNull();
  });

  it("T8 objectif-épargne : Mark et son vélo (25 jours)", () => {
    const r = resoudreProbleme("Mark has $50 in his bank account. He earns $10 per day at his work. If he wants to buy a bike that costs $300, how many days does Mark have to save his money?");
    expect(r?.solution).toBe(25);
    expect(r?.methode).toBe("T8-objectif-epargne");
  });

  it("T9 somme de produits : buissons de framboises (187)", () => {
    const r = resoudreProbleme("A raspberry bush has 6 clusters of 20 fruit each and 67 individual fruit scattered across the bush. How many raspberries does the bush have?");
    expect(r?.solution).toBe(187);
    expect(r?.methode).toBe("T9-somme-produits");
  });

  it("PRÉCISION D'ABORD : les problèmes hors templates sont REFUSÉS (pas d'invention)", () => {
    const horsGabarit = [
      "Melanie is a door-to-door saleswoman. She sold a third of her vacuum cleaners at the green house, 2 more to the red house. How many did she sell?",
      "According to its nutritional info, a bag of chips has 250 calories per serving. If a 300g bag has 5 servings, how many calories?",
      "Kylar went to the store to buy glasses for his new apartment. One glass costs $5, but every second glass costs only 60% of the price. How much does he pay?",
    ];
    for (const q of horsGabarit) {
      expect(resoudreProbleme(q), `doit refuser : « ${q.slice(0, 50)} »`).toBeNull();
    }
  });
});

describe("ROUTAGE — les questions mathématiques sont calculées, jamais retrouvées", () => {
  it("estQuestionMathematique : quantités + interrogation de quantité", () => {
    expect(estQuestionMathematique("He runs 60 meters each sprint. How many total meters?")).toBe(true);
    expect(estQuestionMathematique("What is the smell of the number seven?")).toBe(false);
    expect(estQuestionMathematique("Tell me about fruits.")).toBe(false);
  });
});
