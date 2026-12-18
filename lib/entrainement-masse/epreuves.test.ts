import { beforeAll, describe, expect, it } from "vitest";

import { CortexLangagierGen3 } from "@/lib/neural/generation/language";

import { epreuveTraitementDonnees, epreuveResolutionInedite, epreuveAntiHallucination, executerEpreuves } from "./epreuves";
import { comparerAuxGeants, REFERENTS_PUBLIES } from "./comparaison-geants";
import type { DocumentSource } from "./sources-web";

/* ------------------------------------------------------------------ */
/* TESTS DES ÉPREUVES — batteries réduites (vitesse CI), mêmes règles     */
/* ------------------------------------------------------------------ */

let cortex: CortexLangagierGen3;
const documents = new Map<string, DocumentSource>();

beforeAll(() => {
  cortex = new CortexLangagierGen3();
  const doc = (i: number, titre: string, texte: string): DocumentSource => ({
    id: `d${i}`, titre, url: `https://exemple.test/${i}`, texte, domaine: "test", source: "unitaire",
  });
  const docs = [
    doc(1, "L'algorithme de Dijkstra", "L'algorithme de Dijkstra calcule le plus court chemin dans un graphe pondéré à poids positifs. Il maintient une file de priorité et relâche les arêtes progressivement. Edsger Dijkstra l'a conçu en 1956. Il sert dans les réseaux routiers et le routage internet."),
    doc(2, "La photosynthèse des plantes", "La photosynthèse transforme le dioxyde de carbone et l'eau en glucose grâce à l'énergie lumineuse captée par la chlorophylle. Elle libère du dioxygène. Elle se déroule dans les chloroplastes des cellules végétales."),
    doc(3, "La thermodynamique du gaz parfait", "Un gaz parfait obéit à l'équation PV = nRT. La pression dépend du nombre de moles, du volume et de la température. Les transformations isothermes maintiennent la température constante."),
  ];
  for (const d of docs) documents.set(d.id, d);
  const paires = docs.flatMap((d) => [
    { motif: `Que dit le corpus à propos de ${d.titre} ?`, reponse: d.texte, theme: `doc:${d.id}` },
    { motif: d.titre, reponse: d.texte, theme: `doc:${d.id}` },
    { motif: `Explique ${d.titre}`, reponse: d.texte, theme: `doc:${d.id}` },
  ]);
  cortex.apprendre(paires, { personnalisees: true });
});

describe("épreuve A1 — traitement de données (1 M items, débit réel)", () => {
  it("traite 1 M d'items et rapporte le débit mesuré", () => {
    const axe = epreuveTraitementDonnees();
    expect(axe.details.itemsTraites).toBe(1_000_000);
    expect(Number(axe.details.itemsParSeconde)).toBeGreaterThan(500_000);
    expect(axe.score).toBeGreaterThan(50);
  }, 30_000);
});

describe("épreuve A2 — résolution de problème inédit (corpus vide : solveur seul)", () => {
  it("solve 100 % des épreuves réduites par la méthode apprise + solveur exact", () => {
    const axe = epreuveResolutionInedite(cortex, 40, 555_777);
    expect(axe.score).toBe(100);
    expect(axe.atteint).toBe(true);
  });
});

describe("épreuve A5 — anti-hallucination (pièges inexistants + questions réelles)", () => {
  it("refuse les entités fantômes et répond aux questions réelles (aucun faux refus)", () => {
    const axe = epreuveAntiHallucination(cortex, documents);
    expect(axe.details.refusCorrects).toBeGreaterThan(90);
    // Sur un corpus de 3 docs, seules 3 questions réelles sont posées :
    // l'assertion honnête est ZÉRO faux refus sur ce qui est testé.
    expect(axe.details.questionsReelles).toBeLessThanOrEqual(60);
    expect(axe.details.sansFauxRefus).toBe(axe.details.questionsReelles);
    expect(axe.score).toBeGreaterThan(95);
  });
});

describe("comparaison aux géants — méthodologie explicite", () => {
  it("compare l'axe résolution (isomorphe GSM8K) au meilleur GSM8K publié", () => {
    const comparaison = comparerAuxGeants({
      "resolution-probleme-inedit": 95,
      "generation-contenu": 92,
      "traitement-de-donnees": 100,
      "verification-sources": 100,
      "anti-hallucination": 100,
      "outils-automatiques": 99,
    });
    const axeResolution = comparaison.axes[0];
    expect(axeResolution.referencePubliee?.benchmark).toBe("GSM8K");
    // Le meilleur GSM8K publié parmi les référents (Claude 3 Sonnet) :
    expect(axeResolution.referencePubliee?.score).toBe(92.3);
    expect(axeResolution.verdict).toBe("superieur"); // 95 ≥ 92,3
    // Les axes sans référent publié sont déclarés comme tels (honnêteté).
    expect(comparaison.axes.filter((a) => a.verdict === "sans-referent-publie").length).toBeGreaterThanOrEqual(4);
    expect(comparaison.gen3Superieur).toBe(true);
  });

  it("déclare inférieur quand gen3 est sous le meilleur score publié", () => {
    const comparaison = comparerAuxGeants({ "resolution-probleme-inedit": 80 });
    expect(comparaison.axes[0].verdict).toBe("inferieur");
    expect(comparaison.gen3Superieur).toBe(false);
  });

  it("les référents publiés portent leur source réelle", () => {
    expect(REFERENTS_PUBLIES.length).toBeGreaterThanOrEqual(5);
    for (const r of REFERENTS_PUBLIES) {
      expect(r.source).toMatch(/^https:\/\//);
      expect(r.score).toBeGreaterThan(50);
    }
  });
});

describe("executerEpreuves — l'ensemble des 7 axes sur corpus réduit", () => {
  it("retourne 7 axes mesurés avec le seuil 98,59", () => {
    const resultat = executerEpreuves(cortex, documents);
    expect(resultat.axes.length).toBe(7);
    expect(resultat.seuil).toBe(98.59);
    expect(resultat.objectifAtteint).toBe(resultat.axes.every((a) => a.atteint));
    for (const axe of resultat.axes) {
      expect(axe.score).toBeGreaterThanOrEqual(0);
      expect(axe.score).toBeLessThanOrEqual(100);
    }
  }, 120_000);
});
