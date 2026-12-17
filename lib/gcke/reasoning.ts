import { normaliserTerme } from "./ids";
import type { Affirmation, Relation } from "./types";

/**
 * MOTEUR 7 — COGNITIVE REASONING.
 *
 * Raisonnement multi-étapes DÉTERMINISTE sur le graphe de connaissances :
 *  - chaînage avant borné : sujet → relations → nouveaux sujets → …,
 *    en citant chaque affirmation traversée (traçabilité complète) ;
 *  - conscience des contradictions : les affirnmations « disputed »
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

/** Charge les affirmations citées par une relation, filtrées par statut. */
async function affirmationsDeRelation(store: { affirmation(id: string): Promise<Affirmation | null> }, r: Relation): Promise<Affirmation[]> {
  const sorties: Affirmation[] = [];
  for (const id of r.affirmationIds.slice(0, 2)) {
    const a = await store.affirmation(id);
    if (a && !a.obsolete) sorties.push(a);
  }
  return sorties;
}

/**
 * Chaînage avant : trouve un chemin factuel de maxProfondeur sauts entre
 * le terme de départ et, éventuellement, le terme d'arrivée.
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
  const départ = normaliserTerme(termeDépart);
  const cible = termeArrivée ? normaliserTerme(termeArrivée) : null;

  interface Nœud {
    sujet: string;
    étape: ÉtapeRaisonnement;
    parent: Nœud | null;
    profondeur: number;
  }

  const racine: Nœud = {
    sujet: départ,
    étape: { affirmationId: "", sujet: départ, prédicat: "", objet: "", confiance: 1, statut: "verified", disputée: false },
    parent: null,
    profondeur: 0,
  };
  const file: Nœud[] = [racine];
  let visites = 0;
  const conclusion: Nœud | null = null;
  let butTrouvé: Nœud | null = null;

  while (file.length > 0 && visites < nœudsMax) {
    const nœud = file.shift()!;
    visites += 1;
    if (cible && nœud.sujet === cible && nœud.parent) {
      butTrouvé = nœud;
      break;
    }
    if (nœud.profondeur >= maxProfondeur) continue;

    const relations = await store.relationsDe(nœud.sujet);
    for (const r of relations.slice(0, 12)) {
      for (const a of await affirmationsDeRelation(store, r)) {
        const étape: ÉtapeRaisonnement = {
          affirmationId: a.id,
          sujet: a.sujet,
          prédicat: a.predCat,
          objet: a.objet,
          confiance: a.scoreConfiance,
          statut: a.statut,
          disputée: a.statut === "disputed",
        };
        const enfant: Nœud = {
          sujet: a.objet,
          étape,
          parent: nœud,
          profondeur: nœud.profondeur + 1,
        };
        if (cible) {
          if (a.objet === cible) { butTrouvé = enfant; break; }
        } else if (nœud.profondeur + 1 === maxProfondeur) {
          butTrouvé ??= enfant; // sans but : conclusion au plus profond exploré
        }
        file.push(enfant);
      }
      if (butTrouvé) break;
    }
    if (butTrouvé) break;
  }

  const feuille = butTrouvé ?? file[file.length - 1] ?? racine;
  const chaîne: Nœud[] = [];
  let curseur: Nœud | null = feuille;
  while (curseur && curseur.parent) { chaîne.unshift(curseur); curseur = curseur.parent; }

  const étapes = chaîne.map((n) => n.étape);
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
    incertitudes: [...résultat.incertitudes, ...(étapesCausales.length < résultat.étapes.length ? ["les étapes non causales ont été filtrées"] : [])],
  };
}
