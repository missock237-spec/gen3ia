import { idAleatoire } from "./ids";
import { embarquer } from "./embedding";
import { peutLireMemoirePrivee } from "./security";
import type { GckeStore } from "./store";
import type { MemoirePrivee } from "./types";

/**
 * MOTEUR 6a — COGNITIVE MEMORY (partie PRIVÉE par utilisateur).
 *
 * Cinq types de mémoire, hébergés dans la collection `gcke_user_private_memory`,
 * STRICTEMENT isolés par userId (contrôle vérifié à chaque lecture) :
 *   · sémantique    — faits que l'utilisateur a donnés/appris sur son monde ;
 *   · épisodique    — événements vécus (conversations, actions datées) ;
 *   · procédurale   — procédures/méthodes propres (comment faire X chez lui) ;
 *   · relationnelle — liens entre entités de SON contexte (projet X ← client Y) ;
 *   · temporelle    — jalons/calendrier (échéances, horaires).
 *
 * GARANTIE ABSOLUE (règles finales de la mission) : ces données ne
 * nourrissent JAMAIS le corpus universel — aucun chemin de code ne copie
 * un enregistrement privé vers une collection publique (vérifié par test
 * d'isolement). Le corpus universel ne s'écrit que depuis des sources
 * externes déclarées.
 */

export async function mémoriser(
  store: GckeStore,
  userId: string,
  type: MemoirePrivee["type"],
  contenu: string,
  meta: Record<string, unknown> = {},
): Promise<MemoirePrivee> {
  if (!userId) throw new Error("gcke: userId obligatoire pour la mémoire privée");
  const record: MemoirePrivee = {
    id: idAleatoire("mp"),
    userId,
    type,
    contenu: contenu.slice(0, 8000),
    meta,
    embedding: await embarquer(contenu),
    creeLe: new Date().toISOString(),
  };
  await store.enregistrerMemoirePrivee(record);
  return record;
}

/** Lecture isolée : refus explicite si le demandeur ≠ propriétaire. */
export async function lireMémoires(
  store: GckeStore,
  userIdDemandeur: string,
  userIdCible: string,
): Promise<MemoirePrivee[]> {
  if (!peutLireMemoirePrivee(userIdDemandeur, userIdCible)) {
    throw new Error("gcke: accès mémoire privée refusé (isolation utilisateur)");
  }
  return store.memoiresPrivees(userIdCible);
}

/** Rappel sémantique : mémoires privées les plus proches de la requête. */
export async function rappeler(
  store: GckeStore,
  userId: string,
  requête: string,
  limite = 5,
): Promise<Array<MemoirePrivee & { score: number }>> {
  const vecteurRequête = await embarquer(requête);
  const mémoires = await store.memoiresPrivees(userId);
  return mémoires
    .map((m) => ({
      ...m,
      score: m.embedding ? similaritéLocale(vecteurRequête, m.embedding) : 0,
    }))
    .filter((m) => m.score > 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, limite);
}

/** Cosinus local (évite une dépendance circulaire vers embedding.ts). */
function similaritéLocale(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const dénom = Math.sqrt(na) * Math.sqrt(nb);
  return dénom > 0 ? dot / dénom : 0;
}
