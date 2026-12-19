import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FACTURATION API — CYCLE FINANCIER RÉEL (portefeuille, demande utilisateur) :
 * runWithApiTokenBilling enchaîné sur les VRAIES primitives du wallet
 * (lib/billing/wallet.ts) au-dessus d'un adminDb factice en mémoire :
 *
 *  1. débit au réel mesuré (5,00 € / 1 milliard de tokens, entrant ET sortant)
 *     — solde décrémenté du montant exact, ledger réservation + règlement ;
 *  2. solde insuffisant → HttpError 402 AVANT l'exécution, aucun règlement ;
 *  3. échec d'exécution → libération, aucun règlement ;
 *  4. mode libre → aucun I/O.
 *
 * Les crédits JOURNALIERS (requêtes plateforme par effort) vivent à part
 * (credits.test.ts / effort.test.ts) — un appel API par clé ne les consomme pas.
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

const WALLET_PATH = "userWallets/user-api-1";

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

function ledgerDoc(reference: string): Record<string, unknown> | undefined {
  return fake.store.get(`walletLedger/${reference}`);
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
});

describe("runWithApiTokenBilling — cycle financier réel (wallet + ledger)", () => {
  it("débit au réel mesuré : solde décrémenté du montant exact, ledger réservation + règlement", async () => {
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

    const wallet = await getWallet("user-api-1");
    expect(wallet.balanceMinor).toBe(1_000_000 - 13);
    expect(wallet.reservedMinor).toBe(0);
    expect(wallet.availableMinor).toBe(1_000_000 - 13);

    // Ledger de réservation (estimation AVANT exécution — plancher 100 minor).
    const reservation = ledgerDoc("reservation_api_exec-fixed-1");
    expect(reservation).toBeDefined();
    expect(reservation?.type).toBe("reservation");
    expect(reservation?.userId).toBe("user-api-1");
    expect(reservation?.amountMinor).toBe(100);

    // Ledger de règlement (RÉEL mesuré, tarif 5 €/1Md documenté).
    const settlement = ledgerDoc("settlement_api_exec-fixed-1");
    expect(settlement).toBeDefined();
    expect(settlement?.type).toBe("charge");
    expect(settlement?.amountMinor).toBe(13);
    expect(settlement?.currency).toBe("XAF");
    const metadata = settlement?.metadata as Record<string, string>;
    expect(metadata.source).toBe("api_usage");
    expect(metadata.apiKeyId).toBe("keyhash-1");
    expect(metadata.apiKeyPrefix).toBe("g3a_Ab12Cd");
    expect(metadata.endpoint).toBe("POST /api/v1/agents/{agentId}/run");
    expect(metadata.inputTokens).toBe("12000");
    expect(metadata.outputTokens).toBe("24576");
    expect(metadata.chargeMicroEur).toBe("183");
    expect(metadata.tariff).toBe("5EUR_per_1B_tokens_input_and_output");

    // Un milliard de tokens coûterait exactement 327 979 minor (5,00 €).
    expect(usage.charge.inputTokens).toBe(12_000);
  });

  it("1 milliard de tokens = 5,00 € exactement (327 979 minor), entrant comme sortant", async () => {
    seedWallet(1_000_000);
    const { usage } = await runWithApiTokenBilling({
      ...billingParams("exec-billion"),
      measure: () => ({ inputTokens: 1_000_000_000, outputTokens: 0 }),
    });
    // Charge réelle 327 979 minor > réservation planchée (100) → clamp au réel
    // réglé AU MAXIMUM de la réservation (dépassement absorbé plateforme).
    expect(usage.charge.chargeMinor).toBe(327_979);
    expect(usage.debitedMinor).toBe(100);
    expect(usage.platformAbsorbedMinor).toBe(327_979 - 100);
  });

  it("0 token mesuré : aucun débit (charge nulle), réservation restituée", async () => {
    seedWallet(500_000);
    const { usage } = await runWithApiTokenBilling({
      ...billingParams("exec-zero"),
      measure: () => ({ inputTokens: 0, outputTokens: 0 }),
    });
    expect(usage.charge.chargeMinor).toBe(0);
    expect(usage.debitedMinor).toBe(0);
    const wallet = await getWallet("user-api-1");
    expect(wallet.balanceMinor).toBe(500_000);
    expect(wallet.reservedMinor).toBe(0);
    expect(ledgerDoc("settlement_api_exec-zero")?.amountMinor).toBe(0);
  });

  it("solde insuffisant → HttpError 402 AVANT l'exécution, aucun règlement", async () => {
    seedWallet(1); // 0,01 F < plancher de réservation (1 F)
    const fn = vi.fn(async () => ({ status: "completed" }));
    await expect(
      runWithApiTokenBilling({
        ...billingParams("exec-broke"),
        fn,
        measure: () => ({ inputTokens: 10, outputTokens: 10 }),
      }),
    ).rejects.toMatchObject({ status: 402, name: "HttpError" });
    expect(fn).not.toHaveBeenCalled();
    // Rien n'a bougé : ni solde, ni règlement.
    const wallet = await getWallet("user-api-1");
    expect(wallet.balanceMinor).toBe(1);
    expect(ledgerDoc("settlement_api_exec-broke")).toBeUndefined();
  });

  it("échec de l'exécution → réservation LIBÉRÉE (jamais payé pour un crash)", async () => {
    seedWallet(1_000_000);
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
    const wallet = await getWallet("user-api-1");
    expect(wallet.balanceMinor).toBe(1_000_000);
    expect(wallet.reservedMinor).toBe(0);
    expect(ledgerDoc("release_api_exec-crash")).toBeDefined();
    expect(ledgerDoc("settlement_api_exec-crash")).toBeUndefined();
  });

  it("MODE LIBRE (GEN3IA_BILLING_ENABLED=false) : aucun I/O wallet, tarification au réel transparente", async () => {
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
      // Le comptage réel continue (transparence) même sans débit :
      // 2M tokens × 5 nano€ = 10 000 micro€ (0,01 €).
      expect(usage.charge.chargeMicroEur).toBe(10_000);
      const wallet = await getWallet("user-api-1");
      expect(wallet.balanceMinor).toBe(1_000_000);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
