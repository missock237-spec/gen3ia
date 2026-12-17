/**
 * Catalogue des offres Gen3ia — NOUVEAU SYSTÈME D'ABONNEMENT (3 paliers).
 *
 * Trois offres de plateforme pilotent l'accès aux fonctionnalités :
 *  - gratuit      : 0 FCFA      — micro-agents standards, essaim P2P public.
 *  - pro          : 9 750 FCFA  (≈ 14,86 €) — Agent Master, missions, RAG chiffré
 *                                 perso, clés API g3a_, priorité P2P, crédits
 *                                 d'utilisation inclus (2 000 F/mois).
 *  - entreprise   : 65 000 FCFA (≈ 99,09 €) — tout le Pro + mesh privé,
 *                                 multi-postes (5 sièges), RAG d'équipe, support
 *                                 prioritaire, crédits inclus (20 000 F/mois).
 *
 * L'entraînement d'IA des utilisateurs vit sur un AXE SÉPARÉ et individuel :
 * l'Atelier Gen3 (lib/billing/atelier.ts — Découverte / Standard 15 000 F /
 * Performance 35 000 F / prix complet clé en main 995 000 F, produit
 * prd_646qpmge). L'ancien palier « modele-sur-mesure » disparaît de la grille :
 * son produit boutique devient le prix complet de l'Atelier ; l'ancien produit
 * Entreprise 325 000 F (prd_v76f5kjl) NE doit PAS être réutilisé à l'affichage
 * 65 000 F (le checkout facture le prix boutique, jamais ce fichier) — un
 * nouveau produit à 65 000 F doit être créé puis déclaré via
 * CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID ; tant que ce n'est pas fait, la carte
 * Entreprise reste consultable seulement (purchasable = false).
 *
 * La devise de la boutique Chariow est le XAF (parité fixe : 1 EUR = 655.957 XAF),
 * identique au wallet (lib/billing/wallet.ts) — réservoir exclusif de la clé API
 * gen3 (crédits d'utilisation + recharges, lib/billing/credits.ts).
 *
 * Les identifiants produits restent surchargeables par CHARIOW_PLAN_<PLAN>_PRODUCT_ID
 * (env) ; à défaut chaque plan tombe sur son produit boutique par défaut :
 *  - pro        → prd_svqonju7 (« Plan pro », 9 750 XAF) — INCHANGÉ.
 *
 * Les produits boutique sont des licences one_time : l'accès Pro/Entreprise est
 * accordé 30 jours par licence achetée (renouvelable). Le PREMIER abonnement
 * Pro ou Entreprise d'un utilisateur crédite son portefeuille de 5 € de
 * bienvenue (lib/billing/abonnements.ts → grantWelcomeCreditForProPlan) ;
 * sans abonnement payant, le portefeuille est créé à 0.
 * Une licence achetée hors plateforme s'active via POST /api/billing/plans/licence.
 */

/** Taux EUR → XAF (parité fixe du franc CFA). Surchargeable via CHARIOW_EUR_XAF_RATE. */
export const EUR_XAF_RATE = (() => {
  const parsed = Number(process.env.CHARIOW_EUR_XAF_RATE);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 655.957;
})();

/** Identifiant interne d'un plan. */
export type PlanId = "gratuit" | "pro" | "entreprise";

/** Fonctionnalités gated par abonnement (lib/billing/abonnements.ts fait respecter). */
export type PlanEntitlement =
  | "micro_agents"
  | "agent_master"
  | "apprentissage_modules"
  | "p2p_priority"
  | "rag_chiffre"
  | "datasets_api"
  /** Création de clés API entreprise (`g3a_`) réservée au plan Pro ou supérieur. */
  | "api_keys"
  | "private_mesh"
  | "multi_postes"
  | "support_prioritaire";

export interface PlanDefinition {
  id: PlanId;
  name: string;
  /** Prix affiché en euros (grille commerciale). */
  priceEur: number;
  /** Prix facturé en XAF (devise de la boutique et du wallet), unités entières. */
  priceXaf: number;
  /** Périodicité de facturation : mensuel, unique (à l'unité) ou gratuit. */
  cycle: "gratuit" | "mensuel" | "unique";
  /** Durée d'accès accordée après paiement, en jours (null = sans expiration). */
  accessDays: number | null;
  /** Variable d'environnement du produit Chariow (licence) correspondant. */
  productIdEnv: string;
  /** Produit déjà créé dans la boutique Chariow (fallback de configuration). */
  defaultProductId: string | null;
  /** Fonctionnalités incluses. */
  entitlements: PlanEntitlement[];
  /** Public cible (carte tarifaire). */
  audience: string;
  /** Points d'accès affichés sur la carte tarifaire. */
  features: string[];
  highlight: boolean;
}

// Produit Chariow réellement publié dans la boutique (vérifié via
// GET /products — scripts/chariow_plans_status.mjs). Le dashboard Chariow
// reste la seule voie de création/modification ; ces constantes sont les
// replis par défaut, la variable d'environnement prime toujours.
const PRO_PRODUCT_ID = "prd_svqonju7";
// Ancien produit Entreprise (prd_v76f5kjl, 325 000 XAF) volontairement NON
// réutilisé : le nouveau palier est affiché 65 000 XAF et le checkout facture
// le prix boutique. Créer le nouveau produit puis poser
// CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID=<nouveau prd_*>.
const ENTREPRISE_PRODUCT_ID: string | null = null;

export const PLANS: Record<PlanId, PlanDefinition> = {
  gratuit: {
    id: "gratuit",
    name: "Plan Gratuit",
    priceEur: 0,
    priceXaf: 0,
    cycle: "gratuit",
    accessDays: null,
    productIdEnv: "CHARIOW_PLAN_GRATUIT_PRODUCT_ID",
    defaultProductId: null,
    entitlements: ["micro_agents"],
    audience: "Grand public, curieux, étudiants",
    features: [
      "Accès aux micro-agents standards et au chat Gen3 local",
      "Inférence de base via l'essaim P2P public",
      "200 crédits d'utilisation par jour (chaque requête consomme selon son effort)",
      "Contribution passive au réseau (donnant-donnant)",
    ],
    highlight: false,
  },
  pro: {
    id: "pro",
    name: "Plan Pro",
    priceEur: 14.86,
    priceXaf: 9750,
    cycle: "mensuel",
    accessDays: 30,
    productIdEnv: "CHARIOW_PLAN_PRO_PRODUCT_ID",
    defaultProductId: PRO_PRODUCT_ID,
    entitlements: [
      "micro_agents",
      "agent_master",
      "apprentissage_modules",
      "p2p_priority",
      "rag_chiffre",
      "datasets_api",
      "api_keys",
    ],
    audience: "Développeurs, créateurs, freelances",
    features: [
      "Agent Master, missions d'agents et apprentissage de modules",
      "Priorité de calcul sur l'essaim P2P, RAG local chiffré, API de datasets",
      "Clés API g3a_ : 5,00 € par milliard de tokens (entrant + sortant)",
      "1 500 crédits d'utilisation par jour, recharge automatique depuis le portefeuille",
      "Portefeuille crédité de 5 € au premier abonnement",
    ],
    highlight: true,
  },
  entreprise: {
    id: "entreprise",
    name: "Plan Entreprise",
    // Prix du NOUVEAU produit boutique à créer (voir ENTREPRISE_PRODUCT_ID).
    priceEur: 99.09,
    priceXaf: 65000,
    cycle: "mensuel",
    accessDays: 30,
    productIdEnv: "CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID",
    defaultProductId: ENTREPRISE_PRODUCT_ID,
    entitlements: [
      "micro_agents",
      "agent_master",
      "apprentissage_modules",
      "p2p_priority",
      "rag_chiffre",
      "datasets_api",
      "api_keys",
      "private_mesh",
      "multi_postes",
      "support_prioritaire",
    ],
    audience: "TPE / PME, cabinets, structures locales",
    features: [
      "Tout le Plan Pro pour 5 postes (packs de 5 sièges supplémentaires)",
      "Mesh privé IA 100 % locale (aucune donnée ne sort du parc informatique)",
      "RAG chiffré d'équipe, journaux d'audit, support prioritaire",
      "5 000 crédits d'utilisation par jour, recharge automatique",
      "Une licence Atelier Standard incluse (entraînement des agents métiers)",
    ],
    highlight: false,
  },
};

export const PLAN_ORDER: readonly PlanId[] = ["gratuit", "pro", "entreprise"];

/** Équivalent XAF arrondi d'un prix EUR (parité fixe, borné aux dizaines). */
export function eurToXaf(eur: number): number {
  return Math.round((eur * EUR_XAF_RATE) / 10) * 10;
}

/** Résout l'identifiant produit Chariow d'un plan (env → fallback boutique). */
export function resolvePlanProductId(plan: PlanId): string | null {
  const definition = PLANS[plan];
  const configured = process.env[definition.productIdEnv]?.trim();
  if (configured) return configured;
  return definition.defaultProductId;
}

/** Vérifie qu'un identifiant de plan connu a bien été passé (entrée utilisateur). */
export function isKnownPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PLANS, value);
}

/**
 * Libellé prix affichable : « 9 750 FCFA (14,86 €) / mois ».
 *
 * PERF (harnais lib/perf, re-mesuré) : les prix sont CONSTANTS par palier
 * (PLANS figé au chargement du module) — le libellé formaté (2 × toLocaleString
 * ICU + normalisation) est mémoïsé par palier : premier appel coûteux, ensuite
 * simple lecture de cache (~100× plus rapide) avec sortie strictement identique.
 */
const PLAN_PRICE_LABELS = new Map<PlanId, string>();

export function formatPlanPrice(plan: PlanId): string {
  const cached = PLAN_PRICE_LABELS.get(plan);
  if (cached !== undefined) return cached;
  const definition = PLANS[plan];
  const label = definition.priceXaf === 0
    ? "0 FCFA"
    : (() => {
      // toLocaleString("fr-FR") insère des espaces fines insécables (U+202F/U+00A0)
      // selon la version d'ICU : normalisées en espaces simples pour un rendu
      // stable entre navigateurs et serveur (testés).
      const eur = definition.priceEur.toLocaleString("fr-FR", { maximumFractionDigits: 2 }).replace(/[\u202F\u00A0]/g, " ");
      const xaf = definition.priceXaf.toLocaleString("fr-FR").replace(/[\u202F\u00A0]/g, " ");
      const suffix = definition.cycle === "mensuel" ? " / mois" : definition.cycle === "unique" ? " / modèle" : "";
      return `${xaf} FCFA (${eur} €)${suffix}`;
    })();
  PLAN_PRICE_LABELS.set(plan, label);
  return label;
}

/** Formulaire public (sans secret) sérialisable vers l'UI /billing. */
export interface PublicPlan {
  id: PlanId;
  name: string;
  priceLabel: string;
  cycle: PlanDefinition["cycle"];
  audience: string;
  features: string[];
  highlight: boolean;
  /** false tant que le produit Chariow n'est pas configuré → carte consultable seulement. */
  purchasable: boolean;
  current: boolean;
}

export function toPublicPlan(plan: PlanId, activePlan: PlanId | null): PublicPlan {
  const definition = PLANS[plan];
  return {
    id: plan,
    name: definition.name,
    priceLabel: formatPlanPrice(plan),
    cycle: definition.cycle,
    audience: definition.audience,
    features: definition.features,
    highlight: definition.highlight,
    purchasable: plan === "gratuit" || resolvePlanProductId(plan) != null,
    current: activePlan === plan,
  };
}

/**
 * Métadonnées Chariow apposées à chaque visite de paiement créée par la
 * plateforme : le webhook Pulse identifie la vente comme un abonnement Gen3ia
 * (gen3ia_product = plan_subscription) et connaît le plan acheté + l'utilisateur
 * initiateur — Chariow sait ainsi que la session provient bien de la plateforme.
 */
export function planCheckoutMetadata(plan: PlanId, userId: string): Record<string, string> {
  return {
    gen3ia_product: "plan_subscription",
    plan_id: plan,
    user_id: userId.slice(0, 255),
  };
}
