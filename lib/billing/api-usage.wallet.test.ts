import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FACTURATION API — CYCLE FINANCIER RÉEL (nouveau système — demande
 * utilisateur) : runWithApiTokenBilling enchaîné sur les VRAIES primitives
 * de CRÉDITS D'UTILISATION (lib/billing/credits.ts) et de WALLET
 * (lib/billing/wallet.ts) au-dessus d'un adminDb factice en mémoire :
 *
 *  1. débit au réel via les crédits inclus du plan Pro — le WALLET n'est
 *     PLUS touché par l'usage API (réservoir exclusif de la clé API) ;
 *  2. pot épuisé → RECHARGE AUTOMATIQUE : achat d'un nouveau pot depuis le
 *     portefeuille (débit idempotent) puis réservation ;
 *  3. pot épuisé + portefeuille à sec → HttpError 402 AVANT l'exécution ;
 *  4. échec d'exécution → libération des crédits réservés ;
 *  5. mode libre → aucun I/O, aucun blocage.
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
        get: (ref: { get(): Promise<unknown> }) => ref.get(),
        create: (ref: { create(value: unknown): Promise<unknown> }, value: unknown) => ref.create(value),
        set: (ref: { set(value: unknown, opts?: unknown): Promise<unknown> }, value: unknown, opts?: unknown) => ref.set(value, opts),
        update: (ref: { update(value: unknown): Promise<unknown> }, value: unknown) => ref.update(value),
      });
    },
  };

  return { store, adminDb };
});

vi.mock("@/lib/firebase/admin", () => ({
  adminDb: fake.adminDb,
  getAdminApp: vi.fn(),
  getAdminDb: vi.fn(() => fake.adminDb),
}));

import { runWithApiTokenBilling } from "./api-usage";
import { getWallet } from "./wallet";

const DAY_MS = 24 * 60 * 60 * 1000;
const WALLET_PATH = "userWallets/user-api-1";
const CREDITS_PATH = "userCredits/user-api-1";
const PLANS_PATH = "userPlans/user-api-1";

function seedWallet(balanceMinor: number, extra: Record<string, unknown> = {}): void {
  fake.store.set(WALLET_PATH, {
    userId: "user-api-1",
    currency: "XAF",
    balanceMinor,
    reservedMinor: 0,
    welcomeGranted: true,
    welcomeAmountMinor: 328_000,
    // Cooldown d'alerte déjà consommé : aucun effet de bord de notification
    // dans les tests (le comportement d'alerte est couvert par low-balance.test.ts).
    lowBalanceNotifiedAtMs: Date.now(),
    ...extra,
  });
}

/** Plan Pro actif : ouvre droit au pot inclus de 2 000 F (200 000 minor). */
function seedProPlan(): void {
  fake.store.set(PLANS_PATH, {
    userId: "user-api-1",
    planId: "pro",
    active: true,
    source: "checkout",
    activatedAt: Date.now(),
    expiresAt: Date.now() + 10 * DAY_MS,
  });
}

/** État de crédits pré-positionné (pot inclus Pro 200 000 minor). */
function seedCredits(usedMinor: number, extra: Record<string, unknown> = {}): void {
  fake.store.set(CREDITS_PATH, {
    userId: "user-api-1",
    planId: "pro",
    periodStartMs: Date.now(),
    periodEndMs: Date.now() + 30 * DAY_MS,
    potMinor: 200_000,
    usedMinor,
    reservedMinor: 0,
    autoRechargeEnabled: true,
    autoRechargeAmountMinor: 200_000,
    rechargesThisPeriod: 0,
    currency: "XAF",
    ...extra,
  });
}

function docAt(path: string): Record<string, unknown> | undefined {
  return fake.store.get(path);
}

function billingParams(executionId: string) {
  return {
    userId: "user-api-1",
    apiKeyId: "keyhash-1",
    apiKeyPrefix: "g3a_Ab12Cd",
    endpoint: "POST /api/v1/agents/{agentId}/run",
    objective: "x",
    executionId,
    fn: async () => ({ status: "completed" }),
  } as const;
}

beforeEach(() => {
  fake.store.clear();
  seedProPlan();
});

describe("runWithApiTokenBilling — cycle réel crédits + wallet (nouveau système)", () => {
  it("débit au réel via les CRÉDITS inclus : wallet intact, pot consommé, journal crédits", async () => {
    seedWallet(1_000_000);
    // Mesure réelle = estimation (12 000 in / 24 576 out) → 183 micro€ → 13 minor.
    const { result, usage } = await runWithApiTokenBilling({
      ...billingParams("exec-fixed-1"),
      measure: () => ({ inputTokens: 12_000, outputTokens: 24_576 }),
    });
    expect(result).toEqual({ status: "completed" });
    expect(usage.billed).toBe(true);
    expect(usage.debitedMinor).toBe(13);
    expect(usage.charge.chargeMinor).toBe(13);

    // NOUVEAU MODÈLE : l'usage API ne touche PLUS le portefeuille…
    const wallet = await getWallet("user-api-1");
    expect(wallet.balanceMinor).toBe(1_000_000);
    expect(wallet.reservedMinor).toBe(0);
    expect(docAt("walletLedger/reservation_api_exec-fixed-1")).toBeUndefined();
    expect(docAt("walletLedger/settlement_api_exec-fixed-1")).toBeUndefined();

    // …il consomme les crédits du compte (pot inclus Pro).
    const credits = docAt(CREDITS_PATH)!;
    expect(credits.usedMinor).toBe(13);
    expect(credits.reservedMinor).toBe(0);
    expect(credits.rechargesThisPeriod).toBe(0);

    // Journal de règlement des crédits (RÉEL mesuré, tarif 5 €/1Md documenté).
    const settlement = docAt("creditsJournal/credits_set_api_exec-fixed-1")!;
    expect(settlement).toBeDefined();
    expect(settlement.type).toBe("credits_settlement");
    expect(settlement.amountMinor).toBe(13);
    const metadata = settlement.metadata as Record<string, string>;
    expect(metadata.source).toBe("api_usage");
    expect(metadata.apiKeyPrefix).toBe("g3a_Ab12Cd");
    expect(metadata.inputTokens).toBe("12000");
    expect(metadata.outputTokens).toBe("24576");
    expect(metadata.chargeMicroEur).toBe("183");
    expect(metadata.tariff).toBe("5EUR_per_1B_tokens_input_and_output");
  });

  it("pot épuisé → RECHARGE AUTOMATIQUE depuis le portefeuille puis réservation", async () => {
    seedWallet(1_000_000);
    seedCredits(200_000); // reste 0 → la réservation déclenche la recharge

    const { usage } = await runWithApiTokenBilling({
      ...billingParams("exec-recharge"),
      measure: () => ({ inputTokens: 0, outputTokens: 0 }),
    });
    expect(usage.billed).toBe(false); // 0 token mesuré → règlement nul
    expect(usage.debitedMinor).toBe(0);

    // Le portefeuille a acheté un pot Pro (200 000 minor = 2 000 F).
    const wallet = await getWallet("user-api-1");
    expect(wallet.balanceMinor).toBe(800_000);
    const ledgerPaths = [...fake.store.keys()].filter((p) => p.startsWith("walletLedger/credits_purchase_"));
    expect(ledgerPaths).toHaveLength(1);
    const purchase = docAt(ledgerPaths[0])!;
    expect(purchase.type).toBe("charge");
    expect(purchase.amountMinor).toBe(200_000);
    expect((purchase.metadata as Record<string, string>).source).toBe("credits_auto_recharge");

    // Le pot a été rechargé au-dessus de la consommation (reste = 200 000).
    const credits = docAt(CREDITS_PATH)!;
    expect(credits.rechargesThisPeriod).toBe(1);
    expect((credits.potMinor as number) - (credits.usedMinor as number) - (credits.reservedMinor as number)).toBe(200_000);
  });

  it("pot épuisé + portefeuille à sec → HttpError 402 AVANT l'exécution", async () => {
    seedWallet(100); // 1 F < pot de recharge (2 000 F)
    seedCredits(200_000);
    const fn = vi.fn(async () => ({ status: "completed" }));
    await expect(
      runWithApiTokenBilling({
        ...billingParams("exec-broke"),
        fn,
        measure: () => ({ inputTokens: 10, outputTokens: 10 }),
      }),
    ).rejects.toMatchObject({ status: 402, name: "HttpError" });
    expect(fn).not.toHaveBeenCalled();
    // Rien n'a bougé : ni wallet, ni pot, ni journal de règlement.
    const wallet = await getWallet("user-api-1");
    expect(wallet.balanceMinor).toBe(100);
    const credits = docAt(CREDITS_PATH)!;
    expect(credits.rechargesThisPeriod).toBe(0);
    expect(credits.usedMinor).toBe(200_000);
    expect(docAt("creditsJournal/credits_set_api_exec-broke")).toBeUndefined();
  });

  it("0 token mesuré : aucun débit (charge nulle), règlement à 0 sans perte de réservation", async () => {
    seedWallet(500_000);
    seedCredits(0);
    const { usage } = await runWithApiTokenBilling({
      ...billingParams("exec-zero"),
      measure: () => ({ inputTokens: 0, outputTokens: 0 }),
    });
    expect(usage.charge.chargeMinor).toBe(0);
    expect(usage.debitedMinor).toBe(0);
    const credits = docAt(CREDITS_PATH)!;
    expect(credits.usedMinor).toBe(0);
    expect(credits.reservedMinor).toBe(0);
    const settlement = docAt("creditsJournal/credits_set_api_exec-zero")!;
    expect(settlement.amountMinor).toBe(0);
  });

  it("échec de l'exécution → crédits LIBÉRÉS (jamais consommés pour un crash)", async () => {
    seedWallet(1_000_000);
    seedCredits(0);
    const fn = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(
      runWithApiTokenBilling({
        ...billingParams("exec-crash"),
        fn,
        measure: () => ({ inputTokens: 500, outputTokens: 500 }),
      }),
    ).rejects.toThrow("boom");
    const credits = docAt(CREDITS_PATH)!;
    expect(credits.usedMinor).toBe(0);
    expect(credits.reservedMinor).toBe(0);
    expect(docAt("creditsJournal/credits_rel_api_exec-crash")).toBeDefined();
    expect(docAt("creditsJournal/credits_set_api_exec-crash")).toBeUndefined();
    const wallet = await getWallet("user-api-1");
    expect(wallet.balanceMinor).toBe(1_000_000);
  });

  it("MODE LIBRE (GEN3IA_BILLING_ENABLED=false) : aucun I/O crédits ni wallet", async () => {
    vi.stubEnv("GEN3IA_BILLING_ENABLED", "false");
    vi.resetModules();
    try {
      seedWallet(1_000_000);
      const { runWithApiTokenBilling: freeModeBilling } = await import("./api-usage");
      const { usage } = await freeModeBilling({
        ...billingParams("exec-free"),
        measure: () => ({ inputTokens: 1_000_000, outputTokens: 1_000_000 }),
      });
      expect(usage.billingEnabled).toBe(false);
      expect(usage.billed).toBe(false);
      expect(usage.debitedMinor).toBe(0);
      expect(usage.reservedMinor).toBe(0);
      expect(fake.store.has(CREDITS_PATH)).toBe(false);
      const wallet = await getWallet("user-api-1");
      expect(wallet.balanceMinor).toBe(1_000_000);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
