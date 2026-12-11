import { describe, it, expect } from "vitest";
import {
  analyserIntention,
  selectionnerStructure,
  composerDirective,
  normaliserMarkdown,
  optimiserReponse,
  validerStructure,
  finaliserReponse,
} from "./index";

describe("Response Intelligence — Intent Analyzer", () => {
  it("classifie les 9 catégories", () => {
    expect(analyserIntention("Bonjour").categorie).toBe("simple");
    expect(analyserIntention("Explique pourquoi le ciel est bleu, analyse les causes").categorie).toBe("analyse");
    expect(analyserIntention("Quelles sont les dernières actualités IA ? Cite tes sources").categorie).toBe("recherche");
    expect(analyserIntention("Compare React et Vue, différence de performance").categorie).toBe("comparaison");
    expect(analyserIntention("Calcule 15% d'intérêt sur 2000 euros")).toMatchObject({ categorie: "calcul" });
    expect(analyserIntention("Écris une fonction python qui trie une liste de dicts").categorie).toBe("programmation");
    expect(analyserIntention("Comment installer Docker pas à pas ? Donne les étapes").categorie).toBe("tutoriel");
    expect(analyserIntention("Prépare un rapport détaillé sur l'IA dans un fichier pdf").categorie).toBe("document");
    expect(analyserIntention("Que montre cette image ?", { piecesJointes: 1 }).categorie).toBe("multimodal");
  });

  it("détecte la profondeur explicite", () => {
    expect(analyserIntention("Réponds brièvement : c'est quoi SSH ?").profondeur).toBe("bref");
    expect(analyserIntention("Explique en détail comment fonctionne TCP").profondeur).toBe("approfondi");
  });

  it("active les besoins de format", () => {
    const i = analyserIntention("Compare PostgreSQL et MySQL avec un tableau des critères");
    expect(i.tableaux).toBe(true);
    expect(analyserIntention("Écris une fonction de tri").code).toBe(true);
    expect(analyserIntention("Quel est le prix du bitcoin ?").sources).toBe(true);
  });
});

describe("Response Intelligence — Structure Selector", () => {
  it("choisit une structure par catégorie", () => {
    const s = selectionnerStructure(analyserIntention("Compare X et Y"));
    expect(s.nom).toBe("Comparaison structurée");
    expect(s.reponseDirecte).toBe(true);
  });

  it("bref réduit les sections", () => {
    const standard = selectionnerStructure(analyserIntention("Analyse ce marché"));
    const bref = selectionnerStructure(analyserIntention("Analyse brièvement ce marché"));
    expect(bref.maxSections).toBeLessThanOrEqual(standard.maxSections);
  });
});

describe("Response Intelligence — Response Composer", () => {
  it("produit une directive bornée avec les interdictions", () => {
    const { directive } = composerDirective("Explique en détail les bases de données");
    expect(directive.length).toBeLessThanOrEqual(1400);
    expect(directive).toContain("inventer");
    expect(directive).toContain("STRUCTURE DE RÉPONSE");
  });

  it("la seed varie avec le message (créativité structurale)", () => {
    const a = composerDirective("Analyse le marché des voitures électriques");
    const b = composerDirective("Analyse le marché des téléphones pliables");
    expect(a.directive === b.directive).toBe(false);
  });
});

describe("Response Intelligence — Markdown Engine", () => {
  it("ferme un fence de code laissé ouvert", () => {
    const t = normaliserMarkdown("Voici :\n```python\nx = 1\n");
    expect((t.match(/```/g) ?? []).length).toBe(2);
  });

  it("ne crée jamais plusieurs H1", () => {
    const t = normaliserMarkdown("# Titre\n# Autre");
    expect((t.match(/^# /gm) ?? []).length).toBe(0);
  });

  it("aplatit les lignes vides excessives sans toucher le contenu", () => {
    const t = normaliserMarkdown("A\n\n\n\nB");
    expect(t).toContain("A\n\nB");
  });
});

describe("Response Intelligence — Response Optimizer", () => {
  it("retire une phrase dupliquée à l'identique (hors code)", () => {
    const t = optimiserReponse("Le prix est de 42 dollars. Le marché bouge. Le prix est de 42 dollars.");
    expect((t.match(/Le prix est de 42 dollars/g) ?? []).length).toBe(1);
    expect(t).toContain("Le marché bouge.");
  });

  it("préserve le code intégralement (même dupliqué)", () => {
    const code = "```python\nx = 1\nx = 1\n```";
    const t = optimiserReponse(`${code}\n${code}`);
    // Chaque bloc contient déjà « x = 1 » deux fois ; les DEUX blocs sont
    // préservés tel quel → 4 occurrences (le code n'est jamais dédupliqué).
    expect((t.match(/x = 1/g) ?? []).length).toBe(4);
  });

  it("ne modifie aucun chiffre ni source", () => {
    const source = "Selon le rapport 2026, la croissance est de 3,7 % — source : https://exemple.org/donnees.";
    const t = optimiserReponse(`${source}\n\n${source}`);
    expect(t).toContain("3,7 %");
    expect(t).toContain("https://exemple.org/donnees");
    expect((t.match(/Selon le rapport 2026/g) ?? []).length).toBe(1);
  });
});

describe("Response Intelligence — Structure Validator", () => {
  it("signale une section instantanée", () => {
    const s = selectionnerStructure(analyserIntention("Analyse ce marché en détail"));
    const r = validerStructure("## Points clés\n## Explication\nDu texte ici.", s);
    expect(r.violations.some((v) => v.code === "section_instantanee")).toBe(true);
  });

  it("signale une source manquante pour une réponse de recherche", () => {
    const s = selectionnerStructure(analyserIntention("Quelles actualités IA aujourd'hui ?"));
    const r = validerStructure("La réponse est…", s);
    expect(r.violations.some((v) => v.code === "sources_manquantes")).toBe(true);
  });

  it("valide une réponse bien structurée", () => {
    const s = selectionnerStructure(analyserIntention("Quelles actualités IA aujourd'hui ?"));
    const r = validerStructure(
      "Réponse directe ici.\n\n## Ce que j'ai trouvé\nFaits réels.\n\n## Sources\n- Rapport IA 2026 — https://exemple.org",
      s,
    );
    expect(r.conforme).toBe(true);
  });

  it("signale un tableau mal formé", () => {
    const s = selectionnerStructure(analyserIntention("Compare A et B"));
    const r = validerStructure("Réponse.\n\n| A | B |\n| valeur | valeur |\nFin.", s);
    expect(r.violations.some((v) => v.code === "tableau_mal_forme")).toBe(true);
  });
});

describe("Response Intelligence — pipeline complet (benchmark)", () => {
  const BENCHMARKS: ReadonlyArray<{ nom: string; message: string }> = [
    { nom: "simple", message: "C'est quoi le machine learning ?" },
    { nom: "analyse", message: "Analyse l'impact de l'IA sur l'emploi, explique les enjeux" },
    { nom: "recherche", message: "Quelles sont les dernières actualités IA ? Cite tes sources" },
    { nom: "comparaison", message: "Compare PostgreSQL et MySQL — différence de performance" },
    { nom: "calcul", message: "Calcule 12% d'intérêt composé sur 5000 euros" },
    { nom: "programmation", message: "Écris une fonction python qui valide un email" },
    { nom: "tutoriel", message: "Comment configurer nginx pas à pas ? Guide complet" },
    { nom: "document", message: "Prépare un rapport sur l'IA en fichier pdf" },
    { nom: "multimodal", message: "Que montre cette image ?", },
  ];

  for (const cas of BENCHMARKS) {
    it(`benchmark ${cas.nom} : pipeline déterministe et rapide`, () => {
      const debut = performance.now();
      const intention = analyserIntention(cas.message, cas.nom === "multimodal" ? { piecesJointes: 1 } : undefined);
      const composition = composerDirective(cas.message, cas.nom === "multimodal" ? 1 : undefined);
      const reponse = finaliserReponse("Réponse du moteur.\n\n## Section\nContenu réel.", cas.message, cas.nom === "multimodal" ? 1 : undefined, false);
      const duree = performance.now() - debut;
      expect(intention.categorie).toBe(cas.nom);
      expect(composition.directive.length).toBeGreaterThan(50);
      expect(reponse.texte).toContain("Contenu réel.");
      expect(duree).toBeLessThan(50); // ms — pure CPU, aucun IO
    });
  }
});
