import "server-only";

import { FieldValue } from "@/lib/r2fs";
import { adminDb } from "@/lib/firebase/admin";

import { getPlanState } from "./abonnements";
import { BILLING_ENABLED } from "./billing-mode";
import { debitWalletForCredits, WALLET_CURRENCY } from "./wallet";

/**
 * CRÉDITS D'UTILISATION — QUOTAS JOURNALIERS PAR PALIER (demande utilisateur) :
 *
 *   - gratuit     → 200 crédits / jour ;
 *   - pro         → 1 500 crédits / jour ;
 *   - entreprise  → 5 000 crédits / jour.
 *
 * CHAQUE requête plateforme diminue les crédits selon son EFFORT
 * (lib/billing/effort.ts : chat 1, vision 5, run d'agent 10, vidéo 40…).
 * Le compteur se réinitialise automatiquement chaque jour (clé de jour UTC).
 *
 * RECHARGE AUTOMATIQUE (demande précédente conservée) : quand le reste ne
 * couvre plus une consommation, un pot d'UNITÉS BONUS (par défaut = le quota
 * journalier du plan) est acheté AUTOMATIQUEMENT depuis le portefeuille —
 * réservoir exclusif de la clé API gen3 — au prix officiel de 1 000 F par pot
 * (env GEN3IA_CREDITS_RECHARGE_PRICE_MINOR). Portefeuille à sec →
 * InsufficientCreditsError → HttpError 402 côté routes.
 *
 * Les appels API PAR CLÉ g3a_ sont facturés à part, au token exact
 * (5,00 €/1Md — lib/billing/api-usage.ts, sur le portefeuille) : les crédits
 * journaliers limitent l'usage PLATEFORME (chat, agents, médias, entraînement…).
 *
 * IDEMPOTENCE : chaque opération est journalisée dans creditsJournal par
 * référence exacte — deux livraisons concurrentes ne doublent jamais un débit.
 *
 * MODE LIBRE (GEN3IA_BILLING_ENABLED absent/≠ « true », défaut production) :
 * aucun débit, aucun blocage — primitives en no-ops fail-soft.
 */

const CREDITS_COLLECTION = "userCredits";
const JOURNAL_COLLECTION = "creditsJournal";

/** Quotas journaliers officiels (unités de crédits). */
export const DAILY_CREDITS_GRATUIT_DEFAULT = 200;
export const DAILY_CREDITS_PRO_DEFAULT = 1500;
export const DAILY_CREDITS_ENTREPRISE_DEFAULT = 5000;

/** Prix d'un pot de recharge automatique (unités mineures wallet, 1 000 F). */
export const CREDITS_RECHARGE_PRICE_MINOR_DEFAULT = 100000;

/** Lit un entier d'env borné — valeur absente/invalide → défaut. */
function entierEnv(name: string, defaut: number, min: number, max: number): number {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed) || parsed < 0) return defaut;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

/**
 * Quota JOURNALIER de crédits selon le plan. Gratuit 200/jour, Pro 1 500/jour,
 * Entreprise 5 000/jour (demande utilisateur) — surchargeables par env
 * GEN3IA_CREDITS_DAILY_GRATUIT / _PRO / _ENTREPRISE.
 */
export function dailyCreditsForPlan(planId: string): number {
  switch (planId) {
    case "pro":
      return entierEnv("GEN3IA_CREDITS_DAILY_PRO", DAILY_CREDITS_PRO_DEFAULT, 1, 1_000_000);
    case "entreprise":
      return entierEnv("GEN3IA_CREDITS_DAILY_ENTREPRISE", DAILY_CREDITS_ENTREPRISE_DEFAULT, 1, 10_000_000);
    default:
      return entierEnv("GEN3IA_CREDITS_DAILY_GRATUIT", DAILY_CREDITS_GRATUIT_DEFAULT, 0, 1_000_000);
  }
}

/** Taille du pot d'unités bonus acheté par recharge automatique (= quota du plan). */
export function rechargePotUnits(planId: string): number {
  return entierEnv("GEN3IA_CREDITS_RECHARGE_UNITS", dailyCreditsForPlan(planId), 1, 10_000_000);
}

/** Prix (minor wallet) d'un pot de recharge automatique. */
export function rechargePriceMinor(): number {
  return entierEnv("GEN3IA_CREDITS_RECHARGE_PRICE_MINOR", CREDITS_RECHARGE_PRICE_MINOR_DEFAULT, 1, 10_000_000);
}

/** Recharge automatique activable par env (défaut : ACTIVE). */
export function autoRechargeEnabled(): boolean {
  return process.env.GEN3IA_CREDITS_AUTO_RECHARGE !== "false";
}

/** Clé de jour UTC (reset quotidien automatique à minuit UTC). */
export function dayKeyFor(ms: number = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export interface CreditState {
  userId: string;
  planId: string;
  /** Jour UTC courant (« YYYY-MM-DD ») — changement → reset automatique. */
  dayKey: string;
  /** Quota journalier du plan (unités). */
  includedUnits: number;
  /** Consommation réelle du jour (efforts + recharges consommées). */
  usedUnits: number;
  /** Consommations en cours non réglées (flux à réservation). */
  reservedUnits: number;
  /** Unités bonus achetées par recharges automatiques du jour. */
  bonusUnits: number;
  autoRechargeEnabled: boolean;
  /** Taille du pot bonus acheté à chaque recharge automatique. */
  rechargePotUnits: number;
  rechargesToday: number;
}

/** Reste disponible du jour (quota + bonus − consommé − réservé). */
export function remainingUnits(state: CreditState): number {
  return Math.max(0, state.includedUnits + state.bonusUnits - state.usedUnits - state.reservedUnits);
}

/** Crédits du jour épuisés ET recharge automatique impossible (portefeuille à sec). */
export class InsufficientCreditsError extends Error {
  constructor(
    message: string,
    readonly remainingUnits: number,
    readonly requiredUnits: number,
  ) {
    super(message);
    this.name = "InsufficientCreditsError";
  }
}

function creditsRef(userId: string) {
  if (!userId?.trim()) throw new Error("Credits require a userId.");
  return adminDb.collection(CREDITS_COLLECTION).doc(userId);
}

function parseState(userId: string, data: Record<string, unknown> | undefined): CreditState {
  return {
    userId,
    planId: String(data?.planId ?? "gratuit"),
    dayKey: String(data?.dayKey ?? dayKeyFor()),
    includedUnits: Number(data?.includedUnits ?? 0),
    usedUnits: Number(data?.usedUnits ?? 0),
    reservedUnits: Number(data?.reservedUnits ?? 0),
    bonusUnits: Number(data?.bonusUnits ?? 0),
    autoRechargeEnabled: data?.autoRechargeEnabled !== false,
    rechargePotUnits: Number(data?.rechargePotUnits ?? 0),
    rechargesToday: Number(data?.rechargesToday ?? 0),
  };
}

/**
 * État courant des crédits du jour : création paresseuse à la première
 * requête, réinitialisation AUTOMATIQUE au changement de jour UTC (nouveau
 * quota, bonus et compteurs à zéro). Transactionnel : deux requêtes
 * concurrentes ne doublent jamais l'ouverture ni le reset.
 */
export async function getCreditState(userId: string): Promise<CreditState> {
  const planState = await getPlanState(userId);
  const planId = planState.planId;
  const today = dayKeyFor();
  const ref = creditsRef(userId);

  return adminDb.runTransaction(async (tx): Promise<CreditState> => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? parseState(userId, snap.data() as Record<string, unknown>) : null;
    if (existing && existing.dayKey === today) return existing;
    const fresh: CreditState = {
      userId,
      planId,
      dayKey: today,
      includedUnits: dailyCreditsForPlan(planId),
      usedUnits: 0,
      reservedUnits: 0,
      bonusUnits: 0,
      autoRechargeEnabled: autoRechargeEnabled(),
      rechargePotUnits: rechargePotUnits(planId),
      rechargesToday: 0,
    };
    tx.set(ref, { ...fresh, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return fresh;
  });
}

/** CONSOMMATION DIRECTE (une requête = un effort) : débite les unités du jour. */
async function tryConsume(
  userId: string,
  reference: string,
  units: number,
  metadata?: Record<string, string>,
): Promise<CreditState | null> {
  const ref = creditsRef(userId);
  const journal = adminDb.collection(JOURNAL_COLLECTION).doc(`credits_conso_${reference}`);
  return adminDb.runTransaction(async (tx): Promise<CreditState | null> => {
    const [snap, journalSnap] = await Promise.all([tx.get(ref), tx.get(journal)]);
    if (journalSnap.exists) {
      return snap.exists ? parseState(userId, snap.data() as Record<string, unknown>) : null;
    }
    const state = snap.exists ? parseState(userId, snap.data() as Record<string, unknown>) : null;
    if (!state) return null;
    if (remainingUnits(state) < units) return null;
    tx.update(ref, {
      usedUnits: state.usedUnits + units,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.create(journal, {
      userId,
      type: "credits_consumption",
      reference,
      units,
      metadata: metadata ?? {},
      createdAt: FieldValue.serverTimestamp(),
    });
    return { ...state, usedUnits: state.usedUnits + units };
  });
}

/**
 * Applique l'achat de pot APRÈS le débit wallet réussi (débit idempotent côté
 * wallet) : le bonus n'est augmenté qu'UNE SEULE FOIS par référence — un crash
 * entre le débit et l'augmentation se répare seul à la tentative suivante.
 */
async function bumpBonusAfterDebit(
  userId: string,
  rechargeReference: string,
  potUnits: number,
  previous: CreditState,
): Promise<CreditState> {
  const ref = creditsRef(userId);
  const journal = adminDb.collection(JOURNAL_COLLECTION).doc(`credits_pot_${rechargeReference}`);
  return adminDb.runTransaction(async (tx): Promise<CreditState> => {
    const [snap, journalSnap] = await Promise.all([tx.get(ref), tx.get(journal)]);
    const state = snap.exists ? parseState(userId, snap.data() as Record<string, unknown>) : previous;
    if (journalSnap.exists) return state;
    tx.update(ref, {
      bonusUnits: state.bonusUnits + potUnits,
      rechargesToday: state.rechargesToday + 1,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.create(journal, {
      userId,
      type: "credits_recharge",
      reference: rechargeReference,
      units: potUnits,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { ...state, bonusUnits: state.bonusUnits + potUnits, rechargesToday: state.rechargesToday + 1 };
  });
}

export type CreditsConsumption =
  | { kind: "consumed"; state: CreditState; units: number }
  | { kind: "recharged_and_consumed"; state: CreditState; units: number; rechargeUnits: number }
  | { kind: "free_mode" };

/**
 * CONSOMMATION d'un effort de requête : le reste suffit → débit direct ;
 * sinon RECHARGE AUTOMATIQUE (achat d'un pot d'unités depuis le portefeuille)
 * puis débit ; portefeuille à sec → InsufficientCreditsError (402).
 * Panne d'infrastructure wallet → fail-open journalisé (jamais de blocage
 * pour une indisponibilité — même philosophie que le portillon).
 */
export async function consumeCredits(params: {
  userId: string;
  units: number;
  reference: string;
  metadata?: Record<string, string>;
}): Promise<CreditsConsumption> {
  if (!BILLING_ENABLED) return { kind: "free_mode" };
  if (!Number.isSafeInteger(params.units) || params.units <= 0) {
    throw new Error("Credits units must be a positive integer.");
  }
  if (!params.reference.trim()) throw new Error("Credits reference is required.");

  let state = await getCreditState(params.userId);
  const direct = await tryConsume(params.userId, params.reference, params.units, params.metadata);
  if (direct !== null) return { kind: "consumed", state: direct, units: params.units };

  // Recharge automatique : achat d'un pot d'unités depuis le portefeuille.
  if (state.autoRechargeEnabled) {
    const potUnits = state.rechargePotUnits || rechargePotUnits(state.planId);
    const rechargeReference = `credits_recharge_${params.userId}_${state.dayKey}_${state.rechargesToday + 1}`;
    try {
      await debitWalletForCredits({
        userId: params.userId,
        amountMinor: rechargePriceMinor(),
        reference: rechargeReference,
        metadata: { ...params.metadata, units: String(potUnits), reason: "credits_auto_recharge" },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? "");
      if (!/insufficient|balance/i.test(message)) {
        console.error("[credits] recharge automatique indisponible (fail-open) :", message);
        return { kind: "free_mode" };
      }
      throw new InsufficientCreditsError(
        `Crédits d'utilisation du jour épuisés (${remainingUnits(state)} restants, ${params.units} requis) et recharge automatique impossible : solde du portefeuille insuffisant pour un pot de ${potUnits} crédits (${(rechargePriceMinor() / 100).toLocaleString("fr-FR")} ${WALLET_CURRENCY}). Rechargez votre portefeuille Gen3ia (page /billing) pour reprendre.`,
        remainingUnits(state),
        params.units,
      );
    }
    state = await bumpBonusAfterDebit(params.userId, rechargeReference, potUnits, state);
    const afterRecharge = await tryConsume(params.userId, params.reference, params.units, params.metadata);
    if (afterRecharge !== null) {
      return { kind: "recharged_and_consumed", state: afterRecharge, units: params.units, rechargeUnits: potUnits };
    }
  }

  throw new InsufficientCreditsError(
    `Crédits d'utilisation du jour insuffisants : ${remainingUnits(state)} restants, ${params.units} requis (quota ${state.planId} : ${state.includedUnits}/jour). La recharge automatique reprendra depuis votre portefeuille.`,
    remainingUnits(state),
    params.units,
  );
}

/**
 * RÉSERVATION (flux à exécution asynchrone — même sémantique que le portillon)
 * : réserve des unités du jour ; à épuisement → recharge automatique ; sinon
 * `unfunded`. Le règlement (settleCredits) transforme la réservation en
 * consommation au réel, plafonnée à la réservation.
 */
export async function reserveCredits(params: {
  userId: string;
  units: number;
  reference: string;
  metadata?: Record<string, string>;
}): Promise<{ kind: "reserved" | "recharged_and_reserved" | "free_mode" | "unfunded"; state: CreditState; rechargeUnits?: number }> {
  if (!BILLING_ENABLED) return { kind: "free_mode", state: await getCreditState(params.userId) };
  if (!Number.isSafeInteger(params.units) || params.units <= 0) {
    throw new Error("Credits units must be a positive integer.");
  }
  if (!params.reference.trim()) throw new Error("Credits reservation reference is required.");

  const tryReserve = async (): Promise<CreditState | null> => {
    const ref = creditsRef(params.userId);
    const journal = adminDb.collection(JOURNAL_COLLECTION).doc(`credits_res_${params.reference}`);
    return adminDb.runTransaction(async (tx): Promise<CreditState | null> => {
      const [snap, journalSnap] = await Promise.all([tx.get(ref), tx.get(journal)]);
      if (journalSnap.exists) {
        return snap.exists ? parseState(params.userId, snap.data() as Record<string, unknown>) : null;
      }
      const state = snap.exists ? parseState(params.userId, snap.data() as Record<string, unknown>) : null;
      if (!state) return null;
      if (remainingUnits(state) < params.units) return null;
      tx.update(ref, {
        reservedUnits: state.reservedUnits + params.units,
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.create(journal, {
        userId: params.userId,
        type: "credits_reservation",
        reference: params.reference,
        units: params.units,
        metadata: params.metadata ?? {},
        createdAt: FieldValue.serverTimestamp(),
      });
      return { ...state, reservedUnits: state.reservedUnits + params.units };
    });
  };

  let state = await getCreditState(params.userId);
  const direct = await tryReserve();
  if (direct !== null) return { kind: "reserved", state: direct };

  if (state.autoRechargeEnabled) {
    const potUnits = state.rechargePotUnits || rechargePotUnits(state.planId);
    const rechargeReference = `credits_recharge_${params.userId}_${state.dayKey}_${state.rechargesToday + 1}`;
    try {
      await debitWalletForCredits({
        userId: params.userId,
        amountMinor: rechargePriceMinor(),
        reference: rechargeReference,
        metadata: { ...params.metadata, units: String(potUnits), reason: "credits_auto_recharge" },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? "");
      if (!/insufficient|balance/i.test(message)) {
        console.error("[credits] recharge automatique indisponible (fail-open) :", message);
        return { kind: "free_mode", state };
      }
      throw new InsufficientCreditsError(
        `Crédits d'utilisation du jour épuisés (${remainingUnits(state)} restants, ${params.units} requis) et recharge automatique impossible : solde du portefeuille insuffisant. Rechargez votre portefeuille Gen3ia (page /billing).`,
        remainingUnits(state),
        params.units,
      );
    }
    state = await bumpBonusAfterDebit(params.userId, rechargeReference, potUnits, state);
    const afterRecharge = await tryReserve();
    if (afterRecharge !== null) {
      return { kind: "recharged_and_reserved", state: afterRecharge, rechargeUnits: potUnits };
    }
  }

  return { kind: "unfunded", state };
}

/**
 * RÈGLEMENT au réel (plafonné à la réservation) : la réservation est libérée
 * et la consommation réelle incrémentée, une seule fois par référence.
 */
export async function settleCredits(params: {
  userId: string;
  reference: string;
  reservedUnits: number;
  actualUnits: number;
  metadata?: Record<string, string>;
}): Promise<void> {
  if (!BILLING_ENABLED) return;
  if (params.actualUnits > params.reservedUnits) {
    throw new Error("Actual consumption exceeds the reserved credits; settlement is blocked.");
  }
  const ref = creditsRef(params.userId);
  const journal = adminDb.collection(JOURNAL_COLLECTION).doc(`credits_set_${params.reference}`);
  try {
    await adminDb.runTransaction(async (tx) => {
      const [snap, journalSnap] = await Promise.all([tx.get(ref), tx.get(journal)]);
      if (journalSnap.exists) return;
      if (!snap.exists) return;
      const state = parseState(params.userId, snap.data() as Record<string, unknown>);
      tx.update(ref, {
        reservedUnits: Math.max(0, state.reservedUnits - params.reservedUnits),
        usedUnits: state.usedUnits + params.actualUnits,
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.create(journal, {
        userId: params.userId,
        type: "credits_settlement",
        reference: params.reference,
        units: params.actualUnits,
        reservedUnits: params.reservedUnits,
        metadata: params.metadata ?? {},
        createdAt: FieldValue.serverTimestamp(),
      });
    });
  } catch (error) {
    console.error("[credits] règlement impossible (fail-soft) :", error instanceof Error ? error.message : error);
  }
}

/** ÉCHEC de l'exécution → libération de la réservation (jamais débité pour un crash). */
export async function releaseCredits(params: {
  userId: string;
  reference: string;
  reservedUnits: number;
}): Promise<void> {
  if (!BILLING_ENABLED) return;
  const ref = creditsRef(params.userId);
  const journal = adminDb.collection(JOURNAL_COLLECTION).doc(`credits_rel_${params.reference}`);
  await adminDb.runTransaction(async (tx) => {
    const [snap, journalSnap] = await Promise.all([tx.get(ref), tx.get(journal)]);
    if (journalSnap.exists) return;
    if (!snap.exists) return;
    const state = parseState(params.userId, snap.data() as Record<string, unknown>);
    tx.update(ref, {
      reservedUnits: Math.max(0, state.reservedUnits - params.reservedUnits),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.create(journal, {
      userId: params.userId,
      type: "credits_release",
      reference: params.reference,
      units: params.reservedUnits,
      createdAt: FieldValue.serverTimestamp(),
    });
  });
}

/** Snapshot public (route /api/billing/credits, page /billing). */
export interface PublicCreditState {
  planId: string;
  dayKey: string;
  includedUnits: number;
  usedUnits: number;
  reservedUnits: number;
  bonusUnits: number;
  remainingUnits: number;
  autoRechargeEnabled: boolean;
  rechargePotUnits: number;
  rechargesToday: number;
}

export function toPublicCreditState(state: CreditState): PublicCreditState {
  return {
    planId: state.planId,
    dayKey: state.dayKey,
    includedUnits: state.includedUnits,
    usedUnits: state.usedUnits,
    reservedUnits: state.reservedUnits,
    bonusUnits: state.bonusUnits,
    remainingUnits: remainingUnits(state),
    autoRechargeEnabled: state.autoRechargeEnabled,
    rechargePotUnits: state.rechargePotUnits,
    rechargesToday: state.rechargesToday,
  };
}
