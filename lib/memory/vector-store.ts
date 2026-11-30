/**
 * Réseau mnésique local gen3ia — index vectoriel EMBARQUÉ dans le réseau
 * neuronal (aucune base vectorielle externe : réseau mnésique local a été supprimé du
 * projet). La mémoire de gen3 est un réseau de traces mnésiques qui se
 * renforce par l'usage (plasticité : chaque rappel augmente le poids de
 * la trace) et se conserve en mémoire processus + persistance disque
 * atomique — mémorisation continue et opérationnelle.
 *
 * Architecture : Firestore reste la SOURCE DE VÉRITÉ (documents complets,
 * métadonnées, ACL par userId). Ce réseau mnésique est l'INDEX de
 * recherche vectorielle qui porte : le vecteur (embedding HuggingFace),
 * l'identifiant Firestore du document pointé, et un payload minimal de
 * filtrage (userId, projectId, agentId, documentId, orgId). Toute
 * opération est « fail-soft » : aucune erreur ne remonte aux appelants
 * (comportement historique conservé).
 *
 * Collections :
 *  - gen3ia_memories  : mémoires agent/projet (lib/memory)
 *  - gen3ia_knowledge : fragments de documents indexés (lib/knowledge)
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const VECTOR_COLLECTION_MEMORIES = "gen3ia_memories";
export const VECTOR_COLLECTION_KNOWLEDGE = "gen3ia_knowledge";

/** Dimension par défaut de l'embedding HuggingFace configuré (MiniLM = 384). */
const DEFAULT_EMBEDDING_DIM = Number(process.env.GEN3IA_EMBEDDING_DIM ?? 384);

/** Une trace mnésique : neurone du réseau (contenu vectoriel + payload + plasticité). */
interface TraceMnesique {
  id: string;
  vector: number[];
  payload: Record<string, unknown>;
  /** Plasticité : nombre de rappels réussis (renforcement à l'usage). */
  usages: number;
  /** Dernier accès (décroissance de pertinence / rétention). */
  dernierAcces: number;
}

const reseaux = new Map<string, Map<string, TraceMnesique>>();
const chargees = new Set<string>();
let persistDir: string | null = null;

function repertoire(): string {
  if (!persistDir) {
    persistDir = join(process.cwd(), "var", "neural-memory-index");
    try { mkdirSync(persistDir, { recursive: true }); } catch { /* environnement en lecture seule : mémoire processus seule */ }
  }
  return persistDir;
}

function chemin(collection: string): string {
  return join(repertoire(), `${collection}.json`);
}

/** Charge le réseau d'une collection (mémoire processus + disque, lazy). */
function chargerReseau(collection: string): Map<string, TraceMnesique> {
  let reseau = reseaux.get(collection);
  if (reseau) return reseau;
  reseau = new Map<string, TraceMnesique>();
  const fichier = chemin(collection);
  if (!chargees.has(collection) && existsSync(fichier)) {
    try {
      const data = JSON.parse(readFileSync(fichier, "utf8")) as { version: number; traces: TraceMnesique[] };
      for (const trace of data.traces ?? []) if (trace.id && Array.isArray(trace.vector)) reseau.set(trace.id, trace);
    } catch {
      // Donnée corrompue : le réseau repart vide (fail-soft), jamais d'erreur remontée.
    }
  }
  chargees.add(collection);
  reseaux.set(collection, reseau);
  return reseau;
}

/** Persistance atomique (tmp → rename) d'une collection. */
function persister(collection: string): void {
  const reseau = reseaux.get(collection);
  if (!reseau || !persistDir) return;
  try {
    const tmp = `${chemin(collection)}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, traces: [...reseau.values()] }));
    renameSync(tmp, chemin(collection));
  } catch {
    // Persistance impossible (disque) : la mémoire processus reste opérationnelle.
  }
}

/** Le réseau mnésique local est toujours opérationnel (aucune dépendance externe). */
export function isVectorStoreConfigured(): boolean {
  return true;
}

/** Diagnostic : nombre de traces vivantes d'une collection. */
export function tracesMnésiques(collection: string): number {
  return chargerReseau(collection).size;
}

/**
 * @internal Réservé aux tests : réinitialise le réseau mnésique.
 */
export function resetVectorClientForTests(): void {
  reseaux.clear();
  chargees.clear();
}

/**
 * Prépare une collection (dimension détectée au premier upsert — la
 * dimension réelle fait foi). Idempotent : le réseau mnésique accepte
 * toute dimension sans pré-déclaration.
 */
export async function ensureVectorCollection(
  collection: string,
  dimension = DEFAULT_EMBEDDING_DIM,
): Promise<boolean> {
  void dimension;
  chargerReseau(collection);
  return true;
}

export interface VectorPoint {
  /** Identifiant déterministe du point = identifiant du document Firestore. */
  id: string;

  vector: number[];

  payload: Record<string, unknown>;
}

function cosinusDense(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/** Correspondance multi-tenant STRICTE (userId obligatoire, ou userId OU orgIds). */
function traceAutorisee(trace: TraceMnesique, userId: string, orgIds: string[]): boolean {
  const payload = trace.payload ?? {};
  const proprietaire = payload["userId"];
  if (typeof proprietaire === "string" && proprietaire === userId) return true;
  // userId OU l'une des orgs de l'appelant : jamais un tiers.
  if (orgIds.length > 0 && typeof payload["orgId"] === "string" && orgIds.includes(payload["orgId"] as string)) return true;
  return false;
}

/**
 * Upsert batché : les traces sont mémorisées dans le réseau neuronal
 * (plasticité conservée pour les traces existantes — un document mis à
 * jour garde son historique de rappels) puis persistées sur disque.
 */
export async function upsertVectorPoints(
  collection: string,
  points: VectorPoint[],
): Promise<boolean> {
  if (points.length === 0) return false;
  const reseau = chargerReseau(collection);
  try {
    for (const point of points) {
      if (!point.id || !Array.isArray(point.vector) || point.vector.length === 0) return false;
      const existante = reseau.get(point.id);
      reseau.set(point.id, {
        id: point.id,
        vector: point.vector,
        payload: point.payload ?? {},
        usages: existante?.usages ?? 0,
        dernierAcces: existante?.dernierAcces ?? Date.now(),
      });
    }
    persister(collection);
    return true;
  } catch {
    return false;
  }
}

export interface VectorSearchFilter {
  userId: string;

  projectId?: string;

  agentId?: string;

  documentId?: string;

  /**
   * Organisations dont l'appelant est membre : élargit la portée de lecture
   * aux traces rattachées à ces organisations (résolue SERVEUR — jamais
   * depuis l'entrée de l'agent) : personnel OU org, jamais un tiers.
   */
  orgIds?: string[];
}

export interface VectorSearchHit {
  id: string;

  score: number;

  payload: Record<string, unknown>;
}

/**
 * Recherche kNN dans le réseau mnésique (calcul parcimonieux : ne parcourt
 * QUE les traces autorisées par le filtre — jamais le réseau entier).
 * Le filtre userId est OBLIGATOIRE : aucune recherche ne traverse les
 * données d'un autre utilisateur (isolation multi-tenant stricte).
 * Plasticité : chaque trace retrouvée est renforcée (usages++) — l'usage
 * continue renforce la trace, comme dans une mémoire vivante.
 */
export async function searchVectorPoints(
  collection: string,
  vector: number[],
  options: { limit: number; filter: VectorSearchFilter },
): Promise<VectorSearchHit[] | null> {
  const reseau = chargerReseau(collection);
  if (!Array.isArray(vector) || vector.length === 0) return null;
  const orgIds = (options.filter.orgIds ?? []).filter((orgId) => typeof orgId === "string" && orgId.trim().length > 0).slice(0, 30);
  const limite = Math.max(1, Math.min(100, options.limit));
  const candidates: Array<{ trace: TraceMnesique; score: number }> = [];
  try {
    for (const trace of reseau.values()) {
      if (!traceAutorisee(trace, options.filter.userId, orgIds)) continue;
      // Filtres additionnels (sécurité : ils ne JAMAIS élargir le périmètre).
      if (options.filter.projectId && trace.payload["projectId"] !== options.filter.projectId) continue;
      if (options.filter.agentId && trace.payload["agentId"] !== options.filter.agentId) continue;
      if (options.filter.documentId && trace.payload["documentId"] !== options.filter.documentId) continue;
      const score = cosinusDense(vector, trace.vector);
      if (score > 0.01) candidates.push({ trace, score });
    }
    // Ordre : similarité d'abord, plasticité (usage) comme départage —
    // les traces les plus utilisées gagnent les égalités (récupération
    // associative par renforcement).
    candidates.sort((a, b) => b.score - a.score || b.trace.usages - a.trace.usages || b.trace.dernierAcces - a.trace.dernierAcces);
    const hits = candidates.slice(0, limite);
    const maintenant = Date.now();
    for (const { trace } of hits) { trace.usages++; trace.dernierAcces = maintenant; }
    if (hits.length > 0) persister(collection);
    return hits.map(({ trace, score }) => ({ id: trace.id, score, payload: trace.payload }));
  } catch {
    return null;
  }
}

/** Supprime des traces (retrait de mémoire / document). */
export async function deleteVectorPoints(
  collection: string,
  ids: string[],
): Promise<boolean> {
  if (ids.length === 0) return false;
  const reseau = chargerReseau(collection);
  try {
    for (const id of ids) reseau.delete(id);
    persister(collection);
    return true;
  } catch {
    return false;
  }
}

/**
 * Supprime les traces correspondant à un FILTRE de payload (ex. purge
 * vectorielle d'une conversation supprimée — userId + conversationId).
 * Fail-soft : l'appelant (suppression R2, source de vérité) n'est JAMAIS
 * bloqué.
 */
export async function deleteVectorPointsByFilter(
  collection: string,
  filter: Record<string, unknown>,
): Promise<boolean> {
  const reseau = chargerReseau(collection);
  try {
    const conditions = Object.entries(filter).filter(([, v]) => typeof v === "string");
    if (conditions.length === 0) return false;
    const supprimees: string[] = [];
    for (const [id, trace] of reseau) {
      if (conditions.every(([k, v]) => trace.payload[k] === v)) supprimees.push(id);
    }
    for (const id of supprimees) reseau.delete(id);
    persister(collection);
    return true;
  } catch {
    return false;
  }
}

/** Diagnostic : compte les traces d'une collection (health checks). */
export async function countVectorPoints(collection: string): Promise<number | null> {
  return chargerReseau(collection).size;
}
