import { FieldValue } from "@/lib/r2fs";
import { adminDb } from "@/lib/firebase/admin";

/**
 * ATELIER GEN3 — abonnement INDIVIDUEL d'entraînement d'IA des utilisateurs
 * (axe découplé des paliers de plateforme : il s'achète seul, quel que soit
 * le plan Gratuit / Pro / Entreprise).
 *
 * Quatre niveaux tarifés sur les quotas que le Training Studio applique déjà
 * côté serveur (lib/training/quotas.ts — minutes d'entraînement par mois,
 * projets, stockage, jobs simultanés) :
 *
 *  - decouverte   : 0 F        — niveau implicite (phase gratuite maîtrisée,
 *                                quotas actuels : 60 min/mois, 10 projets, 2 Go) ;
 *  - standard     : 15 000 F   — 240 min/mois, 25 projets, 5 Go, exports de
 *                                paquets d'ondes (licence 30 jours, renouvelable) ;
 *  - performance  : 35 000 F   — 600 min/mois, 50 projets, 20 Go, 2 jobs,
 *                                priorité de file, -20 % sur le prix complet
 *                                (licence 30 jours, renouvelable) ;
 *  - complet      : 995 000 F  — entraînement clé en main livré en paquet
 *                                d'ondes autonome (achat unique, sans expiration).
 *
 * Même mécanique financière que les plans (lib/billing/abonnements.ts) :
 * journal idempotent planActivations par référence de vente
 * (`atelier_${saleId}` ou `atelierlic_${licenseKey}`) et état consultable
 * dans le document userPlans/{userId} (champs atelier*). La fenêtre des
 * niveaux mensuels s'empile à la fin de la fenêtre courante, grâce de
 * 3 jours identique aux plans, expiration implicite → retour à « decouverte ».
 *
 * Produits Chariow : le prix complet existe déjà (prd_646qpmge). Les niveaux
 * standard et performance attendent leurs produits boutique (env
 * CHARIOW_ATELIER_STANDARD_PRODUCT_ID / CHARIOW_ATELIER_PERFORMANCE_PRODUCT_ID)
 * — purchasable reste false tant qu'ils ne sont pas configurés, et la carte
 * reste consultable seulement.
 */

const PLANS_COLLECTION = "userPlans";
const ACTIVATIONS_COLLECTION = "planActivations";

/** Identifiant d'un niveau de l'Atelier. */
export type AtelierOfferId = "decouverte" | "standard" | "performance" | "complet";

/** Identifiant de l'achat additionnel de minutes d'entraînement. */
export const ATELIER_MINUTES_ADDON_ID = "atelier-minutes";

/** Droits d'accès de l'axe Atelier (cumulatifs : standard inclut decouverte). */
export type AtelierEntitlement =
  | "atelier_decouverte"
  | "atelier_standard"
  | "atelier_performance"
  | "atelier_complet"
  /** Utilisation des DATASETS DU PROJET pour l'entraînement (import hub + lineage). */
  | "atelier_datasets"
  /** Utilisation du MONDE VIRTUEL d'entraînement (scènes simulées réalistes). */
  | "atelier_monde_virtuel"
  /** MONDE VIRTUEL PRIORITAIRE : +2 de priorité dans les files de dispatch. */
  | "atelier_monde_virtuel_prioritaire";

/** Quotas d'entraînement d'un niveau (mappés sur lib/training/quotas.ts). */
export interface AtelierTrainingQuotas {
  /** Minutes d'entraînement (exécution réelle) par mois civil. */
  maxTrainingMinutesPerMonth: number;
  /** Projets d'entraînement actifs par utilisateur. */
  maxProjects: number;
  /** Stockage total du Studio par utilisateur (octets). */
  maxStorageBytes: number;
  /** Jobs d'entraînement simultanés (queued + running). */
  maxConcurrentJobs: number;
  /** Taille maximale d'un téléversement (octets). */
  maxUploadBytes: number;
  /** Taille maximale d'un import hub Hugging Face / Kaggle (octets). */
  maxHubImportBytes: number;
}

const MO = 1_048_576;

export interface AtelierOfferDefinition {
  id: AtelierOfferId;
  name: string;
  priceXaf: number;
  cycle: "gratuit" | "mensuel" | "unique";
  /** Durée d'accès après paiement en jours (null = sans expiration). */
  accessDays: number | null;
  productIdEnv: string;
  /** Produit déjà publié dans la boutique (repli par défaut). */
  defaultProductId: string | null;
  entitlements: AtelierEntitlement[];
  audience: string;
  features: string[];
  quotas: AtelierTrainingQuotas;
  highlight: boolean;
}

/** Produit boutique du prix complet (déjà publié : « Entraînez vos modèles »). */
const COMPLET_PRODUCT_ID = "prd_646qpmge";

export const ATELIER_OFFERS: Record<AtelierOfferId, AtelierOfferDefinition> = {
  decouverte: {
    id: "decouverte",
    name: "Atelier Découverte",
    priceXaf: 0,
    cycle: "gratuit",
    accessDays: null,
    productIdEnv: "CHARIOW_ATELIER_DECOUVERTE_PRODUCT_ID",
    defaultProductId: null,
    entitlements: ["atelier_decouverte"],
    audience: "Premiers pas : entraîner une petite IA personnelle",
    features: [
      "30 minutes d'entraînement par mois",
      "10 projets, 2 Go de stockage, 1 job simultané",
      "Rapports d'entraînement de l'Arène d'Ondes",
    ],
    quotas: {
      maxTrainingMinutesPerMonth: 30,
      maxProjects: 10,
      maxStorageBytes: 2 * 1024 * MO,
      maxConcurrentJobs: 1,
      maxUploadBytes: 200 * MO,
      maxHubImportBytes: 500 * MO,
    },
    highlight: false,
  },
  standard: {
    id: "standard",
    name: "Atelier Standard",
    priceXaf: 15000,
    cycle: "mensuel",
    accessDays: 30,
    productIdEnv: "CHARIOW_ATELIER_STANDARD_PRODUCT_ID",
    defaultProductId: null,
    entitlements: ["atelier_decouverte", "atelier_standard", "atelier_datasets", "atelier_monde_virtuel"],
    audience: "Créateurs et chercheurs : entraîner sérieusement son IA",
    features: [
      "500 minutes d'entraînement par mois",
      "25 projets, 5 Go de stockage",
      "Datasets du projet + monde virtuel d'entraînement",
      "Exports de paquets d'ondes dans la limite du stockage",
    ],
    quotas: {
      maxTrainingMinutesPerMonth: 500,
      maxProjects: 25,
      maxStorageBytes: 5 * 1024 * MO,
      maxConcurrentJobs: 1,
      maxUploadBytes: 500 * MO,
      maxHubImportBytes: 2000 * MO,
    },
    highlight: true,
  },
  performance: {
    id: "performance",
    name: "Atelier Performance",
    priceXaf: 35000,
    cycle: "mensuel",
    accessDays: 30,
    productIdEnv: "CHARIOW_ATELIER_PERFORMANCE_PRODUCT_ID",
    defaultProductId: null,
    entitlements: [
      "atelier_decouverte",
      "atelier_standard",
      "atelier_datasets",
      "atelier_monde_virtuel",
      "atelier_performance",
      "atelier_monde_virtuel_prioritaire",
    ],
    audience: "Power users : volume, parallélisme et priorité de file",
    features: [
      "2 000 minutes d'entraînement par mois",
      "50 projets, 20 Go de stockage, 2 jobs simultanés",
      "MONDE VIRTUEL PRIORITAIRE : vos entraînements passent devant",
      "Priorité de file d'entraînement et -20 % sur le prix complet",
    ],
    quotas: {
      maxTrainingMinutesPerMonth: 2000,
      maxProjects: 50,
      maxStorageBytes: 20 * 1024 * MO,
      maxConcurrentJobs: 2,
      maxUploadBytes: 1000 * MO,
      maxHubImportBytes: 5000 * MO,
    },
    highlight: false,
  },
  complet: {
    id: "complet",
    name: "Atelier Complet (clé en main)",
    priceXaf: 995000,
    cycle: "unique",
    accessDays: null,
    productIdEnv: "CHARIOW_ATELIER_COMPLET_PRODUCT_ID",
    defaultProductId: COMPLET_PRODUCT_ID,
    entitlements: [
      "atelier_decouverte",
      "atelier_standard",
      "atelier_datasets",
      "atelier_monde_virtuel",
      "atelier_performance",
      "atelier_monde_virtuel_prioritaire",
      "atelier_complet",
    ],
    audience: "Entreprises et labos : modèle dédié livré en paquet d'ondes",
    features: [
      "Entraînement complet pris en charge par l'équipe gen3",
      "Benchmark reproductible avant / après (corpus jamais vus)",
      "Paquet d'ondes autonome livré clé en main, contrat de réversibilité",
    ],
    quotas: ATELIER_PERFORMANCE_QUOTAS(),
    highlight: false,
  },
};

/** Quotas du niveau performance (référence du niveau « complet »). */
function ATELIER_PERFORMANCE_QUOTAS(): AtelierTrainingQuotas {
  return {
    maxTrainingMinutesPerMonth: 2000,
    maxProjects: 50,
    maxStorageBytes: 20 * 1024 * MO,
    maxConcurrentJobs: 2,
    maxUploadBytes: 1000 * MO,
    maxHubImportBytes: 5000 * MO,
  };
}

export const ATELIER_ORDER: readonly AtelierOfferId[] = ["decouverte", "standard", "performance", "complet"];

/** Fenêtre de grâce post-expiration (alignée sur les plans : 3 jours). */
export const ATELIER_GRACE_PERIOD_DAYS = 3;

/**
 * ACHAT ADDITIONNEL DE MINUTES (demande utilisateur) : 50 € par achat =
 * +1 000 minutes d'entraînement / mois supplémentaires AU PLAN ACTUEL.
 * Prix fixe en XAF à parité CFA (50 × 655,957 → arrondi aux dizaines =
 * 32 800 F). Produit Chariow à créer ; purchasable reste false tant que
 * CHARIOW_ATELIER_MINUTES_PRODUCT_ID n'est pas configuré. Chaque achat empile
 * un bloc valable 30 jours (renouvelable), au-dessus du quota du niveau.
 */
export const ATELIER_MINUTES_TOPUP = {
  id: ATELIER_MINUTES_ADDON_ID,
  name: "Minutes d'entraînement supplémentaires",
  /** 50 € en XAF (parité fixe, arrondi aux dizaines). */
  priceXaf: 32800,
  priceEur: 50,
  /** Minutes mensuelles ajoutées PAR BLOC acheté. */
  bonusMinutesPerMonth: 1000,
  /** Durée de validité de chaque bloc (30 jours, s'empile). */
  accessDays: 30,
  productIdEnv: "CHARIOW_ATELIER_MINUTES_PRODUCT_ID",
  defaultProductId: null as string | null,
} as const;

export interface AtelierState {
  userId: string;
  level: AtelierOfferId;
  active: boolean;
  source: "checkout" | "licence" | "gratuit";
  activatedAt: number;
  expiresAt: number | null;
  lastSaleId: string | null;
  lastLicenseKey: string | null;
  /** Nombre de blocs de +1 000 min/mois actifs (achats additionnels 50 €). */
  minutesBonusBlocks: number;
  /** Expiration de la fenêtre des blocs de minutes (null = aucun bloc). */
  minutesBonusExpiresAt: number | null;
}

/** État par défaut : Découverte implicite (phase gratuite maîtrisée du Studio). */
export function defaultAtelierState(userId: string): AtelierState {
  return {
    userId,
    level: "decouverte",
    active: true,
    source: "gratuit",
    activatedAt: Date.now(),
    expiresAt: null,
    lastSaleId: null,
    lastLicenseKey: null,
    minutesBonusBlocks: 0,
    minutesBonusExpiresAt: null,
  };
}

function atelierDocRef(userId: string) {
  if (!userId?.trim()) throw new Error("Atelier requires a userId.");
  return adminDb.collection(PLANS_COLLECTION).doc(userId);
}

function toMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (value && typeof (value as { toMillis?: unknown }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

/** Vérifie qu'un identifiant de niveau Atelier connu a bien été passé (entrée utilisateur). */
export function isKnownAtelierOfferId(value: unknown): value is AtelierOfferId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ATELIER_OFFERS, value);
}

/** Minutes bonus actives : 1 000 par bloc acheté (50 €), fenêtre non expirée. */
export function activeMinutesBonusBlocks(state: AtelierState): number {
  if (state.minutesBonusBlocks <= 0) return 0;
  if (state.minutesBonusExpiresAt != null && state.minutesBonusExpiresAt <= Date.now()) return 0;
  return state.minutesBonusBlocks;
}

/** État Atelier courant (Découverte implicite sans document ni abonnement actif). */
export async function getAtelierState(userId: string): Promise<AtelierState> {
  const snap = await atelierDocRef(userId).get();
  if (!snap.exists) return defaultAtelierState(userId);
  const data = snap.data() ?? {};
  const expiresAt = data.atelierExpiresAt != null ? toMillis(data.atelierExpiresAt) : null;
  const active = expiresAt == null ? true : expiresAt + ATELIER_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000 > Date.now();
  const storedLevel = isKnownAtelierOfferId(data.atelierId) ? data.atelierId : "decouverte";
  return {
    userId,
    level: active ? storedLevel : "decouverte",
    active,
    source: (data.atelierSource as AtelierState["source"]) ?? "gratuit",
    activatedAt: toMillis(data.atelierActivatedAt),
    expiresAt,
    lastSaleId: data.atelierLastSaleId != null ? String(data.atelierLastSaleId) : null,
    lastLicenseKey: data.atelierLastLicenseKey != null ? String(data.atelierLastLicenseKey) : null,
    minutesBonusBlocks: Number(data.atelierMinutesBonusBlocks ?? 0),
    minutesBonusExpiresAt: data.atelierMinutesBonusExpiresAt != null ? toMillis(data.atelierMinutesBonusExpiresAt) : null,
  };
}

export type AtelierActivationResult =
  | { kind: "activated"; state: AtelierState }
  | { kind: "duplicate"; state: AtelierState }
  | { kind: "ignored"; reason: "unknown_offer" };

/** Active (ou étend) l'accès à un niveau de l'Atelier après une vente Chariow. */
export async function activateAtelierFromSale(params: {
  userId: string;
  offerId: string;
  saleId: string;
  source?: AtelierState["source"];
}): Promise<AtelierActivationResult> {
  if (!isKnownAtelierOfferId(params.offerId)) return { kind: "ignored", reason: "unknown_offer" };
  const definition = ATELIER_OFFERS[params.offerId];
  const saleId = params.saleId.trim();
  return activateAtelier(params.userId, definition, `atelier_${saleId}`, saleId, null, params.source ?? "checkout");
}

/** Active l'accès via une clé de licence Chariow déjà payée (type « license »). */
export async function activateAtelierFromLicense(params: {
  userId: string;
  offerId: string;
  licenseKey: string;
}): Promise<AtelierActivationResult> {
  if (!isKnownAtelierOfferId(params.offerId)) return { kind: "ignored", reason: "unknown_offer" };
  const definition = ATELIER_OFFERS[params.offerId];
  const licenseKey = params.licenseKey.trim();
  return activateAtelier(params.userId, definition, `atelierlic_${licenseKey}`, null, licenseKey, "licence");
}

async function activateAtelier(
  userId: string,
  definition: AtelierOfferDefinition,
  reference: string,
  saleId: string | null,
  licenseKey: string | null,
  source: AtelierState["source"],
): Promise<AtelierActivationResult> {
  const docRef = atelierDocRef(userId);
  const activationRef = adminDb.collection(ACTIVATIONS_COLLECTION).doc(reference);

  const outcome = await adminDb.runTransaction(async (tx): Promise<{ state: AtelierState; created: boolean }> => {
    const [activationSnap, docSnap] = await Promise.all([tx.get(activationRef), tx.get(docRef)]);

    // Déjà activée : pas de prolongation (idempotence financière).
    if (activationSnap.exists) {
      const existing = docSnap.data() ?? {};
      const level = isKnownAtelierOfferId(existing.atelierId) ? existing.atelierId : "decouverte";
      const expiresAt = existing.atelierExpiresAt != null ? toMillis(existing.atelierExpiresAt) : null;
      return {
        created: false,
        state: {
          userId,
          level,
          active: expiresAt == null || expiresAt + ATELIER_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000 > Date.now(),
          source: (existing.atelierSource as AtelierState["source"]) ?? source,
          activatedAt: toMillis(existing.atelierActivatedAt),
          expiresAt,
          lastSaleId: existing.atelierLastSaleId != null ? String(existing.atelierLastSaleId) : null,
          lastLicenseKey: existing.atelierLastLicenseKey != null ? String(existing.atelierLastLicenseKey) : null,
          minutesBonusBlocks: Number(existing.atelierMinutesBonusBlocks ?? 0),
          minutesBonusExpiresAt: existing.atelierMinutesBonusExpiresAt != null ? toMillis(existing.atelierMinutesBonusExpiresAt) : null,
        },
      };
    }

    // L'accès s'empile à partir de la fin de la fenêtre courante ; expiration
    // passée → repart de maintenant (identique aux plans).
    const previous = docSnap.data() ?? {};
    const previousExpires = previous.atelierExpiresAt != null ? toMillis(previous.atelierExpiresAt) : null;
    const base = definition.accessDays == null
      ? null
      : Math.max(Date.now(), previousExpires ?? 0) + definition.accessDays * 24 * 60 * 60 * 1000;
    const activatedAt = toMillis(previous.atelierActivatedAt) || Date.now();

    const next: AtelierState = {
      userId,
      level: definition.id,
      active: true,
      source,
      activatedAt,
      expiresAt: base,
      lastSaleId: saleId,
      lastLicenseKey: licenseKey,
      minutesBonusBlocks: Number(previous.atelierMinutesBonusBlocks ?? 0),
      minutesBonusExpiresAt: previous.atelierMinutesBonusExpiresAt != null ? toMillis(previous.atelierMinutesBonusExpiresAt) : null,
    };

    tx.create(activationRef, {
      userId,
      offerId: definition.id,
      reference,
      saleId,
      licenseKey,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(docRef, {
      atelierId: definition.id,
      atelierActive: true,
      atelierSource: source,
      atelierActivatedAt: activatedAt,
      atelierExpiresAt: base,
      atelierLastSaleId: saleId,
      atelierLastLicenseKey: licenseKey,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { state: next, created: true };
  });

  return outcome.created ? { kind: "activated", state: outcome.state } : { kind: "duplicate", state: outcome.state };
}

/** Vérifie un droit Atelier (cumulatif : chaque niveau inclut les inférieurs). */
export function hasAtelierEntitlement(state: AtelierState, entitlement: AtelierEntitlement): boolean {
  return ATELIER_OFFERS[state.level].entitlements.includes(entitlement);
}

/** Quotas d'entraînement réels du niveau courant (source des overrides Studio). */
export function atelierTrainingQuotas(state: AtelierState): AtelierTrainingQuotas {
  const base = ATELIER_OFFERS[state.level].quotas;
  const blocks = activeMinutesBonusBlocks(state);
  if (blocks <= 0) return base;
  // Chaque bloc acheté (50 €) ajoute +1 000 minutes / mois AU PLAN ACTUEL.
  return { ...base, maxTrainingMinutesPerMonth: base.maxTrainingMinutesPerMonth + blocks * ATELIER_MINUTES_TOPUP.bonusMinutesPerMonth };
}

/** Résout l'identifiant produit Chariow d'un niveau (env → fallback boutique). */
export function resolveAtelierProductId(offer: AtelierOfferId): string | null {
  const definition = ATELIER_OFFERS[offer];
  const configured = process.env[definition.productIdEnv]?.trim();
  if (configured) return configured;
  return definition.defaultProductId;
}

/** Résout l'identifiant produit Chariow de l'achat additionnel de minutes. */
export function resolveAtelierMinutesProductId(): string | null {
  const configured = process.env[ATELIER_MINUTES_TOPUP.productIdEnv]?.trim();
  if (configured) return configured;
  return ATELIER_MINUTES_TOPUP.defaultProductId;
}

/**
 * Active un bloc de +1 000 min/mois (achat additionnel 50 €) après une vente
 * Chariow — référence idempotente `ateliermin_{saleId}`. Les blocs s'empilent
 * (chaque achat ajoute un bloc) et partagent une fenêtre de 30 jours qui
 * repart de la fin de la fenêtre courante (renouvellement sans perte).
 */
export async function activateAtelierMinutesFromSale(params: {
  userId: string;
  saleId: string;
}): Promise<AtelierActivationResult> {
  const saleId = params.saleId.trim();
  return activateMinutesBonus(params.userId, `ateliermin_${saleId}`, saleId, null, "checkout");
}

/** Active un bloc de minutes via une clé de licence Chariow déjà payée. */
export async function activateAtelierMinutesFromLicense(params: {
  userId: string;
  licenseKey: string;
}): Promise<AtelierActivationResult> {
  const licenseKey = params.licenseKey.trim();
  return activateMinutesBonus(params.userId, `atelierminlic_${licenseKey}`, null, licenseKey, "licence");
}

async function activateMinutesBonus(
  userId: string,
  reference: string,
  saleId: string | null,
  licenseKey: string | null,
  source: AtelierState["source"],
): Promise<AtelierActivationResult> {
  const docRef = atelierDocRef(userId);
  const activationRef = adminDb.collection(ACTIVATIONS_COLLECTION).doc(reference);

  const outcome = await adminDb.runTransaction(async (tx): Promise<{ state: AtelierState; created: boolean }> => {
    const [activationSnap, docSnap] = await Promise.all([tx.get(activationRef), tx.get(docRef)]);
    if (activationSnap.exists) {
      const existing = docSnap.data() ?? {};
      const level = isKnownAtelierOfferId(existing.atelierId) ? existing.atelierId : "decouverte";
      const expiresAt = existing.atelierExpiresAt != null ? toMillis(existing.atelierExpiresAt) : null;
      return {
        created: false,
        state: {
          userId,
          level,
          active: expiresAt == null || expiresAt + ATELIER_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000 > Date.now(),
          source: (existing.atelierSource as AtelierState["source"]) ?? source,
          activatedAt: toMillis(existing.atelierActivatedAt),
          expiresAt,
          lastSaleId: existing.atelierLastSaleId != null ? String(existing.atelierLastSaleId) : null,
          lastLicenseKey: existing.atelierLastLicenseKey != null ? String(existing.atelierLastLicenseKey) : null,
          minutesBonusBlocks: Number(existing.atelierMinutesBonusBlocks ?? 0),
          minutesBonusExpiresAt: existing.atelierMinutesBonusExpiresAt != null ? toMillis(existing.atelierMinutesBonusExpiresAt) : null,
        },
      };
    }

    const previous = docSnap.data() ?? {};
    const previousBlocks = Number(previous.atelierMinutesBonusBlocks ?? 0);
    const previousBonusExpiry = previous.atelierMinutesBonusExpiresAt != null ? toMillis(previous.atelierMinutesBonusExpiresAt) : null;
    // Les blocs s'empilent ; la fenêtre commune repart de la fin de la fenêtre
    // courante (ou de maintenant si expirée).
    const bonusExpiry = Math.max(Date.now(), previousBonusExpiry ?? 0) + ATELIER_MINUTES_TOPUP.accessDays * 24 * 60 * 60 * 1000;

    const state = await getAtelierState(userId);
    const next: AtelierState = {
      ...state,
      minutesBonusBlocks: previousBlocks + 1,
      minutesBonusExpiresAt: bonusExpiry,
    };

    tx.create(activationRef, {
      userId,
      addonId: ATELIER_MINUTES_ADDON_ID,
      reference,
      saleId,
      licenseKey,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(docRef, {
      atelierMinutesBonusBlocks: next.minutesBonusBlocks,
      atelierMinutesBonusExpiresAt: bonusExpiry,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { state: next, created: true };
  });

  return outcome.created ? { kind: "activated", state: outcome.state } : { kind: "duplicate", state: outcome.state };
}

/** Libellé prix affichable : « 15 000 FCFA / mois » (aligné sur formatPlanPrice). */
export function formatAtelierPrice(offer: AtelierOfferId): string {
  const definition = ATELIER_OFFERS[offer];
  if (definition.priceXaf === 0) return "0 FCFA";
  const xaf = definition.priceXaf.toLocaleString("fr-FR").replace(/[\u202F\u00A0]/g, " ");
  const suffix = definition.cycle === "mensuel" ? " / mois" : definition.cycle === "unique" ? " / modèle" : "";
  return `${xaf} FCFA${suffix}`;
}

/** Formulaire public (sans secret) sérialisable vers l'UI /billing. */
export interface PublicAtelierOffer {
  id: AtelierOfferId;
  name: string;
  priceLabel: string;
  cycle: AtelierOfferDefinition["cycle"];
  audience: string;
  features: string[];
  quotas: AtelierTrainingQuotas;
  highlight: boolean;
  purchasable: boolean;
  current: boolean;
}

export function toPublicAtelierOffer(offer: AtelierOfferId, activeLevel: AtelierOfferId | null): PublicAtelierOffer {
  const definition = ATELIER_OFFERS[offer];
  return {
    id: offer,
    name: definition.name,
    priceLabel: formatAtelierPrice(offer),
    cycle: definition.cycle,
    audience: definition.audience,
    features: definition.features,
    quotas: definition.quotas,
    highlight: definition.highlight,
    purchasable: offer === "decouverte" || resolveAtelierProductId(offer) != null,
    current: activeLevel === offer,
  };
}

/**
 * Métadonnées Chariow apposées à chaque visite de paiement Atelier créée par
 * la plateforme : le webhook Pulse identifie la vente comme un abonnement
 * Atelier (gen3ia_product = atelier_subscription) et connaît le niveau acheté
 * + l'utilisateur initiateur.
 */
export function atelierCheckoutMetadata(offer: AtelierOfferId, userId: string): Record<string, string> {
  return {
    gen3ia_product: "atelier_subscription",
    offer_id: offer,
    user_id: userId.slice(0, 255),
  };
}

/** Métadonnées du checkout d'achat additionnel de minutes (atelier_topup). */
export function atelierMinutesCheckoutMetadata(userId: string): Record<string, string> {
  return {
    gen3ia_product: "atelier_topup",
    addon_id: ATELIER_MINUTES_ADDON_ID,
    user_id: userId.slice(0, 255),
  };
}

/** Prix du niveau en unités mineures wallet (XAF × 100). */
export function atelierPriceMinor(offer: AtelierOfferId): number {
  return ATELIER_OFFERS[offer].priceXaf * 100;
}
