/**
 * CONFIGURATION DES WIDGETS DE PAIEMENT DIRECT CHARIOW (données pures).
 *
 * Module importable côté client ET côté tests (aucune API DOM, aucun secret —
 * les identifiants produits sont publics : ils figurent dans le code d'embed
 * officiel de la boutique). La source de vérité serveur reste
 * lib/billing/plans.ts ; ce fichier reflète les produits publiés et sert au
 * rendu des widgets sur /billing.
 */

/** Boutique Chariow officielle Gen3ia (data-store-domain du code d'embed). */
export const CHARIOW_STORE_DOMAIN = "xdaagetk.mychariow.shop";

/** Produits payants publiés, prêts pour le paiement direct (NOUVEAU SYSTÈME). */
export interface ChariowPlanWidget {
  productId: string;
  label: string;
  note: string;
}

/**
 * NOUVEAU SYSTÈME D'ABONNEMENT : seuls les produits réellement publiés au bon
 * prix figurent ici.
 *  - Pro 9 750 FCFA (prd_svqonju7) — INCHANGÉ ;
 *  - Atelier Complet 995 000 FCFA (prd_646qpmge, ex-« Modèle Sur-Mesure ») ;
 *  - Entreprise 65 000 FCFA : produit à créer dans le dashboard Chariow —
 *    l'ANCIEN produit prd_v76f5kjl (325 000 FCFA) ne doit PAS être affiché
 *    sous le nouveau prix (le checkout facture le prix boutique) ; le widget
 *    apparaîtra quand le nouveau produit sera publié, et la route
 *    /api/billing/plans/checkout (body {planId:"entreprise"}) reste la voie
 *    de paiement dès configuration (env CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID).
 *  - Atelier Standard 15 000 F / Performance 35 000 F : mêmes voie et règle
 *    (env CHARIOW_ATELIER_STANDARD_PRODUCT_ID / CHARIOW_ATELIER_PERFORMANCE_PRODUCT_ID).
 */
export const CHARIOW_PLAN_WIDGETS: readonly ChariowPlanWidget[] = [
  {
    productId: "prd_svqonju7",
    label: "Plan Pro — 9 750 FCFA",
    note: "Agent Master, priorité P2P, RAG chiffré, clés API — 2 000 F de crédits inclus, 5 € offerts au premier abonnement",
  },
  {
    productId: "prd_646qpmge",
    label: "Atelier Complet (clé en main) — 995 000 FCFA",
    note: "Entraînement complet de votre IA dans l'Arène d'Ondes, paquet d'ondes autonome livré (abonnement individuel Atelier)",
  },
] as const;

/**
 * Widget de RECHARGE DU WALLET API (paiement direct boutique). Hors grille
 * tarifaire : ce produit crédite le solde XAF du portefeuille — le webhook
 * Pulse reconnaît ses ventes par identifiant produit (défaut serveur
 * CHARIOW_TOPUP_PRODUCT_DEFAULT dans lib/billing/chariow.ts, surcharge
 * CHARIOW_TOPUP_PRODUCT_ID). Le produit doit être facturé en XAF côté Chariow.
 *
 * MONTANT LIBRE (choix opérateur) : le produit Chariow est configuré en prix
 * libre — c'est l'utilisateur qui choisit le montant de sa recharge sur la
 * page de paiement. Le webhook crédite le MONTANT RÉEL de la vente
 * (payload.sale.amount.value → applyTopup amountMinor), jamais un montant
 * prédéfini : aucun plafond ni palier n'est imposé par le code.
 */
export const CHARIOW_TOPUP_WIDGET: ChariowPlanWidget = {
  productId: "prd_llfosdp1",
  label: "Recharge Wallet API",
  note: "Choisis toi-même le montant de ta recharge, paie par Mobile Money ou carte — le crédit est ajouté automatiquement à ton solde après paiement (webhook Chariow)",
} as const;

/**
 * Widgets d'ACHAT DIRECT D'ESPACE DE STOCKAGE (boutique officielle). Hors
 * grille : chaque achat accorde une licence PERMANENTE de quota additionnel
 * (pas d'abonnement, pas de renouvellement, fichiers conservés) — le webhook
 * Pulse reconnaît ses ventes par identifiant produit (lib/storage/licences.ts,
 * surcharge env CHARIOW_ESPACE_100/600_PRODUCT_ID) et étend le quota du compte
 * rapproché par l'e-mail du client Chariow.
 *
 * Quantités et prix ALIGNÉS sur les produits réellement publiés (vitrine
 * vérifiée le 2026-10-25) : « 100Go » 3 000 FCFA, « 600Go » 6 000 FCFA.
 */
export const CHARIOW_ESPACE_WIDGETS: readonly ChariowPlanWidget[] = [
  {
    productId: "prd_645l06yr",
    label: "Espace 100 Go — 3 000 FCFA",
    note: "+100 Go de stockage PERMANENT ajoutés à ton compte dès le paiement (webhook Chariow). Paie avec l'e-mail de ton compte Gen3ia.",
  },
  {
    productId: "prd_vkequ0dn",
    label: "Espace 600 Go — 6 000 FCFA",
    note: "+600 Go de stockage PERMANENT ajoutés à ton compte dès le paiement (webhook Chariow). Paie avec l'e-mail de ton compte Gen3ia.",
  },
] as const;

/** URLs officielles du loader widget (script + feuille de style). */
export const WIDGET_SCRIPT_SRC = "https://js.chariowcdn.com/v1/widget.min.js";
export const WIDGET_STYLE_HREF = "https://js.chariowcdn.com/v1/widget.min.css";
