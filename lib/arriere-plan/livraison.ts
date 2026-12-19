/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — LIVRAISON DU RÉSULTAT DANS LA CONVERSATION       */
/* (session 10).                                                        */
/*                                                                     */
/* Le mandat : « renvoie le résultat à l'utilisateur dans la            */
/* conversation ». Au retour de l'utilisateur (ou de toute lecture de   */
/* l'arrière-plan), chaque tâche « terminee » est :                     */
/*   1. ÉCRITE DANS LE FIL (appendMessage — le même dépôt que le chat : */
/*      le résultat EST un message assistant durable, pas une          */
/*      notification éphémère) ;                                        */
/*   2. marquée « livree » ;                                            */
/*   3. PURGÉE DU VPS (mandat : « une fois la demande traitée,          */
/*      suppression automatique des données traitées dans le serveur    */
/*      VPS ») — la purge est best-effort mais le TTL de secours du     */
/*      worker garantit la disparition même sans cet appel.             */
/* La copie conservée côté app (mémoire R2 de l'utilisateur) est la      */
/* sienne — le VPS n'en garde aucune.                                   */
/* ------------------------------------------------------------------ */
import "server-only";

import { appendMessage } from "@/lib/chat/repository";

import { purgerSiConfigure } from "./purge-vps";
import { fileLivraison } from "./file";
import { obtenirTache, transitionnerTache } from "./entrepot";
import type { TacheArrierePlan } from "./types";

/** Message assistant livré : le résultat + l'origine honnête. */
export function texteLivre(tache: TacheArrierePlan): string {
  const origine =
    tache.executeur === "vps"
      ? "exécuté en arrière-plan (relais serveur après indisponibilité de l'appareil)"
      : "exécuté en arrière-plan (appareil)";
  const duree = tache.dureeMs !== null ? ` · ${(tache.dureeMs / 1000).toFixed(1)} s` : "";
  return `${tache.resultat ?? ""}\n\n— ${origine}${duree} ; les données traitées ont été supprimées du serveur de relais.`;
}

export interface ResultatLivraison {
  /** Nombre de résultats écrits dans le fil. */
  readonly livrees: number;
  /** Identifiants des tâches livrées, DANS L'ORDRE D'ENVOI (session 12). */
  readonly ids: readonly string[];
  /** Numéros d'envoi livrés, alignés sur `ids`. */
  readonly sequences: readonly number[];
  /** Id de la tâche qui retient la file (résultat antérieur non encore
   *  terminal) — null si tout a été livré. */
  readonly teteBloquante: string | null;
}

/**
 * Livre les résultats d'une conversation dans le fil — STRICTEMENT dans
 * l'ordre d'envoi (session 12, file d'orchestre) : `fileLivraison` arrête
 * la passe à la première tâche active (tête bloquante) — un résultat plus
 * récent n'est JAMAIS écrit avant un plus ancien, même s'il a fini avant.
 * Échec/annulation sont terminaux : ils traversent la file sans livrer ni
 * obstruer. La relecture par tâche reste la garantie anti-double-livraison.
 */
export async function livrerTerminees(
  uid: string,
  conversationId: string,
  taches: readonly TacheArrierePlan[],
): Promise<ResultatLivraison> {
  const livrees: string[] = [];
  const sequences: number[] = [];
  const { livrables, teteBloquante } = fileLivraison(taches);
  for (const tacheRecue of livrables) {
    // L'état fait FOI côté dépôt (l'objet du caller peut être périmé) :
    // la relecture est la garantie anti-double-livraison.
    const tache = await obtenirTache(uid, tacheRecue.id);
    if (!tache || tache.etat !== "terminee" || tache.resultat === null) continue;
    if (tache.conversationId !== conversationId) continue;
    try {
      await appendMessage({
        conversationId,
        userId: uid,
        role: "assistant",
        content: texteLivre(tache),
        generationStatus: "complete",
      });
    } catch {
      // Conversation absente (supprimée entre-temps) : on annule la tâche
      // et on purge — jamais de résultat orphelin rétentionné.
      await transitionnerTache(uid, tache.id, {
        vers: "annulee",
        patch: { erreur: "conversation absente à la livraison" },
      });
      await purgerSiConfigure(tache.id);
      continue;
    }
    const livree = await transitionnerTache(uid, tache.id, {
      vers: "livree",
      patch: { livreeA: new Date().toISOString() },
    });
    if (livree) {
      livrees.push(tache.id);
      sequences.push(typeof tache.sequence === "number" ? tache.sequence : -1);
      // MANDAT : purge VPS dès la livraison (best-effort, TTL de secours).
      await purgerSiConfigure(tache.id);
    }
  }
  return { livrees: livrees.length, ids: livrees, sequences, teteBloquante: teteBloquante?.id ?? null };
}
