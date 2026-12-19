import { idAleatoire } from "./ids";
import type { Affirmation, Conflit, DocumentConnaissance, Source } from "./types";

/**
 * MOTEUR 4 — KNOWLEDGE VERIFICATION.
 *
 * Règles dur (non négociables, testées) :
 *  R1 — des COPIES d'une même source ne sont JAMAIS des confirmations
 *       indépendantes : la corroboration compte des HOSTS distincts
 *       (déduit des sources chargées depuis le store), pas des documents.
 *  R2 — une affirmation naïve ne dépasse JAMAIS « candidate » : sans au
 *       moins 2 sources indépendantes, elle ne quitte jamais candidate.
 *  R3 — un conflit (même sujet+prédicat, objets distincts) marque les
 *       deux affirmations « disputed » et enregistre un Conflit ouvert.
 *  R4 — la fraîcheur décroît avec l'âge du document et les signaux de
 *       péremption explicites ; en dessous du seuil → « outdated »
 *       (conservée, jamais supprimée silencieusement).
 *  R5 — rejet uniquement sur contradiction forte RÉSOLUE contre la
 *       affirmation (majorité d'hosts indépendants + fraîcheur) — jamais
 *       automatique sur une seule source.
 */

export const SEUIL_CORROBORATION = 2;
export const SEUIL_VERIFICATION = 3;
export const SEUIL_FRAICHEUR_OBSOLETE = 0.25;
export const ANNEE_MS = 365 * 24 * 3600 * 1000;

/** Hosts indépendants porteurs de l'affirmation (sources dédoublonnées). */
export async function hostsIndependants(
  affirmation: Affirmation,
  chargerSource: (id: string) => Promise<Source | null>,
): Promise<string[]> {
  const hosts = new Set<string>();
  for (const sourceId of affirmation.sources) {
    const source = await chargerSource(sourceId);
    if (source && !source.suspendue) hosts.add(source.host);
  }
  return [...hosts];
}

/** Score de confiance issu du nombre d'hosts indépendants + fiabilité. */
export function calculerConfiance(nbHosts: number, fiabiliteMoyenne: number): number {
  const base = Math.min(0.95, 0.25 + 0.18 * nbHosts);
  return Math.round(base * (0.6 + 0.4 * fiabiliteMoyenne) * 100) / 100;
}

/** Met à jour le statut selon les RÈGLES R1-R2 (après recensement d'hosts). */
export function statutApresCorroboration(nbHosts: number, conflitsOuverts: number): Affirmation["statut"] {
  if (conflitsOuverts > 0) return "disputed";
  if (nbHosts >= SEUIL_VERIFICATION) return "verified";
  if (nbHosts >= SEUIL_CORROBORATION) return "corroborated";
  return "candidate";
}

/** Détecte un conflit S+P identique, objet différent. */
export function détecterConflit(a: Affirmation, b: Affirmation): Conflit | null {
  if (a.id === b.id) return null;
  if (a.sujet !== b.sujet || a.predCat !== b.predCat) return null;
  if (a.objet === b.objet) return null;
  return {
    id: `cf_${a.id.slice(3)}_${b.id.slice(3)}`,
    affirmationA: a.id,
    affirmationB: b.id,
    nature: "objet_different",
    resolution: "ouverte",
    creeLe: new Date().toISOString(),
  };
}

/**
 * Fraîcheur d'une affirmation : décroissance temporelle × pénalités de
 * signaux de péremption trouvés dans le contexte du document porteur.
 */
export function évaluerFraîcheur(
  creeLe: string,
  publieLe: string | undefined,
  signauxPéremption: number,
  maintenant = Date.now(),
): number {
  const référence = publieLe ? Date.parse(publieLe) : Date.parse(creeLe);
  if (Number.isNaN(référence)) return 0.5;
  const âgeAns = Math.max(0, maintenant - référence) / ANNEE_MS;
  const temporel = Math.exp(-âgeAns / 3); // demi-vie ~2 ans
  const pénalité = Math.min(0.6, signauxPéremption * 0.2);
  return Math.max(0, Math.round(Math.max(0, temporel - pénalité) * 100) / 100);
}

export interface RapportVérification {
  affirmation: Affirmation;
  conflits: Conflit[];
  hosts: string[];
  décision: "candidate_maintenue" | "corroborée" | "vérifiée" | "disputed" | "outdated" | "inchangée";
}

/**
 * Vérifie une affirmation candidate contre le monde connu :
 *  - recense les hosts indépendants porteurs (R1) ;
 *  - cherche des conflits S+P (R3) parmi les affirmations existantes du
 *    même couple sujet/prédicat (fournies par l'appelant) ;
 *  - recalcule fraîcheur + statut (R2, R4) ;
 *  - ne REJETTE jamais automatiquement (R5) : la réjection est une
 *    décision de consolidation explicite.
 */
export async function vérifierAffirmation(
  affirmation: Affirmation,
  sœursPotentiellementContradictoires: Affirmation[],
  chargerSource: (id: string) => Promise<Source | null>,
  documentsConnus: Map<string, DocumentConnaissance>,
  fiabilites: Map<string, number> = new Map(),
  maintenant = Date.now(),
): Promise<RapportVérification> {
  const hosts = await hostsIndependants(affirmation, chargerSource);

  const conflits: Conflit[] = [];
  for (const sœur of sœursPotentiellementContradictoires) {
    const c = détecterConflit(affirmation, sœur);
    if (c) conflits.push(c);
  }

  // Signaux de péremption : le contexte contient-il des marqueurs explicites ?
  const signaux = /(obsolète|remplac[ée]e?|superseded|deprecated|d[ée]pass[ée]e?|n['’]est plus)/iu.test(affirmation.contexte) ? 1 : 0;
  const doc = documentsConnus.get(affirmation.sources[0] ?? "");
  const fraicheur = évaluerFraîcheur(affirmation.creeLe, doc?.publieLe, signaux, maintenant);

  const mise = { ...affirmation, fraicheur };
  if (fraicheur < SEUIL_FRAICHEUR_OBSOLETE) {
    mise.statut = "outdated";
    mise.obsolete = true;
    return { affirmation: mise, conflits, hosts, décision: "outdated" };
  }
  mise.scoreConfiance = calculerConfiance(hosts.length, fiabilitéMoyenne(affirmation.sources, fiabilites));
  mise.statut = statutApresCorroboration(hosts.length, conflits.length);

  let décision: RapportVérification["décision"] = "candidate_maintenue";
  if (conflits.length > 0) décision = "disputed";
  else if (mise.statut === "verified") décision = "vérifiée";
  else if (mise.statut === "corroborated") décision = "corroborée";

  return { affirmation: mise, conflits, hosts, décision };
}

/** Fiabilité moyenne des sources porteurs (bornée, tolérante aux erreurs). */
export function fiabilitéMoyenne(sourceIds: string[], fiabilitéParSource: Map<string, number>): number {
  if (sourceIds.length === 0) return 0.5;
  let somme = 0, n = 0;
  for (const id of sourceIds) {
    const f = fiabilitéParSource.get(id);
    if (typeof f === "number") { somme += f; n += 1; }
  }
  return n > 0 ? somme / n : 0.5;
}

/** Enregistre un événement de vérification (traçabilité). */
export function traçabilitéVérification(affirmationId: string, décision: string, hosts: number) {
  return {
    id: idAleatoire("ev"),
    type: `verification.${décision}`,
    cible: affirmationId,
    detail: { hosts },
    horodatage: new Date().toISOString(),
  };
}
