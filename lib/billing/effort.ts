import "server-only";

import { InsufficientCreditsError, consumeCredits } from "./credits";

/**
 * EFFORT DES REQUÊTES — chaque requête plateforme diminue les crédits
 * d'utilisation du compte selon son EFFORT (demande utilisateur) :
 *
 *   chat 1 · chat avec outils/RAG 3 · vision 5 · import de dataset 5 ·
 *   run d'agent 10 · voix 15 · session monde virtuel 15 · image 20 ·
 *   mission d'agents 25 · vidéo 40.
 *
 * Les quotas JOURNALIERS par palier vivent dans lib/billing/credits.ts
 * (200/jour gratuit, 1 500/jour pro, 5 000/jour entreprise) — à épuisement,
 * RECHARGE AUTOMATIQUE depuis le portefeuille (réservoir de la clé API),
 * sinon HttpError 402.
 *
 * Les appels API PAR CLÉ g3a_ ne passent PAS ici : ils sont facturés au
 * token exact sur le portefeuille (5,00 €/1Md — lib/billing/api-usage.ts).
 *
 * MODE LIBRE (GEN3IA_BILLING_ENABLED ≠ « true », défaut production) : aucun
 * débit, aucun blocage.
 */

/** Efforts nommés de requête (unités de crédits cataloguées ci-dessous). */
export type RequestEffort =
  | "chat"
  | "chat_outils"
  | "vision"
  | "dataset_import"
  | "agent_run"
  | "monde_virtuel"
  | "media_voix"
  | "media_image"
  | "agent_mission"
  | "media_video";

/** Catalogue officiel des efforts (unités de crédits par requête). */
export const EFFORT_UNITS: Record<RequestEffort, number> = {
  chat: 1,
  chat_outils: 3,
  vision: 5,
  dataset_import: 5,
  agent_run: 10,
  monde_virtuel: 15,
  media_voix: 15,
  media_image: 20,
  agent_mission: 25,
  media_video: 40,
};

export const REQUEST_EFFORT_NAMES = Object.keys(EFFORT_UNITS) as RequestEffort[];

/** Vérifie qu'un nom d'effort connu a bien été passé (entrée utilisateur/env). */
export function isKnownRequestEffort(value: unknown): value is RequestEffort {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(EFFORT_UNITS, value);
}

/** Coût en unités de crédits d'un effort nommé (effort inconnu → 1, le plus doux). */
export function effortUnits(effort: RequestEffort | string): number {
  return isKnownRequestEffort(effort) ? EFFORT_UNITS[effort] : 1;
}

/**
 * Débite l'effort d'une requête des crédits journaliers du compte.
 * À épuisement (recharge automatique impossible) → InsufficientCreditsError :
 * la route appelante répond 402 avec le message explicite.
 */
export async function chargeRequestCredits(params: {
  userId: string;
  effort: RequestEffort | string;
  reference: string;
  metadata?: Record<string, string>;
}): Promise<{ units: number }> {
  const units = effortUnits(params.effort);
  await consumeCredits({
    userId: params.userId,
    units,
    reference: params.reference,
    metadata: { effort: String(params.effort), ...(params.metadata ?? {}) },
  });
  return { units };
}

/** Message 402 standardisé (les routes l'utilisent tel quel). */
export function effortShortfallMessage(error: unknown): string {
  if (error instanceof InsufficientCreditsError) return error.message;
  return "Crédits d'utilisation insuffisants.";
}

/**
 * GARDE DE ROUTE : débite l'effort de la requête des crédits journaliers et
 * renvoie `null` si la requête peut partir, ou une `Response` 402 prête à
 * retourner si les crédits du jour sont épuisés ET la recharge automatique
 * impossible. Panne d'infrastructure → fail-open (la requête passe, la perte
 * est journalisée — jamais de blocage pour une indisponibilité).
 */
export async function requiertCreditsOu402(params: {
  userId: string;
  effort: RequestEffort | string;
  reference: string;
  metadata?: Record<string, string>;
}): Promise<Response | null> {
  try {
    await chargeRequestCredits(params);
    return null;
  } catch (error) {
    if (error instanceof InsufficientCreditsError) {
      return Response.json({ error: error.message }, { status: 402 });
    }
    console.error(
      "[effort] consommation indisponible (fail-open) :",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}
