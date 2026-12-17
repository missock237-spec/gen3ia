import { describe, expect, it } from "vitest";

import {
  EUR_XAF_RATE,
  PLAN_ORDER,
  PLANS,
  eurToXaf,
  formatPlanPrice,
  isKnownPlanId,
  planCheckoutMetadata,
  resolvePlanProductId,
  toPublicPlan,
  type PlanEntitlement,
} from "./plans";

/**
 * NOUVEAU SYSTÈME D'ABONNEMENT (demande utilisateur) : trois paliers de
 * plateforme — Gratuit 0 F, Pro 9 750 F/mois (14,86 €), Entreprise
 * 65 000 F/mois (99,09 €). L'ancien palier « modele-sur-mesure » quitte la
 * grille : son produit boutique (prd_646qpmge, 995 000 F) devient le prix
 * complet de l'Atelier Gen3 (lib/billing/atelier.ts). L'ancien produit
 * Entreprise 325 000 F n'est PAS réutilisé à l'affichage 65 000 F : la carte
 * reste consultable seulement tant que le nouveau produit n'est pas branché.
 * Les entitlements s'emboîtent (chaque plan inclut tous les droits des plans
 * inférieurs) ; le portefeuille est le réservoir exclusif de la clé API gen3.
 */

describe("grille tarifaire (prix boutique Chariow)", () => {
  it("couvre exactement les 3 paliers dans l'ordre d'affichage", () => {
    expect(PLAN_ORDER).toEqual(["gratuit", "pro", "entreprise"]);
    expect(isKnownPlanId("modele-sur-mesure")).toBe(false);
  });

  it("facture les prix XAF du nouveau système (0 / 9 750 / 65 000 FCFA)", () => {
    expect(PLANS.gratuit.priceXaf).toBe(0);
    expect(PLANS.pro.priceXaf).toBe(9750);
    expect(PLANS.entreprise.priceXaf).toBe(65000);
  });

  it("correspond aux tarifs affichés (0 / 14,86 / 99,09 €)", () => {
    expect(PLANS.gratuit.priceEur).toBe(0);
    expect(PLANS.pro.priceEur).toBe(14.86);
    expect(PLANS.entreprise.priceEur).toBe(99.09);
  });

  it("calibre la périodicité : gratuit libre, paliers payants en licences 30 jours", () => {
    expect(PLANS.gratuit.cycle).toBe("gratuit");
    expect(PLANS.gratuit.accessDays).toBeNull();
    expect(PLANS.pro.cycle).toBe("mensuel");
    expect(PLANS.pro.accessDays).toBe(30);
    expect(PLANS.entreprise.cycle).toBe("mensuel");
    expect(PLANS.entreprise.accessDays).toBe(30);
  });

  it("aligne les prix XAF sur la parité fixe EUR→XAF (tolérance boutique ±1 %)", () => {
    for (const planId of PLAN_ORDER) {
      const plan = PLANS[planId];
      if (plan.priceEur === 0) continue;
      const ratio = plan.priceXaf / plan.priceEur;
      expect(ratio).toBeGreaterThan(EUR_XAF_RATE * 0.99);
      expect(ratio).toBeLessThan(EUR_XAF_RATE * 1.01);
    }
  });

  it("convertit un prix EUR en XAF arrondi à la dizaine", () => {
    expect(eurToXaf(15)).toBe(9840);
    expect(eurToXaf(500)).toBe(327980);
  });

  it("ne creuse pas de mur commercial : le saut Pro→Entreprise reste sous ×7", () => {
    const saut = PLANS.entreprise.priceXaf / PLANS.pro.priceXaf;
    expect(saut).toBeGreaterThan(1);
    expect(saut).toBeLessThan(7);
  });
});

describe("hiérarchie des fonctionnalités (entitlements)", () => {
  it("donne le plan gratuit aux micro-agents seulement", () => {
    expect(PLANS.gratuit.entitlements).toEqual(["micro_agents"]);
  });

  it("ouvre l'Agent Master, la priorité P2P, le RAG chiffré, les datasets et les clés API au plan Pro", () => {
    for (const entitlement of ["agent_master", "p2p_priority", "rag_chiffre", "datasets_api", "api_keys"] as PlanEntitlement[]) {
      expect(PLANS.pro.entitlements).toContain(entitlement);
    }
  });

  it("réserve le mesh privé, le multi-postes et le support prioritaire au plan Entreprise", () => {
    for (const entitlement of ["private_mesh", "multi_postes", "support_prioritaire"] as PlanEntitlement[]) {
      expect(PLANS.entreprise.entitlements).toContain(entitlement);
      expect(PLANS.pro.entitlements).not.toContain(entitlement);
    }
  });

  it("emboîte chaque plan dans le suivant (aucun droit perdu en montant de gamme)", () => {
    for (let i = 1; i < PLAN_ORDER.length; i++) {
      const lower = PLANS[PLAN_ORDER[i - 1]].entitlements;
      const upper = PLANS[PLAN_ORDER[i]].entitlements;
      for (const entitlement of lower) {
        expect(upper).toContain(entitlement);
      }
    }
  });
});

describe("résolution des produits Chariow", () => {
  it("tombe sur le produit boutique publié pour le Pro", () => {
    delete process.env.CHARIOW_PLAN_PRO_PRODUCT_ID;
    delete process.env.CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID;
    expect(resolvePlanProductId("pro")).toBe("prd_svqonju7");
  });

  it("rend l'Entreprise NON achetable tant que le nouveau produit 65 000 F n'est pas branché", () => {
    delete process.env.CHARIOW_PLAN_PRO_PRODUCT_ID;
    delete process.env.CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID;
    expect(resolvePlanProductId("entreprise")).toBeNull();
    expect(toPublicPlan("pro", null).purchasable).toBe(true);
    expect(toPublicPlan("entreprise", null).purchasable).toBe(false);
  });

  it("devient achetable dès que le produit Entreprise est configuré par env", () => {
    process.env.CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID = "prd_entreprise_65000";
    try {
      expect(resolvePlanProductId("entreprise")).toBe("prd_entreprise_65000");
      expect(toPublicPlan("entreprise", null).purchasable).toBe(true);
    } finally {
      delete process.env.CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID;
    }
  });

  it("privilégie la variable d'environnement sur le produit par défaut", () => {
    process.env.CHARIOW_PLAN_PRO_PRODUCT_ID = "prd_custom_pro";
    try {
      expect(resolvePlanProductId("pro")).toBe("prd_custom_pro");
    } finally {
      delete process.env.CHARIOW_PLAN_PRO_PRODUCT_ID;
    }
  });

  it("rejette un identifiant de plan inconnu", () => {
    expect(isKnownPlanId("pro")).toBe(true);
    expect(isKnownPlanId("gratuit")).toBe(true);
    expect(isKnownPlanId("diamond")).toBe(false);
    expect(isKnownPlanId(42)).toBe(false);
  });
});

describe("visites de paiement rattachées à la plateforme", () => {
  it("tague chaque checkout plan_subscription avec le plan et l'utilisateur", () => {
    const metadata = planCheckoutMetadata("pro", "user-123");
    expect(metadata.gen3ia_product).toBe("plan_subscription");
    expect(metadata.plan_id).toBe("pro");
    expect(metadata.user_id).toBe("user-123");
  });

  it("affiche le prix en FCFA avec l'équivalent EUR", () => {
    expect(formatPlanPrice("gratuit")).toBe("0 FCFA");
    expect(formatPlanPrice("pro")).toContain("9 750 FCFA");
    expect(formatPlanPrice("pro")).toContain("14,86 €");
    expect(formatPlanPrice("pro")).toContain("/ mois");
    expect(formatPlanPrice("entreprise")).toContain("65 000 FCFA");
  });

  it("marque l'offre courante sur la carte publique", () => {
    const card = toPublicPlan("pro", "pro");
    expect(card.current).toBe(true);
    const other = toPublicPlan("entreprise", "pro");
    expect(other.current).toBe(false);
  });
});
