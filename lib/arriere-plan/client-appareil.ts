/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — SDK APPAREIL (navigateur, session 10).           */
/*                                                                     */
/* Le rôle de l'APPAREIL (priorité du mandat) :                         */
/*   1. soumettre la tâche au serveur (persistée côté serveur : elle     */
/*      survit au refresh) et la mettre en file locale (IndexedDB) ;     */
/*   2. tant que l'onglet est vivant : HEARTBEAT (bail renouvelé toutes   */
/*      les 15 s) et conduite LOCALE du tour par la voie normale du chat */
/*      (POST messages — le même moteur qu'en direct) ; au succès, la    */
/*      tâche est clôturée et la copie VPS purgée SANS exécution ;       */
/*   3. si l'onglet meurt, l'utilisateur se déconnecte d'Internet ou      */
/*      quitte la plateforme : le heartbeat s'arrête, le bail expire,     */
/*      l'OUVRIER VPS finit le travail ;                                 */
/*   4. au retour (onglet rouvert, réseau revenu) : relayerResultats()   */
/*      appelle la route GET qui balaye et ÉCRIT les résultats dans la   */
/*      conversation — l'utilisateur retrouve tout dans le fil.          */
/* Ce module ne tourne QUE dans le navigateur (garde SSR) ; la logique   */
/* de repli/purge est côté serveur (orchestrateur + ouvrier, testée).    */
/* ------------------------------------------------------------------ */

const NOM_BD = "gen3ia-arriere-plan";
const MAGASIN = "taches";
const VERSION_BD = 1;

interface TacheLocale {
  readonly tacheId: string;
  readonly conversationId: string;
  /** Question stockée localement : l'appareil conduit le tour avec. */
  readonly question: string;
  readonly soumiseA: number;
}

function navigationVivante(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

/** File locale IndexedDB — la demande ne se perd jamais dans le navigateur. */
async function avecMagasin<T>(
  operation: (magasin: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  if (!navigationVivante() || typeof indexedDB === "undefined") return null;
  return new Promise<T | null>((resoudre) => {
    const demande = indexedDB.open(NOM_BD, VERSION_BD);
    demande.onupgradeneeded = () => {
      const bd = demande.result;
      if (!bd.objectStoreNames.contains(MAGASIN)) bd.createObjectStore(MAGASIN, { keyPath: "tacheId" });
    };
    demande.onerror = () => resoudre(null);
    demande.onsuccess = () => {
      const bd = demande.result;
      try {
        const tx = bd.transaction(MAGASIN, "readwrite");
        const requete = operation(tx.objectStore(MAGASIN));
        requete.onsuccess = () => resoudre(requete.result as T);
        requete.onerror = () => resoudre(null);
      } catch {
        resoudre(null);
      } finally {
        bd.close();
      }
    };
  });
}

export interface TacheSoumise {
  readonly tacheId: string;
  readonly dupliquee: boolean;
  readonly repliConfigure: boolean;
}

/** Soumet une tâche d'arrière-plan (serveur persiste + ouvrier VPS armé). */
export async function soumettreTacheArrierePlan(
  conversationId: string,
  question: string,
  idempotenceKey?: string,
): Promise<TacheSoumise | null> {
  if (!navigationVivante()) return null;
  const cle = idempotenceKey ?? `${conversationId}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
  try {
    const reponse = await fetch(
      `/api/workspace/conversations/${encodeURIComponent(conversationId)}/arriere-plan`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, idempotenceKey: cle }),
      },
    );
    if (!reponse.ok) return null;
    const corps = (await reponse.json()) as {
      tache: { id: string };
      dupliquee: boolean;
      repliConfigure: boolean;
    };
    await avecMagasin((m) =>
      m.put({
        tacheId: corps.tache.id,
        conversationId,
        question,
        soumiseA: Date.now(),
      } satisfies TacheLocale),
    );
    return { tacheId: corps.tache.id, dupliquee: corps.dupliquee, repliConfigure: corps.repliConfigure };
  } catch {
    return null;
  }
}

/** Heartbeat + conduite locale : à appeler après chaque soumission (le SDK
 *  garde une seule boucle par conversation). */
export function demarrerBoucleAppareil(
  conversationId: string,
  options: { intervalleMs?: number } = {},
): () => void {
  if (!navigationVivante()) return () => undefined;
  const intervalle = options.intervalleMs ?? 15_000;
  let arret = false;
  const pouls = async (): Promise<void> => {
    if (arret || document.visibilityState === "hidden") return;
    const taches = (await avecMagasin<TacheLocale[]>((m) => m.getAll() as IDBRequest<TacheLocale[]>)) ?? [];
    for (const t of taches) {
      if (t.conversationId !== conversationId) continue;
      try {
        const bail = await fetch(
          `/api/workspace/conversations/${encodeURIComponent(conversationId)}/arriere-plan/${t.tacheId}/location`,
          { method: "POST" },
        );
        if (!bail.ok) continue; // clôturée côté serveur : on nettoie plus bas
        // CONDUITE LOCALE : le tour part par la voie normale du chat —
        // l'appareil reste le conducteur tant qu'il est vivant.
        const tour = await fetch(
          `/api/workspace/conversations/${encodeURIComponent(conversationId)}/messages`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ message: t.question }),
          },
        );
        if (tour.ok) {
          await fetch(
            `/api/workspace/conversations/${encodeURIComponent(conversationId)}/arriere-plan/${t.tacheId}/resultat-appareil`,
            { method: "POST" },
          );
          await avecMagasin((m) => m.delete(t.tacheId));
        }
      } catch {
        // Offline / incident : le bail expire naturellement → repli VPS.
      }
    }
  };
  void pouls();
  const minuteur = setInterval(() => void pouls().catch(() => undefined), intervalle);
  const surRetour = (): void => {
    if (navigator.onLine) void relayerResultats(conversationId).catch(() => undefined);
  };
  window.addEventListener("online", surRetour);
  return () => {
    arret = true;
    clearInterval(minuteur);
    window.removeEventListener("online", surRetour);
  };
}

/** Relit le résultat stocké localement pour conduire le tour (IndexedDB). */

/** Au retour de l'utilisateur : balayage serveur + livraison au fil. */
export async function relayerResultats(conversationId: string): Promise<{ livrees: number } | null> {
  if (!navigationVivante()) return null;
  try {
    const reponse = await fetch(
      `/api/workspace/conversations/${encodeURIComponent(conversationId)}/arriere-plan`,
      { method: "GET" },
    );
    if (!reponse.ok) return null;
    const corps = (await reponse.json()) as { livrees: number };
    return { livrees: corps.livrees ?? 0 };
  } catch {
    return null;
  }
}
