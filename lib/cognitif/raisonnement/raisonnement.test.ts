import { describe, expect, it } from "vitest";
import { MoteurDeduction } from "./deduction";
import { analyserProbleme } from "./reflexion";

describe("moteur de déduction gen3 (chaînage avant, confiance, contradictions)", () => {
  it("dérive un syllogisme classique et EXPLIQUE sa dérivation", () => {
    const m = new MoteurDeduction();
    m.ajouterFait({ sujet: "Socrate", predicat: "est", objet: "humain", confiance: 1, source: "donnée fournie" });
    m.ajouterRegle({ nom: "mortalité-humaine", si: [{ sujet: "?", predicat: "est", objet: "humain" }], alors: { predicat: "est", objet: "mortel" }, confiance: 0.95 });
    const { conclusions, pas } = m.deriver();
    const socrate = conclusions.find((c) => c.fait.sujet === "Socrate");
    expect(socrate).toBeTruthy();
    expect(socrate!.fait.objet).toBe("mortel");
    expect(socrate!.fait.confiance).toBeCloseTo(0.95, 2);
    expect(socrate!.derivation[0]).toContain("Socrate · est · humain");
    expect(pas).toBeGreaterThanOrEqual(1);
  });

  it("propage la confiance en CHAÎNE (fait × règle1 × règle2)", () => {
    const m = new MoteurDeduction();
    m.ajouterFait({ sujet: "service-x", predicat: "a", objet: "tests verts", confiance: 0.9, source: "CI #1234" });
    m.ajouterRegle({ nom: "tests→qualité", si: [{ sujet: "?", predicat: "a", objet: "tests verts" }], alors: { predicat: "est", objet: "de qualité mesurable" }, confiance: 0.8 });
    m.ajouterRegle({ nom: "qualité→déployable", si: [{ sujet: "?", predicat: "est", objet: "de qualité mesurable" }], alors: { predicat: "peut être", objet: "déployé" }, confiance: 0.7 });
    const { conclusions } = m.deriver();
    const deploiement = conclusions.find((c) => c.fait.objet === "déployé");
    expect(deploiement).toBeTruthy();
    expect(deploiement!.fait.confiance).toBeCloseTo(0.9 * 0.8 * 0.7, 2); // 0.504
  });

  it("signale les CONTRADICTIONS au lieu de trancher en silence", () => {
    const m = new MoteurDeduction();
    m.ajouterFait({ sujet: "capteur-1", predicat: "indique", objet: "alerte", confiance: 0.8, source: "sonde A" });
    m.ajouterFait({ sujet: "capteur-1", predicat: "indique", objet: "normal", confiance: 0.7, source: "sonde B" });
    const contradictions = m.detecterContradictions();
    expect(contradictions).toHaveLength(1);
    expect(contradictions[0]!.objetA).toBe("alerte");
    expect(contradictions[0]!.confianceA).toBe(0.8);
  });

  it("reste BORNÉ (pas de boucle infinie sur règles circulaires)", () => {
    const m = new MoteurDeduction();
    m.ajouterFait({ sujet: "a", predicat: "voit", objet: "b", confiance: 1 });
    m.ajouterRegle({ nom: "miroir", si: [{ sujet: "?", predicat: "voit", objet: "?" }], alors: { predicat: "est vu de", objet: "?" }, confiance: 1 });
    // règle volontairement circulaire dans son domaine : le budget de pas limite
    const t0 = performance.now();
    const { pas } = m.deriver({ pasMax: 8 });
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(pas).toBeLessThanOrEqual(8);
  });
});

describe("capacité de réflexion gen3 (analyse + auto-critique + verdict)", () => {
  const faits = [
    { sujet: "module-paiement", predicat: "a", objet: "tests verts", confiance: 0.95, source: "CI #881" },
    { sujet: "module-paiement", predicat: "a", objet: "audit sécurité passé", confiance: 0.9, source: "https://owasp.org/rapport-interne" },
    { sujet: "module-paiement", predicat: "coute", objet: "40 €/mois", confiance: 1 },
  ];
  const regles = [
    { nom: "prêt-si-vert-et-audité", si: [{ sujet: "?", predicat: "a", objet: "tests verts" }, { sujet: "?", predicat: "a", objet: "audit sécurité passé" }], alors: { predicat: "peut", objet: "déployer" }, confiance: 0.9 },
  ];

  it("analyse un problème concret : décomposition, déduction, contrainte vérifiée numériquement", () => {
    const analyse = analyserProbleme({
      question: "Faut-il déployer le module de paiement cette semaine ?",
      faits,
      regles,
      contraintes: ["budget ≤ 100 €/mois"],
    });
    expect(analyse.sousQuestions.length).toBeGreaterThanOrEqual(3);
    expect(analyse.conclusions.join(" ")).toContain("déployer");
    expect(analyse.contradictions).toHaveLength(0);
    expect(analyse.verdict).toBe("solide"); // confiance 0,78 — contrainte VÉRIFIÉE (40 ≤ 100)
    expect(analyse.autoCritique.join(" ")).toContain("VÉRIFIÉE numériquement"); // 40 €/mois ≤ 100 €/mois
    expect(analyse.autoCritique.join(" ")).toContain("1 fait(s) sans source"); // « coute 40 €/mois » sans source
    expect(analyse.hypotheses.length).toBe(0); // tout est couvert ou déduit
    expect(analyse.etapes.map((e) => e.titre)).toEqual(["Décomposition", "Déduction", "Vérification des sources", "Verdict"]);
  });

  it("une contrainte VIOLÉE (250 €/mois > 100) pénalise le verdict d'un facteur 0,5", () => {
    const ok = analyserProbleme({ question: "déployer ?", faits, regles, contraintes: ["budget ≤ 100 €/mois"] });
    const ko = analyserProbleme({
      question: "déployer ?",
      faits: [...faits.filter((f) => f.predicat !== "coute"), { sujet: "module-paiement", predicat: "coute", objet: "250 €/mois", confiance: 1 }],
      regles,
      contraintes: ["budget ≤ 100 €/mois"],
    });
    expect(ok.confianceGlobale).toBeGreaterThan(ko.confianceGlobale);
    expect(ko.autoCritique.join(" ")).toContain("VIOLÉE");
    expect(ko.verdict).not.toBe("solide");
  });

  it("une contrainte SANS unité mesurable devient une hypothèse (jamais une invention)", () => {
    const analyse = analyserProbleme({
      question: "faut-il migrer la base ?",
      faits: [{ sujet: "base", predicat: "a", objet: "tests verts", confiance: 0.9, source: "CI #77" }],
      contraintes: ["migration sans coupure de service"],
    });
    expect(JSON.stringify(analyse.hypotheses)).toContain("migration sans coupure de service");
    // Honnêteté : aucune conclusion dérivable + contrainte non mesurable = verdict
    // incertain — le plan de vérification vit dans les hypothèses, pas dans le verdict.
    expect(analyse.verdict).toBe("incertain");
    expect(analyse.confianceGlobale).toBeLessThan(0.3);
  });

  it("des sources douteuses DÉGRADENT la confiance et l'auto-critique le dit", () => {
    const analyseFiable = analyserProbleme({
      question: "peut-on déployer ?",
      faits: [{ sujet: "a", predicat: "a", objet: "audit passé", confiance: 0.9, source: "https://owasp.org/r" }],
      regles,
    });
    const analyseDouteuse = analyserProbleme({
      question: "peut-on déployer ?",
      faits: [{ sujet: "a", predicat: "a", objet: "audit passé", confiance: 0.9, source: "http://93.184.216.34/rumeur?utm_campaign=x" }],
      regles,
    });
    expect(analyseDouteuse.confianceGlobale).toBeLessThan(analyseFiable.confianceGlobale);
    expect(analyseDouteuse.autoCritique.join(" ")).toMatch(/HTTP non chiffré|IP brute/);
  });

  it("une contradiction pénalise le verdict (facteur 0,7) et est listée", () => {
    const analyse = analyserProbleme({
      question: "quel est l'état du capteur ?",
      faits: [
        { sujet: "capteur", predicat: "indique", objet: "alerte", confiance: 0.8, source: "sonde A" },
        { sujet: "capteur", predicat: "indique", objet: "normal", confiance: 0.7, source: "sonde B" },
      ],
    });
    expect(analyse.contradictions).toHaveLength(1);
    expect(analyse.autoCritique.join(" ")).toContain("Contradiction non résolue");
    expect(analyse.verdict).not.toBe("solide");
  });
});
