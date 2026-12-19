/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — ENTREPÔT DES TÂCHES (session 10).                */
/*                                                                     */
/* Persistance DURABLE par utilisateur via la mémoire R2 déjà utilisée  */
/* par le chat (lib/storage/user-data-store — le même stockage que les  */
/* conversations) : `users/{uid}/arriere-plan/taches/{taskId}.json` +    */
/* index d'idempotence `users/{uid}/arriere-plan/idem/{empreinte}.json`. */
/* Une tâche survit donc à un refresh, à une déconnexion et au restart  */
/* du serveur — condition du mandat (« si l'utilisateur actualise »).    */
/*                                                                     */
/* Garde-fous : machine à états verrouillée (TRANSITIONS_AUTORISEES),   */
/* plafond de tâches actives par utilisateur, ownership vérifié sur     */
/* chaque accès (la tâche d'un autre utilisateur est indiscernable     */
/* d'une absente — même convention que le dépôt chat).                  */
/* ------------------------------------------------------------------ */
import "server-only";

import { randomUUID } from "node:crypto";

import {
  listJson,
  readJsonIfExists,
  removeKey,
  userDir,
  userKey,
  writeJson,
} from "@/lib/storage/user-data-store";

import { hasherIdempotence } from "./signature";
import {
  DELAI_LOCATION_MS,
  TACHES_ACTIVES_MAX,
  TAILLE_QUESTION_MAX,
  TRANSITIONS_AUTORISEES,
  type EtatTache,
  type TacheArrierePlan,
} from "./types";

const PREFIXE_TACHES = ["arriere-plan", "taches"];
const PREFIXE_IDEM = ["arriere-plan", "idem"];
/** Compteur d'ordres d'envoi (session 12) : `compteur-sequence/valeur.json`. */
const PREFIXE_COMPTEUR = ["arriere-plan", "compteur-sequence"];

/** États ne comptant pas dans le plafond d'activité (terminaux). */
const ETATS_TERMINAUX: ReadonlySet<string> = new Set(["livree", "annulee", "echec"]);

function cleTache(uid: string, tacheId: string): string {
  return userKey(uid, ...PREFIXE_TACHES, `${tacheId}.json`);
}

function cleIdem(uid: string, idempotenceHash: string): string {
  return userKey(uid, ...PREFIXE_IDEM, `${idempotenceHash}.json`);
}

function cleCompteur(uid: string): string {
  return userKey(uid, ...PREFIXE_COMPTEUR, "valeur.json");
}

/**
 * PROCHAIN NUMÉRO D'ORDRE (session 12) : compteur monotone PAR UTILISATEUR.
 * Garde anti-repli : on repart jamais sous le max des séquences déjà
 * distribuées (un compteur périmé ne peut pas réattribuer un ordre déjà
 * tenu — la livraison FIFO reste correcte même après une restauration).
 */
export async function prochainSequence(uid: string): Promise<number> {
  let valeur = 0;
  const compteur = await readJsonIfExists<{ valeur: number }>(cleCompteur(uid));
  if (typeof compteur?.valeur === "number" && compteur.valeur > valeur) valeur = compteur.valeur;
  const existantes = await listJson<TacheArrierePlan>(userDir(uid, ...PREFIXE_TACHES), { limit: 500 }).catch(
    () => [] as TacheArrierePlan[],
  );
  for (const t of existantes) {
    if (typeof t.sequence === "number" && t.sequence > valeur) valeur = t.sequence;
  }
  const suivant = valeur + 1;
  await writeJson(cleCompteur(uid), { valeur: suivant }).catch(() => undefined);
  return suivant;
}

function transitionValide(de: EtatTache, vers: EtatTache): boolean {
  return TRANSITIONS_AUTORISEES[de]?.includes(vers) ?? false;
}

/** Écrit la tâche après vérification de transition (refus honnête sinon). */
async function ecrireTransition(
  uid: string,
  tache: TacheArrierePlan,
  vers: EtatTache,
  patch: Partial<TacheArrierePlan>,
  maintenant: Date,
): Promise<TacheArrierePlan | null> {
  if (!transitionValide(tache.etat, vers)) return null;
  const suivante: TacheArrierePlan = {
    ...tache,
    ...patch,
    etat: vers,
    updatedAt: maintenant.toISOString(),
  };
  await writeJson(cleTache(uid, tache.id), suivante).catch(() => undefined);
  return suivante;
}

export interface SoumissionTache {
  readonly uid: string;
  readonly conversationId: string;
  readonly question: string;
  readonly idempotenceKey: string;
}

export type ResultatSoumission =
  | { readonly ok: true; readonly tache: TacheArrierePlan; readonly dupliquee: boolean }
  | { readonly ok: false; readonly raison: string };

/** Soumet une tâche (idempotent : la même clé renvoie la tâche existante,
 *  jamais une seconde exécution). */
export async function soumettreTache(soumission: SoumissionTache): Promise<ResultatSoumission> {
  const { uid, conversationId, question, idempotenceKey } = soumission;
  if (!question.trim() || question.length > TAILLE_QUESTION_MAX) {
    return { ok: false, raison: "question_invalide" };
  }
  if (idempotenceKey.length < 8 || idempotenceKey.length > 128) {
    return { ok: false, raison: "idempotence_invalide" };
  }
  const empreinte = hasherIdempotence(idempotenceKey);
  const indexIdem = await readJsonIfExists<{ taskId: string }>(cleIdem(uid, empreinte));
  if (indexIdem) {
    const existante = await readJsonIfExists<TacheArrierePlan>(cleTache(uid, indexIdem.taskId));
    if (existante) return { ok: true, tache: existante, dupliquee: true };
  }
  // Plafond d'activité : compte les tâches non terminales de l'utilisateur.
  const existantes = await listJson<TacheArrierePlan>(userDir(uid, ...PREFIXE_TACHES), {
    limit: 500,
  }).catch(() => [] as TacheArrierePlan[]);
  const actives = existantes.filter((t) => !ETATS_TERMINAUX.has(t.etat)).length;
  if (actives >= TACHES_ACTIVES_MAX) {
    return { ok: false, raison: "plafond_taches" };
  }
  const maintenant = new Date();
  // NUMÉRO D'ORDRE D'ENVOI (session 12) : assigné À LA CRÉATION — c'est lui
  // qui garantit la livraison dans l'ordre des demandes (file d'orchestre).
  const sequence = await prochainSequence(uid);
  const tache: TacheArrierePlan = {
    id: randomUUID(),
    conversationId,
    question,
    idempotenceHash: empreinte,
    createdAt: maintenant.toISOString(),
    updatedAt: maintenant.toISOString(),
    // Le bail commence À LA SOUMISSION : si l'appareil ne claim jamais
    // (fermeture immédiate, offline), le repli VPS devient dû au délai.
    locationJusqua: new Date(maintenant.getTime() + DELAI_LOCATION_MS).toISOString(),
    etat: "en_attente_appareil",
    executeur: null,
    resultat: null,
    dureeMs: null,
    erreur: null,
    livreeA: null,
    sequence,
  };
  await writeJson(cleTache(uid, tache.id), tache);
  await writeJson(cleIdem(uid, empreinte), { taskId: tache.id });
  return { ok: true, tache, dupliquee: false };
}

/** Lit une tâche — ownership par construction (clé scopée par uid) ; une
 *  tâche inconnue OU d'un autre utilisateur renvoie null. */
export async function obtenirTache(uid: string, tacheId: string): Promise<TacheArrierePlan | null> {
  return readJsonIfExists<TacheArrierePlan>(cleTache(uid, tacheId));
}

/** Liste les tâches d'un utilisateur (optionnellement d'une conversation),
 *  la plus récente d'abord. */
export async function listerTaches(uid: string, conversationId?: string): Promise<TacheArrierePlan[]> {
  const taches = await listJson<TacheArrierePlan>(userDir(uid, ...PREFIXE_TACHES), {
    limit: 500,
  }).catch(() => [] as TacheArrierePlan[]);
  return taches
    .filter((t) => !conversationId || t.conversationId === conversationId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** L'appareil ouvre/renouvelle son BAIL : la tâche reste sous son contrôle
 *  (le VPS n'exécutera pas tant que le bail est vivant). */
export async function ouvrirOuRenouvelerBail(
  uid: string,
  tacheId: string,
  maintenant = new Date(),
): Promise<TacheArrierePlan | null> {
  const tache = await obtenirTache(uid, tacheId);
  if (!tache) return null;
  if (tache.etat !== "en_attente_appareil" && tache.etat !== "en_cours_appareil") return null;
  const echeance = new Date(maintenant.getTime() + DELAI_LOCATION_MS).toISOString();
  return ecrireTransition(uid, tache, "en_cours_appareil", { locationJusqua: echeance }, maintenant);
}

export interface TransitionTache {
  readonly vers: EtatTache;
  readonly patch?: Partial<Omit<TacheArrierePlan, "etat" | "updatedAt">>;
}

/** Applique une transition contrôlée (null si interdite ou tâche absente). */
export async function transitionnerTache(
  uid: string,
  tacheId: string,
  transition: TransitionTache,
  maintenant = new Date(),
): Promise<TacheArrierePlan | null> {
  const tache = await obtenirTache(uid, tacheId);
  if (!tache) return null;
  return ecrireTransition(uid, tache, transition.vers, transition.patch ?? {}, maintenant);
}

/** Supprime une tâche et son index d'idempotence (droit à l'oubli local). */
export async function supprimerTache(uid: string, tacheId: string): Promise<boolean> {
  const tache = await obtenirTache(uid, tacheId);
  if (!tache) return false;
  await removeKey(cleTache(uid, tacheId)).catch(() => undefined);
  await removeKey(cleIdem(uid, tache.idempotenceHash)).catch(() => undefined);
  return true;
}
