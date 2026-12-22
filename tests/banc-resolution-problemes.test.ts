/**
 * BANC RÉSOLUTION DE PROBLÈMES — gen3 utilise-t-il ses connaissances pour
 * déduire, ou recopie-t-il ?
 *
 * Protocole : un corpus de faits réels (X est Y, Y permet de Z, A contient
 * B, B permet de C, S utilise M, M produit P) est appris à la chaîne
 * d'extraction conceptuelle (la MÊME chaîne que le moteur en production :
 * extraireFaits). Les questions demandent des CONCLUSIONS qui n'existent
 * NULLE PART en verbatim dans le corpus — elles doivent être DÉDUITES
 * (transitivité est-est/est-permet, contient-permet, utilise-produit).
 * La garde anti-copier-coller est structurale : si la « conclusion » citée
 * existe déjà comme fait littéral du graphe, le banc échoue — une
 * conclusion résolue est une COMPOSITION des maillons appris.
 *
 * Calibrage (sonde 2026-12-22) : les formes verbales du corpus suivent le
 * contrat d'extraction (« permet de » = complément infinitif ; le sujet
 * grammatical est le nom le plus proche du verbe — « atelier » est classé
 * verbe par l'heuristique POS (fin -er), le banc utilise des sujets
 * nom-clairs : studio).
 */
import { expect, it } from "vitest";

import { extraireFaits, type PaireCorpus } from "@/lib/neural/construction/extraction-construction";
import { repondreParDeduction } from "@/lib/neural/construction/raisonneur-deductif";

const CORPUS_CHAINES: readonly PaireCorpus[] = [
  // Chaîne 1 : est → permet de
  { motif: "qu'est-ce que le générateur solaire", reponse: "Le générateur solaire est une installation.", theme: "chaines" },
  { motif: "que fait l'installation", reponse: "L'installation permet de produire l'électricité.", theme: "chaines" },
  // Chaîne 2 : contient → permet de
  { motif: "qu'est-ce que la bibliothèque", reponse: "La bibliothèque contient une salle numérique.", theme: "chaines" },
  { motif: "que fait la salle numérique", reponse: "La salle numérique permet de consulter des archives.", theme: "chaines" },
  // Chaîne 3 : utilise → produit
  { motif: "que fait le studio", reponse: "Le studio utilise des machines.", theme: "chaines" },
  { motif: "que font les machines", reponse: "Les machines produisent des pièces précises.", theme: "chaines" },
];

/** Clé de fait (sujet|relation|cible) — sert à la garde anti-copier-coller. */
const clesFaitsLitteraux = (graphe: ReturnType<typeof extraireFaits>): Set<string> =>
  new Set(graphe.faits.map((f) => `${f.sujet}|${f.relation}|${f.cible}`));

const CAS: ReadonlyArray<{ entite: string; attendu: string; relation: string }> = [
  { entite: "generateur", attendu: "produire", relation: "permet" },
  { entite: "bibliotheque", attendu: "archive", relation: "permet" },
  { entite: "studio", attendu: "piece", relation: "produit" },
];

it("résolution : les conclusions DÉDUITES n'existent pas en verbatim dans le graphe (garde anti-copier-coller)", () => {
  const graphe = extraireFaits(CORPUS_CHAINES);
  const litteraux = clesFaitsLitteraux(graphe);
  for (const cas of CAS) {
    const deduit = repondreParDeduction(cas.entite, graphe);
    expect(deduit, `déduction attendue pour ${cas.entite}`).not.toBeNull();
    expect(deduit!.relation).toBe(cas.relation);
    // LA GARDE : la conclusion doit être une COMPOSITION de la chaîne,
    // jamais un fait déjà littéral du graphe.
    expect(litteraux.has(`${deduit!.sujet}|${deduit!.relation}|${deduit!.cible}`)).toBe(false);
    expect(deduit!.chaine.length).toBeGreaterThanOrEqual(2);
    expect(deduit!.profondeur).toBeGreaterThanOrEqual(2);
  }
});

it("résolution : les chaînes citées sont traçables (chaque maillon est un fait réel du graphe)", () => {
  const graphe = extraireFaits(CORPUS_CHAINES);
  const litteraux = clesFaitsLitteraux(graphe);
  const reussis = CAS.filter((cas) => {
    const deduit = repondreParDeduction(cas.entite, graphe);
    if (!deduit) return false;
    return deduit.chaine.every((maillon) => litteraux.has(`${maillon.sujet}|${maillon.relation}|${maillon.cible}`));
  });
  const taux = reussis.length / CAS.length;
  console.log(
    "RESOLUTION-PROBLEMES:",
    JSON.stringify({ cas: CAS.length, chainesTracables: reussis.length, taux: +taux.toFixed(3) }),
  );
  // Chaque conclusion résolue doit être justifiable par une chaîne 100 %
  // ancrée dans les faits appris — sinon c'est de l'invention.
  expect(taux).toBe(1);
});

it("résolution : la cible déduite correspond à la fin de la chaîne (exactitude sémantique mesurée)", () => {
  const graphe = extraireFaits(CORPUS_CHAINES);
  const exacts = CAS.filter((cas) => {
    const deduit = repondreParDeduction(cas.entite, graphe);
    return deduit !== null && deduit.cible.includes(cas.attendu);
  });
  const taux = exacts.length / CAS.length;
  console.log(
    "RESOLUTION-EXACTITUDE:",
    JSON.stringify({ exacts: exacts.length, cas: CAS.length, taux: +taux.toFixed(3) }),
  );
  // La déduction doit atterrir sur la BONNE conclusion (pas seulement
  // « une » conclusion) — exactitude mesurée, jamais postulée.
  expect(taux).toBe(1);
});
