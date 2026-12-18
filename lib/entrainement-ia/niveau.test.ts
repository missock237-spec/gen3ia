import { describe, expect, it } from "vitest";

import { genererExamen, palierDepuisExamen, passerExamen } from "./niveau";
import { cleMotif } from "@/lib/neural/generation/language";

import type { PaireEntrainement } from "./types";

const SOCLE: PaireEntrainement[] = [
  { motif: "comment fonctionne un modèle de diffusion", reponse: "il débruite une image latente étape par étape", theme: "ia" },
  { motif: "qu est ce que le finetune lora", reponse: "un finetune par matrices de rang faible", theme: "ia" },
  { motif: "à quoi sert le scheduler ddim", reponse: "il planifie les étapes de débruitage", theme: "ia" },
];

describe("genererExamen — examens réels INÉDITS", () => {
  it("génère des questions avec réponses attendues EXACTES (oracle)", () => {
    const examen = genererExamen(42, 10, SOCLE);
    expect(examen.questions.length).toBeGreaterThan(0);
    for (const q of examen.questions) {
      expect(q.question.length).toBeGreaterThan(5);
      expect(q.attendu.length).toBeGreaterThan(0);
      expect(q.domaine).toBeTruthy();
    }
  });

  it("garantit l'inéditesse : aucune question ne colle à une paire apprise", () => {
    const examen = genererExamen(7, 15, SOCLE);
    const clesSocle = new Set(SOCLE.map((p) => cleMotif(p.motif)));
    for (const q of examen.questions) {
      expect(clesSocle.has(q.cleMotif)).toBe(false);
    }
  });

  it("est reproductible par seed, et deux seeds donnent deux examens distincts", () => {
    const a = genererExamen(99, 8, SOCLE);
    const b = genererExamen(99, 8, SOCLE);
    const c = genererExamen(100, 8, SOCLE);
    expect(a.questions.map((q) => q.question)).toEqual(b.questions.map((q) => q.question));
    expect(a.questions.map((q) => q.question)).not.toEqual(c.questions.map((q) => q.question));
  });

  it("paraphrase les connaissances apprises (généralisation mesurable)", () => {
    const examen = genererExamen(5, 20, SOCLE);
    const paraphrases = examen.questions.filter(
      (q) => q.attendu === SOCLE[0].reponse || q.attendu === SOCLE[1].reponse || q.attendu === SOCLE[2].reponse,
    );
    // Avec 70 % de tirages socle et 3 paires, au moins une paraphrase sort.
    expect(paraphrases.length).toBeGreaterThan(0);
  });
});

describe("passerExamen — la note vient d'une exécution réelle de l'IA", () => {
  it("note 1 une IA qui sait, 0 une IA muette", () => {
    const examen = genererExamen(123, 6, SOCLE);
    const reponses = new Map(examen.questions.map((q) => [q.question, q.attendu]));
    const parfaite = passerExamen({ repondre: (q) => reponses.get(q) ?? null }, examen);
    expect(parfaite.scoreGlobal).toBe(1);
    const muette = passerExamen({ repondre: () => null }, examen);
    expect(muette.scoreGlobal).toBe(0);
  });

  it("chaque question est marquée inédite et agrégée par domaine", () => {
    const examen = genererExamen(123, 6, []);
    const resultat = passerExamen({ repondre: (q) => (q.includes("pattes") ? `${2 * 4} pattes` : null) }, examen);
    for (const q of resultat.questions) expect(q.inedit).toBe(true);
    expect(Object.keys(resultat.scoreParDomaine).length).toBeGreaterThan(0);
  });
});

describe("palierDepuisExamen — le palier de départ mesuré, jamais déclaré", () => {
  it("0 → 0, 1 → 10, bornes respectées", () => {
    expect(palierDepuisExamen(0)).toBe(0);
    expect(palierDepuisExamen(0.45)).toBe(4);
    expect(palierDepuisExamen(1)).toBe(10);
  });
});
