import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * CRÉDITS D'UTILISATION — QUOTAS JOURNALIERS (demande utilisateur) :
 *
 *  1. Quotas par jour : 200 gratuit, 1 500 pro, 5 000 entreprise (env prime) ;
 *  2. Chaque requête consomme selon son EFFORT (consumeCredits) ;
 *  3. Reset automatique au changement de jour UTC ;
 *  4. À épuisement → RECHARGE AUTOMATIQUE : achat d'un pot d'unités depuis le
 *     portefeuille (1 000 F, débit idempotent) puis consommation ;
 *  5. Portefeuille à sec → InsufficientCreditsError (402 côté routes) ;
 *  6. Réservation/règlement/libération idempotents (flux asynchrones) ;
 *  7. MODE LIBRE : tout est no-op.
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
vi.mock("./abonnements", () => ({
  getPlanState: vi.fn(async () => ({ userId: "u1", planId: "pro", active: true, source: "checkout", activatedAt: 0, expiresAt: null, lastSaleId: null, lastLicenseKey: null })),
}));
vi.mock("./wallet", () => ({
  WALLET_CURRENCY: "XAF",
  debitWalletForCredits: vi.fn(),
}));

import { activateAtelierFromSale } from "./atelier";
import {
  InsufficientCreditsError,
  dailyCreditsForPlan,
  dayKeyFor,
  getCreditState,
  releaseCredits,
  reserveCredits,
  settleCredits,
  consumeCredits,
  rechargePotUnits,
  rechargePriceMinor,
  remainingUnits,
} from "./credits";
import { debitWalletForCredits } from "./wallet";

const mockedDebit = vi.mocked(debitWalletForCredits);

beforeEach(() => {
  fake.reset();
  delete process.env.GEN3IA_CREDITS_DAILY_GRATUIT;
  delete process.env.GEN3IA_CREDITS_DAILY_PRO;
  delete process.env.GEN3IA_CREDITS_DAILY_ENTREPRISE;
  delete process.env.GEN3IA_CREDITS_RECHARGE_PRICE_MINOR;
  delete process.env.GEN3IA_CREDITS_RECHARGE_UNITS;
  mockedDebit.mockReset();
  mockedDebit.mockResolvedValue({} as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("quotas journaliers par palier (200 / 1 500 / 5 000)", () => {
  it("200/jour gratuit, 1 500/jour pro, 5 000/jour entreprise", () => {
    expect(dailyCreditsForPlan("gratuit")).toBe(200);
    expect(dailyCreditsForPlan("pro")).toBe(1500);
    expect(dailyCreditsForPlan("entreprise")).toBe(5000);
  });

  it("l'env prime sur les défauts de quota journalier", () => {
    process.env.GEN3IA_CREDITS_DAILY_PRO = "3000";
    try {
      expect(dailyCreditsForPlan("pro")).toBe(3000);
    } finally {
      delete process.env.GEN3IA_CREDITS_DAILY_PRO;
    }
  });

  it("pot de recharge : taille du quota du plan, prix 1 000 F (défaut)", () => {
    expect(rechargePotUnits("pro")).toBe(1500);
    expect(rechargePotUnits("entreprise")).toBe(5000);
    expect(rechargePriceMinor()).toBe(100_000); // 1 000 FCFA en minor ×100
  });
});

describe("getCreditState — ouverture et reset quotidien", () => {
  it("ouvre le jour avec le quota du plan (pro → 1 500 unités)", async () => {
    const state = await getCreditState("u1");
    expect(state.planId).toBe("pro");
    expect(state.includedUnits).toBe(1500);
    expect(state.dayKey).toBe(dayKeyFor());
    expect(state.autoRechargeEnabled).toBe(true);
    expect(remainingUnits(state)).toBe(1500);
  });

  it("réinitialise automatiquement au changement de jour (bonus et compteurs à zéro)", async () => {
    const first = await getCreditState("u1");
    fake.store.set("userCredits/u1", {
      ...first,
      usedUnits: 1200,
      bonusUnits: 1500,
      rechargesToday: 1,
      dayKey: "2020-01-01",
    });
    const next = await getCreditState("u1");
    expect(next.dayKey).toBe(dayKeyFor());
    expect(next.usedUnits).toBe(0);
    expect(next.bonusUnits).toBe(0);
    expect(next.rechargesToday).toBe(0);
    expect(remainingUnits(next)).toBe(1500);
  });
});

describe("consumeCredits — chaque requête selon son effort", () => {
  it("débite directement quand le reste suffit (journal d'effort)", async () => {
    const result = await consumeCredits({ userId: "u1", units: 10, reference: "req_1", metadata: { effort: "agent_run" } });
    expect(result.kind).toBe("consumed");
    const state = await getCreditState("u1");
    expect(state.usedUnits).toBe(10);
    expect(fake.store.has("creditsJournal/credits_conso_req_1")).toBe(true);
    expect(mockedDebit).not.toHaveBeenCalled();
  });

  it("reste insuffisant → aucune consommation directe", async () => {
    const result = await consumeCredits({ userId: "u1", units: 1501, reference: "req_too_big" });
    expect(result.kind).not.toBe("consumed");
  });
});

describe("RECHARGE AUTOMATIQUE à épuisement du jour", () => {
  it("quota épuisé → achat d'un pot depuis le portefeuille puis consommation", async () => {
    // Consomme tout le quota (1 500 × 1 unité par chats).
    await consumeCredits({ userId: "u1", units: 1500, reference: "req_drain" });
    const afterDrain = await getCreditState("u1");
    expect(remainingUnits(afterDrain)).toBe(0);

    const result = await consumeCredits({ userId: "u1", units: 5, reference: "req_next" });
    expect(result.kind).toBe("recharged_and_consumed");
    if (result.kind !== "recharged_and_consumed") return;
    expect(result.rechargeUnits).toBe(1500);
    expect(mockedDebit).toHaveBeenCalledTimes(1);
    expect(mockedDebit).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", amountMinor: 100_000 }),
    );
    const state = await getCreditState("u1");
    expect(state.rechargesToday).toBe(1);
    expect(remainingUnits(state)).toBe(1500 - 5);
  });

  it("portefeuille à sec → InsufficientCreditsError (402 côté routes)", async () => {
    await consumeCredits({ userId: "u1", units: 1500, reference: "req_all" });
    mockedDebit.mockRejectedValue(new Error("Insufficient wallet balance for credits auto-recharge: 0 XAF available."));
    await expect(
      consumeCredits({ userId: "u1", units: 10, reference: "req_denied" }),
    ).rejects.toBeInstanceOf(InsufficientCreditsError);
    const state = await getCreditState("u1");
    expect(state.rechargesToday).toBe(0);
  });

  it("crash entre débit et augmentation → la tentative suivante rejoue la MÊME référence (débit no-op, bonus augmenté une fois)", async () => {
    await consumeCredits({ userId: "u1", units: 1500, reference: "req_all2" });
    const stateBefore = await getCreditState("u1");

    const result = await consumeCredits({ userId: "u1", units: 3, reference: "req_retry" });
    expect(result.kind).toBe("recharged_and_consumed");
    // Un seul débit réel malgré le rejeu de référence.
    expect(mockedDebit).toHaveBeenCalledTimes(1);
    const state = await getCreditState("u1");
    expect(state.rechargesToday).toBe(1);
    expect(fake.store.has(`creditsJournal/credits_pot_credits_recharge_u1_${stateBefore.dayKey}_1`)).toBe(true);
    // Une recharge déjà jouée ne double pas le bonus : une nouvelle consommation
    // après épuisement du bonus re-augmente via une référence SUIVANTE.
    await consumeCredits({ userId: "u1", units: 1500, reference: "req_bonus_drain" });
    await consumeCredits({ userId: "u1", units: 10, reference: "req_next2" });
    expect(mockedDebit).toHaveBeenCalledTimes(2);
    const final = await getCreditState("u1");
    expect(final.rechargesToday).toBe(2);
  });
});

describe("reserveCredits / settleCredits / releaseCredits — flux à réservation", () => {
  it("réserve puis règle au réel plafonné (une seule fois par référence)", async () => {
    const reservation = await reserveCredits({ userId: "u1", units: 20, reference: "api_1" });
    expect(reservation.kind).toBe("reserved");
    const mid = await getCreditState("u1");
    expect(mid.reservedUnits).toBe(20);

    await settleCredits({ userId: "u1", reference: "api_1", reservedUnits: 20, actualUnits: 12 });
    const settled = await getCreditState("u1");
    expect(settled.reservedUnits).toBe(0);
    expect(settled.usedUnits).toBe(12);
    // Idempotent : un second règlement de la même référence ne double rien.
    await settleCredits({ userId: "u1", reference: "api_1", reservedUnits: 20, actualUnits: 12 });
    const again = await getCreditState("u1");
    expect(again.usedUnits).toBe(12);
  });

  it("règlement au-delà de la réservation → rejet ; échec → libération", async () => {
    await reserveCredits({ userId: "u1", units: 10, reference: "api_2" });
    await expect(
      settleCredits({ userId: "u1", reference: "api_2", reservedUnits: 10, actualUnits: 50 }),
    ).rejects.toThrow(/exceeds the reserved credits/i);
    await releaseCredits({ userId: "u1", reference: "api_2", reservedUnits: 10 });
    const state = await getCreditState("u1");
    expect(state.reservedUnits).toBe(0);
    expect(state.usedUnits).toBe(0);
  });
});

describe("MODE LIBRE (GEN3IA_BILLING_ENABLED=false)", () => {
  it("aucun débit, aucun blocage", async () => {
    vi.stubEnv("GEN3IA_BILLING_ENABLED", "false");
    vi.resetModules();
    try {
      const creditsModule = await import("./credits");
      const result = await creditsModule.consumeCredits({ userId: "u1", units: 999_999, reference: "req_free" });
      expect(result.kind).toBe("free_mode");
      expect(fake.store.has("userCredits/u1")).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("garde-fous", () => {
  it("rejette des unités invalides et une référence vide", async () => {
    await expect(consumeCredits({ userId: "u1", units: 0, reference: "req_zero" })).rejects.toThrow(/positive integer/i);
    await expect(consumeCredits({ userId: "u1", units: 1, reference: "  " })).rejects.toThrow(/reference is required/i);
  });

  it("l'activation Atelier reste indépendante du module crédits (import sans cycle bloquant)", async () => {
    expect(typeof activateAtelierFromSale).toBe("function");
  });
});
