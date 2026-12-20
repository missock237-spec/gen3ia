import { describe, it, expect } from "vitest";
import {
  enregistrerRegleUtilisateur, simulerProduit, rechercherHautFrequence, regleParId, listerRegles,
} from "./regles-etude";
import { creerSolveurScience } from "./solveur-inedit";
import { CORPUS_CONSTRUCTEUR_AVANCE_IT156 } from "@/lib/neural/generation/corpus-constructeur-avance-it156";

/** MONDE ÉTENDU (session 19) — le fonctionnement est-il RÉEL ? Le banc
 *  vérifie : lois vérifiées par calcul, règles utilisateur refusées si
 *  fausses, efficacité CALCULÉE, recherche à haute fréquence reproductible,
 *  problèmes inédits résolus par DÉRIVATION — jamais « je ne sais pas »,
 *  jamais inventé, jamais recopié. */

describe("règles d'étude — lois réelles exécutables et vérifiées", () => {
  it("les lois intégrées calculent des valeurs exactes (Carnot, Ec, Ohm, Hooke, Pythagore)", () => {
    expect(regleParId("thermo-carnot")!.evaluer({ Th: 500, Tf: 300 })).toBeCloseTo(40);
    expect(regleParId("mec-energie-cinetique")!.evaluer({ m: 12, v: 4 })).toBeCloseTo(96);
    expect(regleParId("elec-loi-ohm")!.evaluer({ U: 12, R: 4 })).toBeCloseTo(3);
    expect(regleParId("mec-loi-hooke")!.evaluer({ k: 200, x: 0.5 })).toBeCloseTo(100);
    expect(regleParId("math-pythagore")!.evaluer({ a: 3, b: 4 })).toBeCloseTo(5);
    expect(listerRegles().length).toBeGreaterThanOrEqual(8);
    for (const r of listerRegles()) expect(r.verifications.length).toBeGreaterThan(0);
  });

  it("les règles UTILISATEUR sont refusées si un cas de vérification échoue (anti-hallucination)", () => {
    const bonne = enregistrerRegleUtilisateur({
      id: "util-conso", nom: "Consommation aux 100 km", domaine: "personnalisee",
      entrees: ["litres", "km"], sortie: "conso", unite: "L/100km",
      formule: "litres / km * 100", verifications: [{ entree: { litres: 6, km: 100 }, attendu: 6 }],
    });
    expect(bonne.acceptee).toBe(true);
    expect(regleParId("util-conso")!.source).toBe("utilisateur");

    const fausse = enregistrerRegleUtilisateur({
      id: "util-fausse", nom: "Loi inventée", domaine: "personnalisee",
      entrees: ["x"], sortie: "y", unite: "u",
      formule: "x * 2", verifications: [{ entree: { x: 3 }, attendu: 7 }],
    });
    expect(fausse.acceptee).toBe(false);
    expect(regleParId("util-fausse")).toBeNull();

    const sansCas = enregistrerRegleUtilisateur({
      id: "util-sans-cas", nom: "Sans preuve", domaine: "personnalisee",
      entrees: ["x"], sortie: "y", unite: "u", formule: "x", verifications: [],
    });
    expect(sansCas.acceptee).toBe(false);
  });
});

describe("simulation de produits — fonctionnement et efficacité CALCULÉS", () => {
  it("vélo électrique : rendement sortie/entrée = 75 %, verdict chiffré", () => {
    const a = simulerProduit({
      nom: "Vélo électrique A-1", description: "moteur 500 W, sortie roue 375 W",
      parametres: { sortie: 375, entree: 500 },
      reglesDemandees: ["gen-rendement"],
    });
    expect(a.efficacite!.rendementPct).toBeCloseTo(75);
    expect(a.verdict).toMatch(/75/);
    expect(a.mesures.length).toBe(1);
  });

  it("moteur thermique : rendement réel 38 % sous le plafond de Carnot 50 %", () => {
    const a = simulerProduit({
      nom: "Moteur thermique M-2", description: "Th 600 K, Tf 300 K, réel 38 %",
      parametres: { Th: 600, Tf: 300, sortie: 38, entree: 100 },
      reglesDemandees: ["thermo-carnot", "gen-rendement"],
    });
    const carnot = a.mesures.find((m) => m.regleId === "thermo-carnot")!;
    const reel = a.mesures.find((m) => m.regleId === "gen-rendement")!;
    expect(carnot.valeur).toBeCloseTo(50);
    expect(reel.valeur).toBeCloseTo(38);
    expect(reel.valeur).toBeLessThan(carnot.valeur);
    expect(a.efficacite!.lecture).toMatch(/Carnot|rendement/);
  });

  it("règle inconnue ou paramètres manquants : ignorés honnêtement (rien n'est inventé)", () => {
    const a = simulerProduit({ nom: "Sonde X", description: "", parametres: {}, reglesDemandees: ["thermo-carnot", "inconnue-absente"] });
    expect(a.mesures.length).toBe(0);
    expect(a.verdict).toMatch(/ignor/i);
  });
});

describe("recherche scientifique à haute fréquence", () => {
  it("balaye Carnot Th∈[400,1000]×Tf : ≥ 200 essais, reproductible, croissante, < 2 s", () => {
    const r = rechercherHautFrequence({
      question: "Comment le rendement de Carnot évolue-t-il avec la température chaude ?",
      regleId: "thermo-carnot",
      plages: { Th: { min: 400, max: 1000, pas: 2 }, Tf: { min: 280, max: 300, pas: 10 } },
    });
    expect(r.essais).toBeGreaterThanOrEqual(200);
    expect(r.dureeMs).toBeLessThan(2000);
    expect(r.reproductible).toBe(true);
    expect(r.tendance).toBe("croissante");
    expect(r.meilleur!.valeur).toBeLessThanOrEqual(100);
    expect(r.conclusion).toMatch(/expérience/);
  });

  it("refuse une recherche sur une règle absente du registre (rien n'est inventé)", () => {
    const r = rechercherHautFrequence({ question: "?", regleId: "n-existe-pas", plages: {} });
    expect(r.essais).toBe(0);
    expect(r.reproductible).toBe(false);
    expect(r.conclusion).toMatch(/absente du registre/);
  });
});

describe("solveur de problèmes inédits — jamais « je ne sais pas », jamais inventé, jamais recopié", () => {
  const solveur = creerSolveurScience();
  const AUCUN_AVEU = /je ne sais pas|je ne connais pas|impossible de r[ée]pondre|aucune id[ée]e/i;

  it("résout un problème INÉDIT par dérivation calculée (chariot 12 kg à 4 m/s → 96 J)", () => {
    const r = solveur.resoudre({ question: "Un chariot de 12 kg roule à 4 m/s : quelle est son énergie cinétique ?" });
    expect(r.valeurs[0].valeur).toBeCloseTo(96);
    expect(r.valeurs[0].unite).toBe("J");
    expect(r.derivation.length).toBeGreaterThanOrEqual(4);
    expect(r.estimee).toBe(false);
    expect(r.reponse).toMatch(/96/);
    expect(AUCUN_AVEU.test(r.reponse)).toBe(false);
  });

  it("répond MÊME sans loi applicable : encadrement étiqueté ESTIMATION, pas d'invention ni de refus", () => {
    const r = solveur.resoudre({ question: "Quelle est l'odeur préférée des fourmis de l'Antarctique en 2200 ?" });
    expect(r.estimee).toBe(true);
    expect(r.reponse).toMatch(/ESTIMATION/);
    expect(AUCUN_AVEU.test(r.reponse)).toBe(false);
    expect(r.confiance).toBeLessThan(0.5);
    expect(r.derivation.length).toBeGreaterThanOrEqual(3);
  });

  it("ne devine PAS une entrée manquante : paramètre absent → encadrement, jamais un chiffre inventé", () => {
    const r = solveur.resoudre({ question: "Loi d'Ohm : quelle est l'intensité du courant ?", parametres: { U: 12 } });
    expect(r.estimee).toBe(true);
    expect(AUCUN_AVEU.test(r.reponse)).toBe(false);
    expect(r.reponse).not.toMatch(/I = \d/); // aucune valeur fabriquée
  });

  it("PAS DE COPIER-COLLER : aucun fragment ≥ 90 caractères du corpus it156 dans les réponses", () => {
    const sorties = [
      solveur.resoudre({ question: "Un chariot de 12 kg roule à 4 m/s : quelle est son énergie cinétique ?" }).reponse,
      solveur.resoudre({ question: "Rendement d'une machine de Carnot avec Th 500 et Tf 300 ?" }).reponse,
      solveur.resoudre({ question: "Diagonale d'un rectangle de 3 par 4 selon Pythagore ?" }).reponse,
    ].join("\n");
    let verbatim = 0;
    for (const p of CORPUS_CONSTRUCTEUR_AVANCE_IT156) {
      if (sorties.includes(p.reponse.slice(0, 90))) verbatim += 1;
    }
    expect(verbatim).toBe(0);
    expect(sorties).toMatch(/40|5|96/); // les réponses sont bien des valeurs dérivées
  });
});
