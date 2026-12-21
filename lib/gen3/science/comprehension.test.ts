import { describe, it, expect } from "vitest";
import { CompartimentSciencesGen3 } from "./compartiment-sciences";
import { choisirRegle, normaliserTexte, similitude } from "./comprehension";

/** SESSION 21 — BANC DE COMPRÉHENSION (demande propriétaire : comprendre
 *  l'intention à 100 %, les abréviations à 100 %, les phrases mal écrites ou
 *  dont des mots manquent à 100 %). Chaque cas passe par le chemin RÉEL du
 *  chat (CompartimentSciencesGen3.repondre) et doit produire la BONNE valeur
 *  dérivée — jamais un aveu, jamais une estimation à la place d'un calcul. */

interface CasComprehension {
  question: string;
  /** Valeur attendue, calculée par la règle (exacte au sens du modèle). */
  attendu: string;
  categorie: "intention" | "abreviation" | "fautes" | "mots-manquants";
}

const CAS: readonly CasComprehension[] = [
  // ── INTENTION — phrases propres et complètes ──
  { question: "Calcule l'énergie cinétique d'un chariot de 12 kg qui roule à 4 m/s", attendu: "96", categorie: "intention" },
  { question: "Quel est le rendement d'une machine qui sort 375 W pour 500 W reçus ?", attendu: "75", categorie: "intention" },
  { question: "Quelle est l'intensité du courant avec la loi d'Ohm pour 12 V et 4 ohms ?", attendu: "= 3", categorie: "intention" },
  { question: "Un ressort de raideur 200 N/m est comprimé de 0,5 m : quelle force de Hooke ?", attendu: "100", categorie: "intention" },
  { question: "Quel est le rendement maximum de Carnot entre 600 K et 300 K ?", attendu: "50", categorie: "intention" },
  { question: "Calcule la diagonale d'un rectangle de 3 m par 4 m avec Pythagore", attendu: "= 5", categorie: "intention" },
  { question: "Quelle est la puissance électrique d'un appareil sous 12 V traversé par 3 A ?", attendu: "36", categorie: "intention" },
  { question: "Quelle est l'énergie potentielle d'une masse de 2 kg à une hauteur de 10 m ?", attendu: "196.133", categorie: "intention" },
  // ── ABRÉVIATIONS — Ec, Ep, rdt, pyth, symboles ──
  { question: "Ec d'un chariot 12 kg à 4 m/s ?", attendu: "96", categorie: "abreviation" },
  { question: "Ep de 2 kg à 10 m de hauteur", attendu: "196.133", categorie: "abreviation" },
  { question: "Carnot Th=600 Tf=300 : rendement max ?", attendu: "50", categorie: "abreviation" },
  { question: "Rdt d'une machine : sortie 375 W, entree 500 W", attendu: "75", categorie: "abreviation" },
  { question: "Ohm : U=12V, R=4Ω, I ?", attendu: "= 3", categorie: "abreviation" },
  { question: "Pyth : côtés 3 et 4, hypoténuse ?", attendu: "= 5", categorie: "abreviation" },
  // ── PHRASES MAL ÉCRITES — accents manquants, fautes, ponctuation absente ──
  { question: "energie cinetik d'un chariot de 12 kg a 4 m/s", attendu: "96", categorie: "fautes" },
  { question: "quel est le rendemen d une machine qui sorti 375 pour 500", attendu: "75", categorie: "fautes" },
  { question: "loi d'ohme : 12 volt et 4 ohm, le courant ?", attendu: "= 3", categorie: "fautes" },
  { question: "energie potentiel de 2 kg sur 10 mettres de haut", attendu: "196.133", categorie: "fautes" },
  { question: "combien de fouce pour un ressort de 200 n/m comprime a 0.5 m (hooke)", attendu: "100", categorie: "fautes" },
  { question: "pythagore : le coter 3 et 4, la ipoténuse ?", attendu: "= 5", categorie: "fautes" },
  // ── MOTS MANQUANTS — ellipses télégraphiques ──
  { question: "chariot 12 kg 4 m/s énergie ?", attendu: "96", categorie: "mots-manquants" },
  { question: "rendement 375 sur 500 ?", attendu: "75", categorie: "mots-manquants" },
  { question: "ohm, 12 et 4 : courant ?", attendu: "= 3", categorie: "mots-manquants" },
  { question: "hooke, 200 et 0.5 ?", attendu: "100", categorie: "mots-manquants" },
];

describe("compréhension — briques de base", () => {
  it("normalise accents, majuscules et ponctuation", () => {
    expect(normaliserTexte("Énergie Cinétique, d'un! chariot")).toBe("energie cinetique d un chariot");
  });
  it("mesure la ressemblance (Levenshtein)", () => {
    expect(similitude("cinetik", "cinetique")).toBeCloseTo(0.667, 2); // 3 éditions / 9
    expect(similitude("rendemen", "rendement")).toBeCloseTo(0.889, 2); // 1 édition / 9
    expect(similitude("potentiel", "potentielle")).toBeCloseTo(0.818, 2); // 2 éditions / 11
    expect(similitude("energie", "energie")).toBe(1);
  });
  it("route les 4 catégories vers la bonne règle (routage direct)", () => {
    expect(choisirRegle("Ec d'un chariot 12 kg à 4 m/s ?")?.regleId).toBe("mec-energie-cinetique");
    expect(choisirRegle("energie potentiel de 2 kg sur 10 mettres de haut")?.regleId).toBe("mec-energie-potentielle");
    expect(choisirRegle("rendement 375 sur 500 ?")?.regleId).toBe("gen-rendement");
    expect(choisirRegle("Rdt d'une machine : sortie 375 W, entree 500 W")?.regleId).toBe("gen-rendement");
    expect(choisirRegle("Pyth : côtés 3 et 4, hypoténuse ?")?.regleId).toBe("math-pythagore");
    expect(choisirRegle("hooke, 200 et 0.5 ?")?.regleId).toBe("mec-loi-hooke");
  });
});

describe("compréhension — chemin RÉEL du chat, objectif 100 %", () => {
  const sciences = new CompartimentSciencesGen3();

  it("comprend l'intention, les abréviations, les fautes et les mots manquants : 24/24", () => {
    const echecs: string[] = [];
    const derivees: CasComprehension[] = [];
    for (const cas of CAS) {
      const r = sciences.repondre(cas.question);
      const ok = r !== null && r.derive === true && !/je ne sais pas|je ne connais pas/i.test(r.texte) && r.texte.includes(cas.attendu);
      if (!ok) {
        echecs.push(`[${cas.categorie}] « ${cas.question} » → ${r ? r.texte.slice(0, 120) : "null (effacé)"}`);
      } else {
        derivees.push(cas);
      }
    }
    // Journal de diagnostic : chaque échec est listé noir sur blanc.
    if (echecs.length > 0) console.error("ÉCHECS DE COMPRÉHENSION:\n" + echecs.join("\n"));
    const taux = Math.round((derivees.length / CAS.length) * 100);
    console.error(`Compréhension : ${derivees.length}/${CAS.length} (${taux} %)`);
    expect(echecs).toEqual([]); // l'objectif est 100 % — aucun cas toléré
  });

  it("chaque catégorie atteint 100 % (aucune catégorie faible cachée)", () => {
    for (const categorie of ["intention", "abreviation", "fautes", "mots-manquants"] as const) {
      const groupe = CAS.filter((c) => c.categorie === categorie);
      const reussis = groupe.filter((c) => {
        const r = sciences.repondre(c.question);
        return r !== null && r.derive === true && r.texte.includes(c.attendu);
      });
      expect(reussis.length, `catégorie ${categorie}`).toBe(groupe.length);
    }
  });
});
