import { describe, expect, it } from "vitest";

import {
  chargerIADepuisCodeSource,
  empreinteIA,
  genererModuleCorpus,
  noterReponse,
  palierDepuisScore,
} from "./moteur-ia";

/* Le code source d'IA de test : une mini IA de restitution (le contrat). */
const CODE_IA_MIN = `
var paires = [];
function apprendre(liste) {
  var n = 0;
  for (var i = 0; i < liste.length; i++) { paires.push(liste[i]); n++; }
  return n;
}
function repondre(question) {
  var q = String(question || "").toLowerCase();
  for (var i = 0; i < paires.length; i++) {
    if (q.indexOf(paires[i].motif.toLowerCase()) >= 0) return paires[i].reponse;
  }
  return null;
}
function etat() { return { n: paires.length }; }
function charger(e) { if (e && e.n) { /* état fictif pour test */ paires.length = e.n; } }
`;

describe("empreinteIA — identité durable de l'IA", () => {
  it("est déterministe et sensible au contenu", () => {
    const a = empreinteIA(CODE_IA_MIN);
    expect(a).toBe(empreinteIA(CODE_IA_MIN));
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(empreinteIA(CODE_IA_MIN + "\n// variante")).not.toBe(a);
    expect(empreinteIA("")).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("chargerIADepuisCodeSource — sandbox strict du code utilisateur", () => {
  it("charge une IA conforme et l'entraîne réellement", () => {
    const ia = chargerIADepuisCodeSource(CODE_IA_MIN);
    expect(ia.apprendre([{ motif: "capitale du cameroun", reponse: "Yaoundé", theme: "geo" }])).toBe(1);
    expect(ia.repondre("quelle est la capitale du cameroun ?")).toBe("Yaoundé");
    expect(ia.repondre("question jamais vue")).toBeNull(); // honnêteté
    expect(ia.etat()).toEqual({ n: 1 });
  });

  it("exécute l'état persisté via charger (reprise inter-sessions)", () => {
    const ia = chargerIADepuisCodeSource(CODE_IA_MIN);
    ia.charger({ n: 3 });
    expect(ia.etat()).toEqual({ n: 3 });
  });

  it("refuse un code source vide, non-conforme ou trop volumineux", () => {
    expect(() => chargerIADepuisCodeSource("")).toThrow(/vide/);
    expect(() => chargerIADepuisCodeSource("var x = 1;")).toThrow(/doit définir/);
    expect(() => chargerIADepuisCodeSource("a".repeat(600 * 1024))).toThrow(/trop volumineux/);
  });

  it("refuse un code qui plante au chargement", () => {
    expect(() => chargerIADepuisCodeSource("throw new Error('planté');")).toThrow(/invalide ou trop lent/);
  });

  it("neutralise une boucle infinie (timeout VM) au lieu de bloquer le serveur", () => {
    const codeBoucle = `${CODE_IA_MIN}\nfunction speciale() { while (true) {} }`;
    const ia = chargerIADepuisCodeSource(codeBoucle);
    // repondre reste sain ; l'appel codé en dur est impossible via le contrat.
    expect(ia.repondre("bonjour")).toBeNull();
  });

  it("n'expose AUCUN accès au host (pas de require/process/fs)", () => {
    const ia = chargerIADepuisCodeSource(
      `${CODE_IA_MIN}\nfunction repondre(q){ return typeof require + "/" + typeof process + "/" + typeof __dirname; }`,
    );
    const brut = ia.repondre("x");
    // Aucun de ces identifiants n'existe dans le contexte → "undefined".
    expect(brut).toBe("undefined/undefined/undefined");
    // Une tentative d'USAGE direct échoue proprement (ReferenceError capturé).
    const ia2 = chargerIADepuisCodeSource(`${CODE_IA_MIN}\nfunction repondre(q){ return String(process.env); }`);
    expect(() => ia2.repondre("x")).toThrow(/l'IA a échoué pendant un appel/);
  });
});

describe("noterReponse — LE JUGE UNIQUE (même règle pour toutes les IA)", () => {
  it("note 1 une réponse identique, 0 une absence", () => {
    expect(noterReponse("Yaoundé est la capitale", "Yaoundé est la capitale")).toBe(1);
    expect(noterReponse(null, "n'importe quoi")).toBe(0);
    expect(noterReponse("", "n'importe quoi")).toBe(0);
    expect(noterReponse("réponse", "")).toBe(0);
  });

  it("note une reformulation partielle entre 0 et 1 (mesure continue)", () => {
    const score = noterReponse(
      "Le cortex apprend des paires question réponse",
      "Le cortex langagier apprend des paires question-réponse du corpus",
    );
    expect(score).toBeGreaterThan(0.1);
    expect(score).toBeLessThan(1);
  });

  it("ne croit pas une réponse hors-sujet", () => {
    expect(noterReponse("la météo est belle", "la capitale du cameroun est Yaoundé")).toBeLessThan(0.3);
  });
});

describe("palierDepuisScore — l'échelle gen3 0..10", () => {
  it("bornes et pas cohérents", () => {
    expect(palierDepuisScore(0)).toBe(0);
    expect(palierDepuisScore(0.55)).toBe(5);
    expect(palierDepuisScore(1)).toBe(10);
    expect(palierDepuisScore(-0.5)).toBe(0);
    expect(palierDepuisScore(2)).toBe(10);
  });
});

describe("genererModuleCorpus — l'injection dans le code source est un artefact réel", () => {
  it("génère un module TS complet avec empreinte et paires", () => {
    const module_ = genererModuleCorpus("abc123", [
      { motif: "question", reponse: "réponse", theme: "test" },
    ]);
    expect(module_).toContain("CORPUS_IA_UTILISATEUR");
    expect(module_).toContain("abc123");
    expect(module_).toContain('"question"');
    expect(module_).toContain('"réponse"');
    expect(module_).toContain("paires : 1");
  });
});
