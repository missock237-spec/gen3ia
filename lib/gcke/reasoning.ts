import { idConcept, normaliserTerme } from "./ids";
import type { Affirmation, Relation } from "./types";

/**
 * MOTEUR 7 — COGNITIVE REASONING.
 *
 * Raisonnement multi-étapes DÉTERMINISTE sur le graphe de concepts :
 *  - chaînage avant borné : conceptId → relations → concepts voisins → …,
 *    en citant chaque affirmation traversée (traçabilité complète) ;
 *  - conscience des contradictions : les affirmations « disputed »
 *    peuvent être traversées mais sont FLAGGUÉES dans la réponse ;
 *  - incertitude composée : produit des scores de confiance des maillons
 *    (jamais masqué — une conclusion incertaine se présente comme telle) ;
 *  - analyse causale : parcours des relations `cause` en profondeur bornée.
 *
 * Le raisonnement ne CRÉE aucun fait : il COMPOSE des faits vérifiés et
 * expose les preuves. La synthèse linguistique reste du ressort des
 * agents Gen3ia (moteurs de langage) qui consomment ces chaînes.
 */

export interface ÉtapeRaisonnement {
  affirmationId: string;
  sujet: string;
  prédicat: string;
  objet: string;
  confiance: number;
  statut: Affirmation["statut"];
  disputée: boolean;
}

export interface RésultatRaisonnement {
  conclusion: string;
  étapes: ÉtapeRaisonnement[];
  confianceComposée: number;
  incertitudes: string[];
  traçabilité: string[];
}

/** Charge les affirmations citées par une relation, hors obsolètes. */
async function affirmationsDeRelation(store: { affirmation(id: string): Promise<Affirmation | null> }, r: Relation): Promise<Affirmation[]> {
  const sorties: Affirmation[] = [];
  for (const id of r.affirmationIds.slice(0, 2)) {
    const a = await store.affirmation(id);
    if (a && !a.obsolete) sorties.push(a);
  }
  return sorties;
}

/**
 * Chaînage avant sur le GRAPHE DE CONCEPTS : trouve un chemin factuel de
 * maxProfondeur sauts depuis le concept du terme de départ jusqu'au
 * concept cible (ou la conclusion la plus profonde explorée si pas de cible).
 */
export async function raisonner(
  store: {
    relationsDe(sujetId: string): Promise<Relation[]>;
    rechercher<T>(nom: "relations", champ: string, valeur: unknown, limite?: number): Promise<T[]>;
    affirmation(id: string): Promise<Affirmation | null>;
  },
  termeDépart: string,
  termeArrivée?: string,
  maxProfondeur = 3,
  nœudsMax = 60,
): Promise<RésultatRaisonnement> {
  const départId = idConcept(normaliserTerme(termeDépart));
  const cibleId = termeArrivée ? idConcept(normaliserTerme(termeArrivée)) : null;

  interface Nœud {
    conceptId: string;
    étape: ÉtapeRaisonnement | null;
    parent: Nœud | null;
  }

  const racine: Nœud = { conceptId: départId, étape: null, parent: null };
  const file: Nœud[] = [racine];
  const parents = new Map<string, Nœud>([[départId, racine]]);
  let visites = 0;
  let butTrouvé: Nœud | null = null;
  let plusProfond: Nœud | null = racine;

  while (file.length > 0 && visites < nœudsMax) {
    const nœud = file.shift()!;
    visites += 1;
    const profondeur = ((): number => {
      let d = 0, c: Nœud | null = nœud;
      while ((c = c.parent)) d += 1;
      return d;
    })();
    if (cibleId && nœud.conceptId === cibleId && nœud.parent) {
      butTrouvé = nœud;
      break;
    }
    if (profondeur >= maxProfondeur) continue;

    const relations = await store.relationsDe(nœud.conceptId);
    for (const r of relations.slice(0, 12)) {
      if (parents.has(r.objetId)) continue;
      for (const a of await affirmationsDeRelation(store, r)) {
        const enfant: Nœud = {
          conceptId: r.objetId,
          parent: nœud,
          étape: {
            affirmationId: a.id,
            sujet: a.sujet,
            prédicat: a.predCat,
            objet: a.objet,
            confiance: a.scoreConfiance,
            statut: a.statut,
            disputée: a.statut === "disputed",
          },
        };
        parents.set(r.objetId, enfant);
        plusProfond = enfant;
        if (cibleId && r.objetId === cibleId) {
          butTrouvé = enfant;
          break;
        }
        file.push(enfant);
      }
      if (butTrouvé) break;
    }
    if (butTrouvé) break;
  }

  const feuille = butTrouvé ?? plusProfond ?? racine;
  const chaîne: Nœud[] = [];
  let curseur: Nœud | null = feuille;
  while (curseur && curseur.parent) { chaîne.unshift(curseur); curseur = curseur.parent; }

  const étapes = chaîne.map((n) => n.étape!).filter(Boolean);
  const confiance = étapes.length > 0
    ? étapes.reduce((acc, e) => acc * Math.max(0.05, e.confiance), 1)
    : 0;
  const incertitudes: string[] = [];
  if (étapes.some((e) => e.disputée)) incertitudes.push("une étape du raisonnement traverse une affirmation CONTESTÉE (disputed) — conclusion à considérer avec prudence");
  if (étapes.some((e) => e.statut === "candidate")) incertitudes.push("une étape repose sur une affirmation encore candidate (non corroborée par 2 sources indépendantes)");
  if (étapes.length === 0) incertitudes.push("aucune relation connue depuis ce terme — preuves insuffisantes");

  const texte = étapes.length === 0
    ? "Preuves insuffisantes pour raisonner sur ce terme."
    : `Chaîne : ${étapes.map((e) => `${e.sujet} --${e.prédicat}--> ${e.objet}`).join(" ; ")}`;

  return {
    conclusion: texte,
    étapes,
    confianceComposée: Math.round(confiance * 100) / 100,
    incertitudes,
    traçabilité: étapes.filter((e) => e.affirmationId).map((e) => e.affirmationId),
  };
}

/** Analyse causale : chaîne de causes depuis un terme (relations `cause`). */
export async function chaîneCausale(
  store: Parameters<typeof raisonner>[0],
  terme: string,
  profondeurMax = 4,
): Promise<RésultatRaisonnement> {
  const résultat = await raisonner(store, terme, undefined, profondeurMax, 40);
  const étapesCausales = résultat.étapes.filter((e) => e.prédicat === "cause");
  return {
    ...résultat,
    étapes: étapesCausales,
    conclusion: étapesCausales.length > 0
      ? `Chaîne causale : ${étapesCausales.map((e) => `${e.sujet} cause ${e.objet}`).join(" ; ")}`
      : "Aucune relation causale connue pour ce terme.",
    incertitudes: [...résultat.incertitudes, ...(étapesCausales.length < résultat.étapes.length && étapesCausales.length > 0 ? ["les étapes non causales ont été filtrées"] : [])],
  };
}
