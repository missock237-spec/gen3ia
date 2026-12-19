import "server-only";

import { getPlanState } from "./abonnements";
import { getAtelierState } from "./atelier";

/**
 * PRIORITÉ DES REQUÊTES SELON LE PLAN (demande utilisateur : « dans tout le
 * projet la priorité aux requêtes des utilisateurs doit être selon le plan de
 * chaque utilisateur »).
 *
 * Une priorité NUMÉRIQUE unique, plus haut = traité avant :
 *   - gratuit     → 0 (standard)   — fenêtre de dispatch normale ;
 *   - pro         → 5 (prioritaire) — passe devant les gratuits dans les
 *                    files de dispatch (sweep d'entraînement, essaim, agents) ;
 *   - entreprise  → 10 (premium)   — tête de file absolue.
 *
 * BONUS ATELIER : le droit `atelier_monde_virtuel_prioritaire` (Performance et
 * Complet) ajoute +2 — le monde virtuel d'entraînement prioritaire.
 *
 * Les dispatchs ordonnent leurs files par priorité DESCENDANTE puis par
 * ancienneté (FIFO à priorité égale) : un Entrepreneur passe toujours avant
 * un Pro, qui passe avant un Gratuit — sans jamais affamer (le gratuit reste
 * servi, seulement après).
 */

/** Priorités officielles par palier de plateforme. */
export const PLAN_PRIORITY: Record<string, number> = {
  gratuit: 0,
  pro: 5,
  entreprise: 10,
};

/** Bonus de priorité du monde virtuel d'entraînement (Performance/Complet). */
export const MONDE_VIRTUEL_PRIORITAIRE_BONUS = 2;

/** Libellés affichables (réponses API, journaux, UI). */
export const PRIORITY_LABELS: Record<number, string> = {
  0: "standard",
  5: "prioritaire",
  10: "premium",
  12: "premium+ (monde virtuel prioritaire)",
};

/** Priorité de base d'un plan (surchargeable par env GEN3IA_PLAN_PRIORITY_<PLAN>). */
export function requestPriorityForPlan(planId: string): number {
  const envKey = `GEN3IA_PLAN_PRIORITY_${planId.toUpperCase()}`;
  const parsed = Number(process.env[envKey]);
  if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  return PLAN_PRIORITY[planId] ?? 0;
}

/** Libellé de priorité d'un plan (pour l'affichage). */
export function priorityLabelForPlan(planId: string): string {
  return PRIORITY_LABELS[requestPriorityForPlan(planId)] ?? `priorité ${requestPriorityForPlan(planId)}`;
}

/**
 * Priorité RÉELLE d'un utilisateur : palier plateforme + bonus monde virtuel
 * prioritaire (Atelier Performance/Complet). Panne de lecture → repli
 * conservateur sur la priorité « gratuit » (jamais de blocage pour une panne).
 */
export async function userRequestPriority(userId: string): Promise<number> {
  let priority = 0;
  try {
    const planState = await getPlanState(userId);
    priority = requestPriorityForPlan(planState.planId);
  } catch {
    return 0;
  }
  try {
    const atelierState = await getAtelierState(userId);
    const { ATELIER_OFFERS } = await import("./atelier");
    if (ATELIER_OFFERS[atelierState.level].entitlements.includes("atelier_monde_virtuel_prioritaire")) {
      priority += MONDE_VIRTUEL_PRIORITAIRE_BONUS;
    }
  } catch {
    // Atelier indisponible : la priorité du palier suffit.
  }
  return priority;
}

/**
 * Clé de tri de file à priorité égale : priorité DESCENDANTE puis ancienneté
 * ASCENDANTE (FIFO intra-priorité — aucun utilisateur affamé).
 *
 * PERF (harnais lib/perf, re-mesuré) : la clé de tri est DÉCORÉE une seule
 * fois par élément (Date.parse précalculé) au lieu d'être recalculée à CHAQUE
 * comparaison — O(n) parses au lieu de O(n log n). Le tie-break `index`
 * garantit un ordre déterministe à priorité ET ancienneté égales.
 */
export function filePrioritySort<T extends { priority?: number; createdAt?: number | string }>(items: T[]): T[] {
  return items
    .map((item, index) => {
      const raw = item.createdAt;
      const created = typeof raw === "number" ? raw : raw ? Date.parse(raw) || 0 : 0;
      return { item, priority: item.priority ?? 0, created, index };
    })
    .sort((a, b) => b.priority - a.priority || a.created - b.created || a.index - b.index)
    .map((decorated) => decorated.item);
}
