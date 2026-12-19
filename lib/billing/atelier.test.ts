import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ATELIER GEN3 — abonnement INDIVIDUEL d'entraînement d'IA (axe découplé des
 * paliers plateforme) — contrat :
 *
 *  1. Catalogue : 4 niveaux (decouverte 0 F / standard 15 000 F / performance
 *     35 000 F / complet 995 000 F), cycles gratuit / 30 jours / 30 jours / unique ;
 *  2. Quotas réels du Training Studio mappés par niveau (30/500/2000 min par
 *     mois, projets, stockage, jobs simultanés) + bonus achats de minutes ;
 *  3. État : Découverte implicite sans abonnement, expiration → retour Découverte ;
 *  4. Activation idempotente par référence de vente, fenêtres empilées,
 *     prix complet SANS expiration ;
 *  5. Métadonnées de checkout taguées atelier_subscription.
 */

const fake = vi.hoisted(() => {
  const store = new Map<string, Record<string, unknown>>();

  function doc(path: string) {
    return {
      async get() {
        const data = store.get(path);
        return {
          exists: data !== undefined,
          data: () => data,
          get: (field: string) => (data as Record<string, unknown> | undefined)?.[field],
        };
      },
      async create(value: Record<string, unknown>) {
        if (store.has(path)) throw new Error("already-exists");
        store.set(path, { ...value });
      },
      async update(patch: Record<string, unknown>) {
        const current = store.get(path);
        if (!current) throw new Error("No document to update");
        store.set(path, { ...current, ...patch });
      },
      async set(patch: Record<string, unknown>, _opts?: { merge?: boolean }) {
        store.set(path, { ...(store.get(path) ?? {}), ...patch });
      },
    };
  }

  const adminDb = {
    collection: (name: string) => ({ doc: (id: string) => doc(`${name}/${id}`) }),
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn({
        get: (ref: { get: () => Promise<unknown> }) => ref.get(),
        create: (ref: { create: (v: Record<string, unknown>) => Promise<void> }, data: Record<string, unknown>) => ref.create(data),
        update: (ref: { update: (p: Record<string, unknown>) => Promise<void> }, patch: Record<string, unknown>) => ref.update(patch),
        set: (ref: { set: (p: Record<string, unknown>, o?: { merge?: boolean }) => Promise<void> }, patch: Record<string, unknown>, opts?: { merge?: boolean }) => ref.set(patch, opts),
      });
    },
  };

  return { store, adminDb, reset: () => store.clear() };
});

vi.mock("@/lib/r2fs", () => ({
  FieldValue: { serverTimestamp: () => "SERVER_TS" },
}));
vi.mock("@/lib/firebase/admin", () => ({ adminDb: fake.adminDb }));

import {
  ATELIER_MINUTES_TOPUP,
  ATELIER_OFFERS,
  ATELIER_ORDER,
  activateAtelierFromLicense,
  activateAtelierFromSale,
  activateAtelierMinutesFromSale,
  atelierCheckoutMetadata,
  atelierMinutesCheckoutMetadata,
  atelierTrainingQuotas,
  defaultAtelierState,
  formatAtelierPrice,
  getAtelierState,
  hasAtelierEntitlement,
  isKnownAtelierOfferId,
  resolveAtelierMinutesProductId,
  resolveAtelierProductId,
  toPublicAtelierOffer,
} from "./atelier";

const DAY_MS = 24 * 60 * 60 * 1000;
const MO = 1_048_576;

beforeEach(() => {
  fake.reset();
  delete process.env.CHARIOW_ATELIER_STANDARD_PRODUCT_ID;
  delete process.env.CHARIOW_ATELIER_PERFORMANCE_PRODUCT_ID;
  delete process.env.CHARIOW_ATELIER_COMPLET_PRODUCT_ID;
});

describe("catalogue de l'Atelier (offre individuelle, indépendante des paliers)", () => {
  it("couvre exactement les 4 niveaux dans l'ordre d'affichage", () => {
    expect(ATELIER_ORDER).toEqual(["decouverte", "standard", "performance", "complet"]);
  });

  it("facture les prix du nouveau système (0 / 15 000 / 35 000 / 995 000 FCFA)", () => {
    expect(ATELIER_OFFERS.decouverte.priceXaf).toBe(0);
    expect(ATELIER_OFFERS.standard.priceXaf).toBe(15_000);
    expect(ATELIER_OFFERS.performance.priceXaf).toBe(35_000);
    expect(ATELIER_OFFERS.complet.priceXaf).toBe(995_000);
  });

  it("calibre la périodicité : découverte libre, mensuels 30 jours, complet SANS expiration", () => {
    expect(ATELIER_OFFERS.decouverte.cycle).toBe("gratuit");
    expect(ATELIER_OFFERS.standard.accessDays).toBe(30);
    expect(ATELIER_OFFERS.performance.accessDays).toBe(30);
    expect(ATELIER_OFFERS.complet.cycle).toBe("unique");
    expect(ATELIER_OFFERS.complet.accessDays).toBeNull();
  });

  it("emboîte les droits de chaque niveau dans le suivant (cumulatifs)", () => {
    for (let i = 1; i < ATELIER_ORDER.length; i++) {
      const lower = ATELIER_OFFERS[ATELIER_ORDER[i - 1]].entitlements;
      const upper = ATELIER_OFFERS[ATELIER_ORDER[i]].entitlements;
      for (const entitlement of lower) {
        expect(upper).toContain(entitlement);
      }
    }
  });

  it("mappE les quotas réels du Training Studio par niveau (30 / 500 / 2000 min)", () => {
    const d = atelierTrainingQuotas(defaultAtelierState("u1"));
    expect(d.maxTrainingMinutesPerMonth).toBe(30);
    expect(d.maxProjects).toBe(10);
    expect(d.maxStorageBytes).toBe(2 * 1024 * MO);
    expect(d.maxConcurrentJobs).toBe(1);
    expect(d.maxUploadBytes).toBe(200 * MO);

    const s = ATELIER_OFFERS.standard.quotas;
    expect(s.maxTrainingMinutesPerMonth).toBe(500);
    expect(s.maxProjects).toBe(25);
    expect(s.maxStorageBytes).toBe(5 * 1024 * MO);

    const p = ATELIER_OFFERS.performance.quotas;
    expect(p.maxTrainingMinutesPerMonth).toBe(2000);
    expect(p.maxProjects).toBe(50);
    expect(p.maxStorageBytes).toBe(20 * 1024 * MO);
    expect(p.maxConcurrentJobs).toBe(2);

    // Le complet est piloté par l'équipe : mêmes plafonds que la performance.
    expect(ATELIER_OFFERS.complet.quotas).toEqual(p);
  });

  it("ouvre les datasets du projet et le monde virtuel au Standard, le monde virtuel PRIORITAIRE à la Performance", () => {
    const d = defaultAtelierState("u1");
    expect(hasAtelierEntitlement(d, "atelier_datasets")).toBe(false);
    expect(hasAtelierEntitlement(d, "atelier_monde_virtuel")).toBe(false);
    expect(hasAtelierEntitlement(d, "atelier_monde_virtuel_prioritaire")).toBe(false);

    const s = { ...defaultAtelierState("u1"), level: "standard" as const };
    expect(hasAtelierEntitlement(s, "atelier_datasets")).toBe(true);
    expect(hasAtelierEntitlement(s, "atelier_monde_virtuel")).toBe(true);
    expect(hasAtelierEntitlement(s, "atelier_monde_virtuel_prioritaire")).toBe(false);

    const p = { ...defaultAtelierState("u1"), level: "performance" as const };
    expect(hasAtelierEntitlement(p, "atelier_monde_virtuel_prioritaire")).toBe(true);
    expect(hasAtelierEntitlement(p, "atelier_datasets")).toBe(true);
  });
});

describe("résolution des produits Chariow de l'Atelier", () => {
  it("tombe sur le produit boutique publié pour le prix complet (prd_646qpmge)", () => {
    expect(resolveAtelierProductId("complet")).toBe("prd_646qpmge");
  });

  it("rend standard et performance NON achetables tant que leurs produits ne sont pas créés", () => {
    expect(resolveAtelierProductId("standard")).toBeNull();
    expect(resolveAtelierProductId("performance")).toBeNull();
    expect(toPublicAtelierOffer("standard", null).purchasable).toBe(false);
    expect(toPublicAtelierOffer("performance", null).purchasable).toBe(false);
  });

  it("devient achetable dès que les produits sont configurés par env", () => {
    process.env.CHARIOW_ATELIER_STANDARD_PRODUCT_ID = "prd_atelier_std";
    process.env.CHARIOW_ATELIER_PERFORMANCE_PRODUCT_ID = "prd_atelier_perf";
    try {
      expect(resolveAtelierProductId("standard")).toBe("prd_atelier_std");
      expect(toPublicAtelierOffer("performance", null).purchasable).toBe(true);
    } finally {
      delete process.env.CHARIOW_ATELIER_STANDARD_PRODUCT_ID;
      delete process.env.CHARIOW_ATELIER_PERFORMANCE_PRODUCT_ID;
    }
  });

  it("affiche les prix en FCFA et marque le niveau courant", () => {
    expect(formatAtelierPrice("decouverte")).toBe("0 FCFA");
    expect(formatAtelierPrice("standard")).toContain("15 000 FCFA");
    expect(formatAtelierPrice("complet")).toContain("/ modèle");
    const card = toPublicAtelierOffer("standard", "standard");
    expect(card.current).toBe(true);
    expect(toPublicAtelierOffer("complet", "standard").current).toBe(false);
    expect(isKnownAtelierOfferId("standard")).toBe(true);
    expect(isKnownAtelierOfferId("vip")).toBe(false);
  });
});

describe("état Atelier (Découverte implicite, expiration)", () => {
  it("renvoie la Découverte implicite sans document (phase gratuite maîtrisée)", async () => {
    const state = await getAtelierState("u1");
    expect(state.level).toBe("decouverte");
    expect(state.active).toBe(true);
    expect(state.source).toBe("gratuit");
    expect(hasAtelierEntitlement(state, "atelier_decouverte")).toBe(true);
    expect(hasAtelierEntitlement(state, "atelier_standard")).toBe(false);
  });

  it("retombe sur la Découverte après expiration (grâce de 3 jours passée)", async () => {
    fake.store.set("userPlans/u1", {
      atelierId: "standard",
      atelierActive: true,
      atelierSource: "checkout",
      atelierActivatedAt: Date.now() - 40 * DAY_MS,
      atelierExpiresAt: Date.now() - 4 * DAY_MS,
    });
    const state = await getAtelierState("u1");
    expect(state.active).toBe(false);
    expect(state.level).toBe("decouverte");
  });

  it("garde le niveau actif pendant la grâce de 3 jours", async () => {
    fake.store.set("userPlans/u1", {
      atelierId: "performance",
      atelierActive: true,
      atelierSource: "checkout",
      atelierActivatedAt: Date.now() - 32 * DAY_MS,
      atelierExpiresAt: Date.now() - 1 * DAY_MS,
    });
    const state = await getAtelierState("u1");
    expect(state.active).toBe(true);
    expect(state.level).toBe("performance");
    expect(hasAtelierEntitlement(state, "atelier_performance")).toBe(true);
  });
});

describe("activation idempotente (ventes et licences Chariow)", () => {
  it("active un niveau pour 30 jours à partir d'une vente, journal atelier_<saleId>", async () => {
    const before = Date.now();
    const result = await activateAtelierFromSale({ userId: "u1", offerId: "standard", saleId: "sal_at1", source: "checkout" });
    expect(result.kind).toBe("activated");
    if (result.kind !== "activated") return;
    expect(result.state.level).toBe("standard");
    expect(result.state.expiresAt! - before).toBeGreaterThan(29 * DAY_MS);
    expect(fake.store.has("planActivations/atelier_sal_at1")).toBe(true);
    const state = await getAtelierState("u1");
    expect(state.level).toBe("standard");
  });

  it("est idempotent : la même vente re-délivrée ne prolonge pas l'accès", async () => {
    await activateAtelierFromSale({ userId: "u1", offerId: "standard", saleId: "sal_at2", source: "checkout" });
    const doc = fake.store.get("userPlans/u1")!;
    const firstExpiry = doc.atelierExpiresAt as number;

    const second = await activateAtelierFromSale({ userId: "u1", offerId: "standard", saleId: "sal_at2", source: "checkout" });
    expect(second.kind).toBe("duplicate");
    if (second.kind !== "duplicate") return;
    expect(second.state.expiresAt).toBe(firstExpiry);
    expect(fake.store.get("userPlans/u1")!.atelierExpiresAt).toBe(firstExpiry);
  });

  it("empile un renouvellement anticipé sur la fin de la fenêtre courante", async () => {
    await activateAtelierFromSale({ userId: "u1", offerId: "standard", saleId: "sal_at3", source: "checkout" });
    const currentExpiry = fake.store.get("userPlans/u1")!.atelierExpiresAt as number;

    const renewal = await activateAtelierFromSale({ userId: "u1", offerId: "standard", saleId: "sal_at4", source: "checkout" });
    expect(renewal.kind).toBe("activated");
    if (renewal.kind !== "activated") return;
    expect(renewal.state.expiresAt! - currentExpiry).toBeGreaterThan(29 * DAY_MS);
    expect(renewal.state.expiresAt! - currentExpiry).toBeLessThan(31 * DAY_MS);
  });

  it("active le prix complet par licence sans expiration (référence atelierlic_<clé>)", async () => {
    const result = await activateAtelierFromLicense({ userId: "u1", offerId: "complet", licenseKey: "LIC-COMPLETE-1" });
    expect(result.kind).toBe("activated");
    if (result.kind !== "activated") return;
    expect(result.state.level).toBe("complet");
    expect(result.state.expiresAt).toBeNull();
    expect(fake.store.has("planActivations/atelierlic_LIC-COMPLETE-1")).toBe(true);
  });

  it("ignore un niveau inconnu (pas d'écriture)", async () => {
    const result = await activateAtelierFromSale({ userId: "u1", offerId: "vip", saleId: "sal_x", source: "checkout" });
    expect(result.kind).toBe("ignored");
    expect(fake.store.has("userPlans/u1")).toBe(false);
  });
});

describe("métadonnées de checkout (webhook Pulse)", () => {
  it("tague chaque checkout atelier_subscription avec le niveau et l'utilisateur", () => {
    const metadata = atelierCheckoutMetadata("standard", "user-123");
    expect(metadata.gen3ia_product).toBe("atelier_subscription");
    expect(metadata.offer_id).toBe("standard");
    expect(metadata.user_id).toBe("user-123");
  });

  it("tague le checkout d'achat additionnel de minutes (atelier_topup)", () => {
    const metadata = atelierMinutesCheckoutMetadata("user-123");
    expect(metadata.gen3ia_product).toBe("atelier_topup");
    expect(metadata.addon_id).toBe("atelier-minutes");
    expect(metadata.user_id).toBe("user-123");
  });
});

describe("ACHAT ADDITIONNEL DE MINUTES (50 € = +1 000 min/mois au plan actuel)", () => {
  it("prix fixe 32 800 FCFA (50 €) et +1 000 minutes par bloc", () => {
    expect(ATELIER_MINUTES_TOPUP.priceXaf).toBe(32_800);
    expect(ATELIER_MINUTES_TOPUP.priceEur).toBe(50);
    expect(ATELIER_MINUTES_TOPUP.bonusMinutesPerMonth).toBe(1000);
    expect(ATELIER_MINUTES_TOPUP.accessDays).toBe(30);
  });

  it("produit Chariow à créer : non achetable tant que l'env n'est pas posée", () => {
    delete process.env.CHARIOW_ATELIER_MINUTES_PRODUCT_ID;
    expect(resolveAtelierMinutesProductId()).toBeNull();
    process.env.CHARIOW_ATELIER_MINUTES_PRODUCT_ID = "prd_atelier_min";
    try {
      expect(resolveAtelierMinutesProductId()).toBe("prd_atelier_min");
    } finally {
      delete process.env.CHARIOW_ATELIER_MINUTES_PRODUCT_ID;
    }
  });

  it("un achat ajoute +1 000 min/mois au niveau ACTUEL (decouverte → 1 030, standard → 1 500)", async () => {
    const result = await activateAtelierMinutesFromSale({ userId: "u1", saleId: "sal_min1" });
    expect(result.kind).toBe("activated");
    if (result.kind !== "activated") return;
    expect(result.state.minutesBonusBlocks).toBe(1);
    const quotas = atelierTrainingQuotas(result.state);
    // Découverte (30 min) + 1 000 = 1 030 min/mois.
    expect(quotas.maxTrainingMinutesPerMonth).toBe(1030);
    // Standard (500 min) + 1 000 = 1 500 min/mois.
    const standard = { ...result.state, level: "standard" as const };
    expect(atelierTrainingQuotas(standard).maxTrainingMinutesPerMonth).toBe(1500);
    expect(fake.store.has("planActivations/ateliermin_sal_min1")).toBe(true);
  });

  it("les blocs S'EMPILENT (2 achats = +2 000 min) et partagent une fenêtre de 30 jours", async () => {
    await activateAtelierMinutesFromSale({ userId: "u1", saleId: "sal_min2" });
    const second = await activateAtelierMinutesFromSale({ userId: "u1", saleId: "sal_min3" });
    expect(second.kind).toBe("activated");
    if (second.kind !== "activated") return;
    expect(second.state.minutesBonusBlocks).toBe(2);
    const quotas = atelierTrainingQuotas(second.state);
    expect(quotas.maxTrainingMinutesPerMonth).toBe(30 + 2 * 1000);
    expect(second.state.minutesBonusExpiresAt).toBeGreaterThan(Date.now() + 29 * DAY_MS);
  });

  it("est idempotent : la même vente re-délivrée n'ajoute pas un second bloc", async () => {
    await activateAtelierMinutesFromSale({ userId: "u1", saleId: "sal_min4" });
    const duplicate = await activateAtelierMinutesFromSale({ userId: "u1", saleId: "sal_min4" });
    expect(duplicate.kind).toBe("duplicate");
    if (duplicate.kind !== "duplicate") return;
    expect(duplicate.state.minutesBonusBlocks).toBe(1);
    expect(fake.store.get("userPlans/u1")!.atelierMinutesBonusBlocks).toBe(1);
  });

  it("bloc expiré → le bonus retombe au quota de base", async () => {
    fake.store.set("userPlans/u1", {
      atelierMinutesBonusBlocks: 3,
      atelierMinutesBonusExpiresAt: Date.now() - 1000,
    });
    const state = await getAtelierState("u1");
    expect(state.minutesBonusBlocks).toBe(3);
    const quotas = atelierTrainingQuotas(state);
    expect(quotas.maxTrainingMinutesPerMonth).toBe(30); // Découverte sans bonus
  });
});
