import {
  adminDb,
} from "@/lib/firebase/admin";

import {
  createMemoryEmbedding,
} from "@/lib/memory/embeddings";

import {
  cosineSimilarity,
} from "@/lib/memory/similarity";

import {
  VECTOR_COLLECTION_KNOWLEDGE,
  isVectorStoreConfigured,
  searchVectorPoints,
} from "@/lib/memory/vector-store";

import {
  CORPUS_USER_ID,
} from "@/lib/pipeline/corpus";

import {
  fusionRRF,
  poolPourHybride,
} from "./hybrid-search";

/**
 * Plafond du repli Firestore quand réseau mnésique local n'est PAS configuré (chemin
 * récurrent, pas un incident) : 100 fragments AU TOTAL, répartis entre les
 * portées (personnel + organisations). L'ancien plafond (500 par portée,
 * jusqu'à 1 000+ lectures par recherche) n'est conservé que pour le repli
 * sur ERREUR réseau mnésique local transitoire — résilience maximale quand le chemin
 * rapide devait fonctionner.
 */
const FALLBACK_TOTAL_LIMIT = 100;
const FALLBACK_ERROR_LIMIT = 500;

/**
 * CORPUS GLOBAL (auto-apprentissage) — kill-switch opérationnel : mettre
 * PIPELINE_CORPUS_OFF=1 pour exclure le corpus de scraping de toutes les
 * recherches (aucun redéploiement requis, lu à chaque recherche).
 */
export function isCorpusEnabled(): boolean {
  const flag = process.env.PIPELINE_CORPUS_OFF?.trim().toLowerCase();
  return flag !== "1" && flag !== "true";
}

/**
 * Fusionne les fragments du corpus global aux résultats du périmètre
 * utilisateur : dédupliqués par id réseau mnésique local, triés par score, plafonnés à
 * la même limite. Fail-soft TOTAL : tout incident corpus (réseau mnésique local en
 * erreur, filtre refusé) est silencieusement ignoré — la recherche
 * utilisateur ne peut JAMAIS échouer à cause du corpus.
 */
export async function fusionnerCorpusGlobal(
  hits: Array<{ id: string; payload: Record<string, unknown>; score: number }>,
  queryEmbedding: number[],
  limit: number,
): Promise<Array<{ id: string; payload: Record<string, unknown>; score: number }>> {
  if (!isCorpusEnabled()) return hits;
  try {
    const corpusHits = await searchVectorPoints(
      VECTOR_COLLECTION_KNOWLEDGE,
      queryEmbedding,
      {
        limit,
        // Périmètre global : userId corpus SANS projectId (tout le corpus).
        filter: { userId: CORPUS_USER_ID, projectId: "", orgIds: [] },
      },
    );
    // null = « pas de réponse » (réseau mnésique local indisponible) : fail-soft.
    if (!corpusHits || corpusHits.length === 0) return hits;
    const vus = new Set(hits.map((hit) => hit.id));
    const fusion = [...hits];
    for (const hit of corpusHits) {
      if (vus.has(hit.id)) continue;
      vus.add(hit.id);
      fusion.push(hit);
    }
    return fusion.sort((a, b) => b.score - a.score).slice(0, limit);
  } catch {
    // Fail-soft : corpus indisponible = recherche utilisateur intacte.
    return hits;
  }
}

export interface KnowledgeSearchResult {
  id: string;

  documentId: string;

  text: string;

  chunkIndex: number;

  score: number;
}

/**
 * Recherche dans la base de connaissances.
 *
 * Chemin rapide (réseau mnésique local configuré) : kNN filtré userId + projectId, texte
 * du fragment repris du payload (identique au Firestore : écrit ensemble).
 *
 * Chemin de repli (réseau mnésique local non configuré OU en erreur uniquement) : parcours
 * Firestore + cosinus en mémoire. Si réseau mnésique local a répondu (même 0 hit), le
 * résultat est légitime — AUCUN repli (l'ancien comportement scannait la
 * base Firestore dès 0 hit, même avec réseau mnésique local sain : quota brûlé pour rien).
 */
/**
 * Périmètre de recherche d'un utilisateur : ses organisations membres
 * (index user→org, résolu SERVEUR). Les appelants (outil agent, moteur de
 * conversation, builder de contexte) le passent tel quel à searchKnowledge
 * — aucun identifiant d'org n'est jamais accepté depuis l'entrée de l'agent.
 */
export async function resolveKnowledgeScope(
  userId: string,
): Promise<string[]> {
  const { listUserOrgIds } = await import("@/lib/tenants/resource-access");
  return listUserOrgIds(userId);
}

export async function searchKnowledge(
  userId: string,
  projectId: string,
  query: string,
  limit = 8,
  orgIds: string[] = [],
): Promise<KnowledgeSearchResult[]> {
  const queryEmbedding =
    await createMemoryEmbedding(
      query,
    );

  // réseau mnésique local configuré ? Sinon pas d'appel vectoriel du tout (le client
  // répondrait null) — et surtout : null = « pas de réponse » (non
  // configuré OU erreur), [] = « réponse légitime sans hit ».
  // FENÊTRE ÉLARGIE (pool ×5) : le rerank hybride BM25+RRF a besoin de
  // candidats pour remonter les termes rares — on rappelle plus large puis
  // on rend le top `limit` fusionné.
  const indexMnésiquePrêt = isVectorStoreConfigured();
  const pool = poolPourHybride(limit);
  const hits = indexMnésiquePrêt
    ? await searchVectorPoints(
        VECTOR_COLLECTION_KNOWLEDGE,
        queryEmbedding,
        {
          limit: pool,
          filter: { userId, projectId, orgIds },
        },
      )
    : null;

  if (hits) {
    // réseau mnésique local a RÉPONDU : 0 hit est un résultat légitime (index vide pour ce
    // périmètre) — aucun repli Firestore, la réponse est retournée telle
    // quelle (économie de quota : le repli coûtait jusqu'à 1 000+ lectures).
    // FUSION CORPUS GLOBAL (auto-apprentissage) : les fragments du corpus
    // de scraping (userId gen3ia-corpus) concourent avec les résultats
    // personnels/org, même score minimum, plafond identique — fail-soft
    // total (un incident corpus ne peut pas dégrader la recherche).
    const fusionnes = await fusionnerCorpusGlobal(hits, queryEmbedding, pool);
    // FUSION HYBRIDE (BM25 + RRF) : le classement final combine rang vectoriel
    // et rang lexical (termes rares/entités remontés) ; le score COSINUS
    // d'origine reste exposé (contrat de seuils des consommateurs).
    const fusionnesMappees = fusionnes.map((hit) => ({
      id: hit.id,
      documentId: String(hit.payload.documentId ?? ""),
      text: String(hit.payload.text ?? hit.payload.preview ?? ""),
      chunkIndex: Number(hit.payload.chunkIndex ?? 0),
      score: hit.score,
    }));
    return fusionRRF(
      query,
      fusionnesMappees,
      (candidat) => candidat.text,
      limit,
    );
  }

  // Repli Firestore (réseau mnésique local non configuré OU en erreur) : union personnel
  // + organisations (recommandation C).
  // Frontière de sécurité : orgIds est résolu SERVEUR depuis l'index
  // user→org de l'appelant ; les requêtes org filtrent par orgId (+ projet)
  // sans filtre userId — les fragments d'une org portent l'userId de leur
  // ingesteur, pas celui du membre qui cherche.
  const scopeOrgs = (orgIds ?? []).filter((orgId) => typeof orgId === "string" && orgId.length > 0);
  const orgChunks: string[][] = [];
  for (let i = 0; i < scopeOrgs.length; i += 30) orgChunks.push(scopeOrgs.slice(i, i + 30));

  // Plafond de lecture : réparti équitablement entre les portées (1
  // personnelle + N requêtes org) — réseau mnésique local non configuré = 100 fragments
  // AU TOTAL ; erreur réseau mnésique local transitoire = limites historiques (500 par
  // portée) pour la résilience maximale sur un incident.
  const snapshotCount = 1 + orgChunks.length;
  const perScopeLimit = indexMnésiquePrêt
    ? FALLBACK_ERROR_LIMIT
    : Math.max(1, Math.floor(FALLBACK_TOTAL_LIMIT / snapshotCount));

  const snapshots = await Promise.all([
    adminDb
      .collection("knowledgeChunks")
      .where("userId", "==", userId)
      .where("projectId", "==", projectId)
      .limit(perScopeLimit)
      .get(),
    ...orgChunks.map((ids) =>
      adminDb
        .collection("knowledgeChunks")
        .where("orgId", "in", ids)
        .where("projectId", "==", projectId)
        .limit(perScopeLimit)
        .get(),
    ),
  ]);

  const byId = new Map<string, KnowledgeSearchResult>();
  for (const snapshot of snapshots) {
    for (const doc of snapshot.docs) {
      if (byId.has(doc.id)) continue;
      const data = doc.data();
      byId.set(doc.id, {
        id: doc.id,
        documentId: data.documentId,
        text: data.text,
        chunkIndex: data.chunkIndex,
        score: cosineSimilarity(queryEmbedding, data.embedding ?? []),
      });
    }
  }

  const valeurs = [...byId.values()].sort((a, b) => b.score - a.score);
  // Même fusion hybride sur le chemin de repli Firestore (pool plus grand,
  // même contrat de score).
  return fusionRRF(query, valeurs, (candidat) => candidat.text, limit);
}
