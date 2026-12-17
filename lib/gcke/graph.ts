import { idConcept, idRelation, normaliserTerme } from "./ids";
import type { Affirmation, Concept, Relation } from "./types";

/**
 * MOTEUR 5 — UNIVERSAL KNOWLEDGE GRAPH.
 *
 * Graphe de concepts (nœuds) reliés par des relations typées dérivées des
 * affirmations. Stocké dans r2fs (collections gcke_concepts / gcke_relations)
 * — le chemin PostgreSQL/AGE ou Neo4j est documenté dans docs/gcke/ mais
 * PAS préinstallé (VPS 2 Go : pas de service graph lourd par défaut).
 *
 * Fonctions : consolidation (nœud canonique + alias), voisinage, chemins
 * bornés (BFS), détection de relations candidates par co-occurrence dans
 * une même affirmation à prédicat relationnel.
 */

export async function assurerConcept(
  store: {
    concept(id: string): Promise<Concept | null>;
    enregistrerConcept(c: Concept): Promise<void>;
  },
  terme: string,
  domaine?: string,
  embedding?: number[],
): Promise<Concept> {
  const canonique = normaliserTerme(terme);
  const id = idConcept(canonique);
  const existant = await store.concept(id);
  if (existant) {
    const alias = existant.alias.includes(canonique) ? existant.alias : [...existant.alias, canonique].slice(0, 20);
    const domaines = domaine && !existant.domaines.includes(domaine) ? [...existant.domaines, domaine].slice(0, 8) : existant.domaines;
    const maj: Concept = { ...existant, alias, domaines };
    if (JSON.stringify(maj) !== JSON.stringify(existant)) await store.enregistrerConcept(maj);
    return maj;
  }
  const nouveau: Concept = {
    id,
    canonique,
    alias: [canonique],
    domaines: domaine ? [domaine] : [],
    nbLiens: 0,
    embedding,
  };
  await store.enregistrerConcept(nouveau);
  return nouveau;
}

/** Crée/mise à jour une relation graphe dérivée d'une affirmation. */
export async function connecterAffirmation(
  store: {
    relation(id: string): Promise<Relation | null>;
    enregistrerRelation(r: Relation): Promise<void>;
    concept(id: string): Promise<Concept | null>;
    enregistrerConcept(c: Concept): Promise<void>;
  },
  affirmation: Affirmation,
  sujetId: string,
  objetId: string,
): Promise<Relation> {
  const id = idRelation(sujetId, affirmation.predCat, objetId);
  const existante = await store.relation(id);
  const maintenant = new Date().toISOString();
  if (existante) {
    const liée = existante.affirmationIds.includes(affirmation.id)
      ? existante
      : { ...existante, affirmationIds: [...existante.affirmationIds, affirmation.id] };
    const maj = { ...liée, poids: liée.poids + 1 };
    await store.enregistrerRelation(maj);
    return maj;
  }
  const relation: Relation = {
    id,
    sujetId,
    objetId,
    type: affirmation.predCat,
    affirmationIds: [affirmation.id],
    poids: 1,
    historique: [],
    creeLe: maintenant,
  };
  await store.enregistrerRelation(relation);
  for (const cid of [sujetId, objetId]) {
    const c = await store.concept(cid);
    if (c) await store.enregistrerConcept({ ...c, nbLiens: c.nbLiens + 1 });
  }
  return relation;
}

export interface Voisin {
  conceptId: string;
  type: string;
  poids: number;
  direction: "sortant" | "entrant";
}

/** Voisinage direct d'un concept (sortant + entrant via requêtes indexées). */
export async function voisinage(
  store: {
    relationsDe(sujetId: string): Promise<Relation[]>;
    rechercher<T>(nom: "relations", champ: string, valeur: unknown, limite?: number): Promise<T[]>;
  },
  conceptId: string,
): Promise<Voisin[]> {
  const voisins: Voisin[] = [];
  for (const r of await store.relationsDe(conceptId)) {
    voisins.push({ conceptId: r.objetId, type: r.type, poids: r.poids, direction: "sortant" });
  }
  const entrantes = await store.rechercher<Relation>("relations", "objetId", conceptId, 100);
  for (const r of entrantes) {
    voisins.push({ conceptId: r.sujetId, type: r.type, poids: r.poids, direction: "entrant" });
  }
  return voisins;
}

/** Chemin le plus court (BFS borné en profondeur et en volume — anti-explosion). */
export async function cheminEntre(
  store: Parameters<typeof voisinage>[0],
  départId: string,
  arrivéeId: string,
  profondeurMax = 3,
  nœudsMax = 200,
): Promise<string[]> {
  if (départId === arrivéeId) return [départId];
  const parents = new Map<string, string>([[départId, ""]]);
  const file: string[] = [départId];
  let visites = 0;
  let profondeur = 0;
  let frontière = 1;
  while (file.length > 0 && profondeur < profondeurMax && visites < nœudsMax) {
    const courant = file.shift()!;
    visites += 1;
    frontière -= 1;
    for (const v of await voisinage(store, courant)) {
      if (parents.has(v.conceptId)) continue;
      parents.set(v.conceptId, courant);
      if (v.conceptId === arrivéeId) {
        const chemin: string[] = [];
        let curseur: string = arrivéeId;
        while (curseur !== "") { chemin.unshift(curseur); curseur = parents.get(curseur) ?? ""; }
        return chemin;
      }
      file.push(v.conceptId);
    }
    if (frontière === 0) { profondeur += 1; frontière = file.length; }
  }
  return [];
}

/** Relations candidates : concepts co-occurrents dans une même affirmation composée. */
export function relationsCandidates(
  affirmations: Affirmation[],
  existantes: Set<string>,
): Array<{ sujetId: string; objetId: string; suggestion: string }> {
  const compteur = new Map<string, number>();
  for (const a of affirmations) {
    const s = normaliserTerme(a.sujet);
    const o = normaliserTerme(a.objet);
    if (s === o) continue;
    const cle = `${s}→${o}`;
    compteur.set(cle, (compteur.get(cle) ?? 0) + 1);
  }
  const suggestions: Array<{ sujetId: string; objetId: string; suggestion: string }> = [];
  for (const [cle, n] of compteur.entries()) {
    if (n < 2) continue; // co-occurrence répétée seulement
    const [s, o] = cle.split("→");
    if (existantes.has(cle)) continue;
    suggestions.push({ sujetId: s, objetId: o, suggestion: `co-occurrence (${n} affirmations) — liaison à examiner` });
  }
  return suggestions.slice(0, 50);
}
