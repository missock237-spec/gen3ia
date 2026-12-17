import "server-only";

import { FieldValue } from "@/lib/r2fs";
import { adminDb } from "@/lib/firebase/admin";

import { getPlanState } from "./abonnements";
import { BILLING_ENABLED } from "./billing-mode";
import { debitWalletForCredits, WALLET_CURRENCY } from "./wallet";

/**
 * CRÉDITS D'UTILISATION — limiteur de compte + recharge automatique (demande
 * utilisateur : « les utilisateurs doivent avoir des crédits d'utilisation
 * pour limiter leur compte et une recharge automatique une fois les crédits
 * à 0 »).
 *
 * MODÈLE À DEUX ÉTAGES :
 *   - le PORTEFEUILLE (lib/billing/wallet.ts) est le réservoir d'argent réel :
 *     il ne sert PLUS qu'à la clé API gen3 (recharges Chariow, gains, achat
 *     de pots de crédits) ;
 *   - les CRÉDITS sont la réserve consommable du compte : chaque période de
 *     30 jours ouvre un pot inclus selon le plan (Pro 2 000 F, Entreprise
 *     20 000 F, Gratuit 0 — les clés API sont de toute façon réservées au
 *     plan Pro ou supérieur). Tout l'usage facturé (tokens API g3a_,
 *     exécutions) passe par ce pot.
 *
 * RECHARGE AUTOMATIQUE : quand le pot restant ne couvre plus une réservation,
 * un nouveau pot est acheté AUTOMATIQUEMENT depuis le portefeuille (débit
 * idempotent `credits_recharge_<userId>_<n>_<periodStart>`) et le compte
 * continue sans intervention. Portefeuille lui aussi à sec → erreur
 * InsufficientCreditsError → HttpError 402 côté routes : l'utilisateur doit
 * recharger son portefeuille (page /billing).
 *
 * IDEMPOTENCE : chaque opération (réservation, règlement, libération, achat
 * de pot) est journalisée dans creditsJournal par référence exacte — deux
 * livraisons concurrentes ne doublent jamais un débit ni une réservation.
 *
 * MODE LIBRE (GEN3IA_BILLING_ENABLED absent/≠ « true », défaut production) :
 * aucune réservation, aucun débit, aucun blocage — les primitives deviennent
 * des no-ops fail-soft et les exécutions ne consomment pas de crédits.
 */

const CREDITS_COLLECTION = "userCredits";
const JOURNAL_COLLECTION = "creditsJournal";

/** Période de crédits : 30 jours glissants à partir de l'ouverture. */
const PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

/** Pot inclus mensuel du plan Pro (unités mineures XAF × 100 = 2 000 FCFA). */
export const CREDITS_PRO_MINOR_DEFAULT = 200000;
/** Pot inclus mensuel du plan Entreprise (= 20 000 FCFA). */
export const CREDITS_ENTREPRISE_MINOR_DEFAULT = 2000000;
/** Pot acheté par recharge automatique quand aucun pot inclus n'est défini (= 5 000 FCFA). */
export const CREDITS_AUTO_RECHARGE_MINOR_DEFAULT = 500000;

/** Lit un entier d'env borné — valeur absente/invalide → défaut. */
function entierEnv(name: string, defaut: number, min: number, max: number): number {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed) || parsed <= 0) return defaut;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

/**
 * Pot inclus mensuel selon le plan. Gratuit : 0 — la clé API g3a_ est de
 * toute façon réservée au plan Pro ou supérieur (entitlement api_keys).
 */
export function includedCreditsMinorForPlan(planId: string): number {
  switch (planId) {
    case "pro":
      return entierEnv("GEN3IA_CREDITS_PRO_MINOR", CREDITS_PRO_MINOR_DEFAULT, 0, 100_000_000);
    case "entreprise":
      return entierEnv("GEN3IA_CREDITS_ENTREPRISE_MINOR", CREDITS_ENTREPRISE_MINOR_DEFAULT, 0, 1_000_000_000);
    default:
      return 0;
  }
}

/** Taille du pot acheté par recharge automatique. */
export function autoRechargePotMinor(planId: string): number {
  const included = includedCreditsMinorForPlan(planId);
  if (included > 0) return included;
  return entierEnv("GEN3IA_CREDITS_AUTO_RECHARGE_MINOR", CREDITS_AUTO_RECHARGE_MINOR_DEFAULT, 1, 1_000_000_000);
}

/** Recharge automatique activable par env (défaut : ACTIVE — demande utilisateur). */
export function autoRechargeEnabled(): boolean {
  return process.env.GEN3IA_CREDITS_AUTO_RECHARGE !== "false";
}

export interface CreditState {
  userId: string;
  planId: string;
  periodStartMs: number;
  periodEndMs: number;
  /** Pot courant de la période (inclus + pots achetés, base cumulée). */
  potMinor: number;
  /** Consommation réelle cumulée de la période. */
  usedMinor: number;
  /** Réservations en cours (encours non réglé). */
  reservedMinor: number;
  autoRechargeEnabled: boolean;
  /** Taille du pot acheté à chaque recharge automatique. */
  autoRechargeAmountMinor: number;
  rechargesThisPeriod: number;
  currency: string;
}

/** Reste disponible du pot (pot − consommé − réservé). */
export function remainingMinor(state: CreditState): number {
  return Math.max(0, state.potMinor - state.usedMinor - state.reservedMinor);
}

/** Crédits épuisés ET recharge automatique impossible (portefeuille à sec). */
export class InsufficientCreditsError extends Error {
  constructor(
    message: string,
    readonly remainingMinor: number,
    readonly potSizeMinor: number,
  ) {
    super(message);
    this.name = "InsufficientCreditsError";
  }
}

function creditsRef(userId: string) {
  if (!userId?.trim()) throw new Error("Credits require a userId.");
  return adminDb.collection(CREDITS_COLLECTION).doc(userId);
}

function toMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (value && typeof (value as { toMillis?: unknown }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function parseState(userId: string, data: Record<string, unknown> | undefined): CreditState {
  return {
    userId,
    planId: String(data?.planId ?? "gratuit"),
    periodStartMs: toMillis(data?.periodStartMs),
    periodEndMs: toMillis(data?.periodEndMs),
    potMinor: Number(data?.potMinor ?? 0),
    usedMinor: Number(data?.usedMinor ?? 0),
    reservedMinor: Number(data?.reservedMinor ?? 0),
    autoRechargeEnabled: data?.autoRechargeEnabled !== false,
    autoRechargeAmountMinor: Number(data?.autoRechargeAmountMinor ?? 0),
    rechargesThisPeriod: Number(data?.rechargesThisPeriod ?? 0),
    currency: String(data?.currency ?? WALLET_CURRENCY),
  };
}

/**
 * État courant des crédits : création paresseuse à la première utilisation et
 * réinitialisation automatique à l'expiration de la période de 30 jours
 * (nouveau pot inclus, compteurs à zéro). Transactionnel : deux requêtes
 * concurrentes ne doublent jamais l'ouverture ni la réinitialisation.
 */
export async function getCreditState(userId: string): Promise<CreditState> {
  const planState = await getPlanState(userId);
  const planId = planState.planId;
  const included = includedCreditsMinorForPlan(planId);
  const now = Date.now();
  const ref = creditsRef(userId);

  const { state, created } = await adminDb.runTransaction(async (tx): Promise<{ state: CreditState; created: boolean }> => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? parseState(userId, snap.data() as Record<string, unknown>) : null;
    if (existing && existing.periodEndMs > now) {
      return { state: existing, created: false };
    }
    const fresh: CreditState = {
      userId,
      planId,
      periodStartMs: now,
      periodEndMs: now + PERIOD_MS,
      potMinor: included,
      usedMinor: 0,
      reservedMinor: 0,
      autoRechargeEnabled: autoRechargeEnabled(),
      autoRechargeAmountMinor: autoRechargePotMinor(planId),
      rechargesThisPeriod: 0,
      currency: WALLET_CURRENCY,
    };
    tx.set(ref, { ...fresh, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { state: fresh, created: true };
  });

  void created;
  return state;
}

export type CreditsReservation =
  | { kind: "reserved"; state: CreditState }
  | { kind: "recharged_and_reserved"; state: CreditState; rechargeMinor: number }
  | { kind: "free_mode" }
  | { kind: "unfunded"; state: CreditState };

/**
 * RÉSERVATION de crédits avant exécution (cycle identique au portillon) :
 * pot restant suffisant → réservation ; sinon RECHARGE AUTOMATIQUE depuis le
 * portefeuille puis réservation ; portefeuille à sec → `unfunded` (la route
 * répond 402). Échec d'infrastructure → fail-open journalisé (jamais de
 * blocage pour une panne wallet — même philosophie que le portillon).
 */
export async function reserveCredits(params: {
  userId: string;
  amountMinor: number;
  reference: string;
  metadata?: Record<string, string>;
}): Promise<CreditsReservation> {
  if (!BILLING_ENABLED) return { kind: "free_mode" };
  if (!Number.isSafeInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error("Credits amount must be a positive integer in minor currency units.");
  }
  if (!params.reference.trim()) throw new Error("Credits reservation reference is required.");

  let state = await getCreditState(params.userId);

  // 1. Tentative directe : le pot restant suffit.
  const direct = await tryReserve(params.userId, params.reference, params.amountMinor, params.metadata);
  if (direct !== null) return { kind: "reserved", state: direct };

  // 2. Recharge automatique : achat d'un nouveau pot depuis le portefeuille.
  if (state.autoRechargeEnabled) {
    const potSize = state.autoRechargeAmountMinor || autoRechargePotMinor(state.planId);
    const rechargeReference = `credits_recharge_${params.userId}_${state.rechargesThisPeriod + 1}_${state.periodStartMs}`;
    try {
      await debitWalletForCredits({
        userId: params.userId,
        amountMinor: potSize,
        reference: rechargeReference,
        metadata: { ...params.metadata, potMinor: String(potSize), reason: "credits_auto_recharge" },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? "");
      if (!/insufficient|balance/i.test(message)) {
        // Panne d'infrastructure wallet : fail-open (exécution non facturée).
        console.error("[credits] recharge automatique indisponible (fail-open) :", message);
        return { kind: "free_mode" };
      }
      throw new InsufficientCreditsError(
        `Crédits d'utilisation épuisés et recharge automatique impossible : solde du portefeuille insuffisant pour un pot de ${(potSize / 100).toLocaleString("fr-FR")} ${WALLET_CURRENCY}. Rechargez votre portefeuille Gen3ia (page /billing) pour reprendre.`,
        remainingMinor(state),
        potSize,
      );
    }
    state = await bumpPotAfterDebit(params.userId, rechargeReference, potSize, state.periodStartMs, state);
    const afterRecharge = await tryReserve(params.userId, params.reference, params.amountMinor, params.metadata);
    if (afterRecharge !== null) {
      return { kind: "recharged_and_reserved", state: afterRecharge, rechargeMinor: potSize };
    }
  }

  throw new InsufficientCreditsError(
    `Crédits d'utilisation insuffisants : ${(remainingMinor(state) / 100).toLocaleString("fr-FR")} ${WALLET_CURRENCY} restants, ${(params.amountMinor / 100).toLocaleString("fr-FR")} requis.`,
    remainingMinor(state),
    state.autoRechargeAmountMinor,
  );
}

/** Réservation directe dans le pot (null si le reste est insuffisant). */
async function tryReserve(
  userId: string,
  reference: string,
  amountMinor: number,
  metadata?: Record<string, string>,
): Promise<CreditState | null> {
  const ref = creditsRef(userId);
  const journal = adminDb.collection(JOURNAL_COLLECTION).doc(`credits_res_${reference}`);
  return adminDb.runTransaction(async (tx): Promise<CreditState | null> => {
    const [snap, journalSnap] = await Promise.all([tx.get(ref), tx.get(journal)]);
    if (journalSnap.exists) {
      return snap.exists ? parseState(userId, snap.data() as Record<string, unknown>) : null;
    }
    const state = snap.exists ? parseState(userId, snap.data() as Record<string, unknown>) : null;
    if (!state) return null;
    if (remainingMinor(state) < amountMinor) return null;
    const next: CreditState = { ...state, reservedMinor: state.reservedMinor + amountMinor };
    tx.update(ref, {
      reservedMinor: next.reservedMinor,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.create(journal, {
      userId,
      type: "credits_reservation",
      reference,
      amountMinor,
      metadata: metadata ?? {},
      createdAt: FieldValue.serverTimestamp(),
    });
    return next;
  });
}

/**
 * Applique l'achat de pot APRÈS le débit wallet réussi (débit idempotent côté
 * wallet) : le pot n'est augmenté qu'une seule fois par référence (journal
 * `credits_pot_<reference>`) — un crash entre le débit et l'augmentation se
 * répare tout seul à la tentative suivante, qui rejoue le même numéro de
 * recharge (débit déjà joué → no-op, pot → augmenté une fois).
 */
async function bumpPotAfterDebit(
  userId: string,
  rechargeReference: string,
  potSizeMinor: number,
  periodStartMs: number,
  previous: CreditState,
): Promise<CreditState> {
  const ref = creditsRef(userId);
  const journal = adminDb.collection(JOURNAL_COLLECTION).doc(`credits_pot_${rechargeReference}`);
  return adminDb.runTransaction(async (tx): Promise<CreditState> => {
    const [snap, journalSnap] = await Promise.all([tx.get(ref), tx.get(journal)]);
    const state = snap.exists ? parseState(userId, snap.data() as Record<string, unknown>) : previous;
    if (journalSnap.exists) return state;
    tx.update(ref, {
      // Le pot repart de la consommation déjà réalisée : le reste devient exactement potSize.
      potMinor: state.usedMinor + potSizeMinor,
      rechargesThisPeriod: state.rechargesThisPeriod + 1,
      periodStartMs: state.periodStartMs || periodStartMs,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.create(journal, {
      userId,
      type: "credits_recharge",
      reference: rechargeReference,
      amountMinor: potSizeMinor,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { ...state, potMinor: state.usedMinor + potSizeMinor, rechargesThisPeriod: state.rechargesThisPeriod + 1 };
  });
}

/**
 * RÈGLEMENT au réel mesuré (plafonné à la réservation — le dépassement est
 * absorbé par la plateforme, contrat identique au portillon) : la réservation
 * est libérée et la consommation réelle incrémentée, une seule fois par
 * référence. Fail-soft : une panne de règlement ne dégrade jamais le résultat
 * de l'exécution (l'écart reste traçable via creditsJournal).
 */
export async function settleCredits(params: {
  userId: string;
  reference: string;
  reservedMinor: number;
  actualChargeMinor: number;
  metadata?: Record<string, string>;
}): Promise<void> {
  if (!BILLING_ENABLED) return;
  if (params.actualChargeMinor > params.reservedMinor) {
    throw new Error("Actual charge exceeds the reserved credits; settlement is blocked to protect concurrent reservations.");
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
        reservedMinor: Math.max(0, state.reservedMinor - params.reservedMinor),
        usedMinor: Math.min(state.potMinor, state.usedMinor + params.actualChargeMinor),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.create(journal, {
        userId: params.userId,
        type: "credits_settlement",
        reference: params.reference,
        amountMinor: params.actualChargeMinor,
        reservedMinor: params.reservedMinor,
        metadata: params.metadata ?? {},
        createdAt: FieldValue.serverTimestamp(),
      });
    });
  } catch (error) {
    console.error(
      "[credits] règlement impossible (fail-soft) :",
      error instanceof Error ? error.message : error,
    );
  }
}

/** ÉCHEC de l'exécution → libération de la réservation (jamais débité pour un crash). */
export async function releaseCredits(params: {
  userId: string;
  reference: string;
  reservedMinor: number;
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
      reservedMinor: Math.max(0, state.reservedMinor - params.reservedMinor),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.create(journal, {
      userId: params.userId,
      type: "credits_release",
      reference: params.reference,
      amountMinor: params.reservedMinor,
      createdAt: FieldValue.serverTimestamp(),
    });
  });
}

/** Snapshot public (route /api/billing/credits, page /billing). */
export interface PublicCreditState {
  planId: string;
  periodStartMs: number;
  periodEndMs: number;
  potMinor: number;
  usedMinor: number;
  reservedMinor: number;
  remainingMinor: number;
  autoRechargeEnabled: boolean;
  autoRechargeAmountMinor: number;
  rechargesThisPeriod: number;
  currency: string;
}

export function toPublicCreditState(state: CreditState): PublicCreditState {
  return {
    planId: state.planId,
    periodStartMs: state.periodStartMs,
    periodEndMs: state.periodEndMs,
    potMinor: state.potMinor,
    usedMinor: state.usedMinor,
    reservedMinor: state.reservedMinor,
    remainingMinor: remainingMinor(state),
    autoRechargeEnabled: state.autoRechargeEnabled,
    autoRechargeAmountMinor: state.autoRechargeAmountMinor,
    rechargesThisPeriod: state.rechargesThisPeriod,
    currency: state.currency,
  };
}
