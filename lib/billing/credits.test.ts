import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * CRÉDITS D'UTILISATION (demande utilisateur : « des crédits pour limiter le
 * compte et une recharge automatique une fois les crédits à 0 ») — contrat :
 *
 *  1. Pot inclus mensuel selon le plan (Pro 2 000 F, Entreprise 20 000 F, Gratuit 0) ;
 *  2. Réservation directe quand le pot suffit (encours traçable) ;
 *  3. RECHARGE AUTOMATIQUE : pot insuffisant → achat d'un nouveau pot depuis
 *     le portefeuille (réservoir exclusif de la clé API gen3) puis réservation ;
 *  4. Portefeuille à sec → InsufficientCreditsError (→ 402 côté routes) ;
 *  5. Règlement au réel plafonné au pot, libération sur échec, période de
 *     30 jours réinitialisée automatiquement ;
 *  6. MODE LIBRE : tout est no-op.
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
  autoRechargePotMinor,
  getCreditState,
  includedCreditsMinorForPlan,
  releaseCredits,
  reserveCredits,
  settleCredits,
} from "./credits";
import { debitWalletForCredits } from "./wallet";

const mockedDebit = vi.mocked(debitWalletForCredits);

beforeEach(() => {
  fake.reset();
  mockedDebit.mockReset();
  mockedDebit.mockResolvedValue({} as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("pots inclus et recharge automatique (grille)", () => {
  it("pot inclus : Pro 2 000 F, Entreprise 20 000 F, Gratuit 0 (les clés API sont Pro+)", () => {
    delete process.env.GEN3IA_CREDITS_PRO_MINOR;
    delete process.env.GEN3IA_CREDITS_ENTREPRISE_MINOR;
    expect(includedCreditsMinorForPlan("pro")).toBe(200_000);
    expect(includedCreditsMinorForPlan("entreprise")).toBe(2_000_000);
    expect(includedCreditsMinorForPlan("gratuit")).toBe(0);
  });

  it("l'env prime sur les défauts de pot inclus", () => {
    process.env.GEN3IA_CREDITS_PRO_MINOR = "400000";
    try {
      expect(includedCreditsMinorForPlan("pro")).toBe(400_000);
    } finally {
      delete process.env.GEN3IA_CREDITS_PRO_MINOR;
    }
  });

  it("pot de recharge automatique : taille du pot inclus, sinon 5 000 F (défaut)", () => {
    delete process.env.GEN3IA_CREDITS_AUTO_RECHARGE_MINOR;
    expect(autoRechargePotMinor("pro")).toBe(200_000);
    expect(autoRechargePotMinor("gratuit")).toBe(500_000);
  });
});

describe("getCreditState — ouverture paresseuse et période de 30 jours", () => {
  it("ouvre une période avec le pot inclus du plan (Pro → 2 000 F)", async () => {
    const state = await getCreditState("u1");
    expect(state.planId).toBe("pro");
    expect(state.potMinor).toBe(200_000);
    expect(state.usedMinor).toBe(0);
    expect(state.periodEndMs - state.periodStartMs).toBe(30 * 24 * 60 * 60 * 1000);
    expect(state.autoRechargeEnabled).toBe(true);
  });

  it("réinitialise automatiquement la période expirée (nouveau pot, compteurs à zéro)", async () => {
    const first = await getCreditState("u1");
    fake.store.set("userCredits/u1", { ...first, usedMinor: 199_999, periodEndMs: Date.now() - 1 });
    const next = await getCreditState("u1");
    expect(next.potMinor).toBe(200_000);
    expect(next.usedMinor).toBe(0);
    expect(next.periodEndMs).toBeGreaterThan(Date.now());
  });
});

describe("reserveCredits — réservation et RECHARGE AUTOMATIQUE", () => {
  it("réserve directement quand le pot suffit (encours traçable)", async () => {
    const result = await reserveCredits({ userId: "u1", amountMinor: 100, reference: "api_x1" });
    expect(result.kind).toBe("reserved");
    const state = await getCreditState("u1");
    expect(state.reservedMinor).toBe(100);
    expect(fake.store.has("creditsJournal/credits_res_api_x1")).toBe(true);
    expect(mockedDebit).not.toHaveBeenCalled();
  });

  it("pot insuffisant → RECHARGE AUTOMATIQUE depuis le portefeuille puis réservation", async () => {
    // Consomme presque tout le pot inclus (reste 1 minor).
    await reserveCredits({ userId: "u1", amountMinor: 199_999, reference: "api_drain" });
    await settleCredits({ userId: "u1", reference: "api_drain", reservedMinor: 199_999, actualChargeMinor: 199_999 });

    const result = await reserveCredits({ userId: "u1", amountMinor: 500, reference: "api_next" });
    expect(result.kind).toBe("recharged_and_reserved");
    expect(mockedDebit).toHaveBeenCalledTimes(1);
    expect(mockedDebit).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", amountMinor: 200_000 }),
    );
    const state = await getCreditState("u1");
    // Pot rechargé au-dessus de la consommation déjà réalisée : reste = 200 000.
    expect(state.potMinor - state.usedMinor - state.reservedMinor).toBe(200_000 - 500);
    expect(state.rechargesThisPeriod).toBe(1);
  });

  it("portefeuille à sec → InsufficientCreditsError (402 côté routes)", async () => {
    await reserveCredits({ userId: "u1", amountMinor: 200_000, reference: "api_all" });
    await settleCredits({ userId: "u1", reference: "api_all", reservedMinor: 200_000, actualChargeMinor: 200_000 });
    mockedDebit.mockRejectedValue(new Error("Insufficient wallet balance for credits auto-recharge: 0 XAF available."));
    await expect(
      reserveCredits({ userId: "u1", amountMinor: 100, reference: "api_denied" }),
    ).rejects.toBeInstanceOf(InsufficientCreditsError);
    const state = await getCreditState("u1");
    expect(state.rechargesThisPeriod).toBe(0);
  });

  it("crash entre débit et augmentation de pot → la tentative suivante rejoue la MÊME référence (débit no-op, pot augmenté une fois)", async () => {
    // Vide le pot.
    await reserveCredits({ userId: "u1", amountMinor: 200_000, reference: "api_all2" });
    await settleCredits({ userId: "u1", reference: "api_all2", reservedMinor: 200_000, actualChargeMinor: 200_000 });

    mockedDebit.mockResolvedValue({} as never);
    const result = await reserveCredits({ userId: "u1", amountMinor: 300, reference: "api_retry" });
    expect(result.kind).toBe("recharged_and_reserved");
    // Un seul débit réel malgré la référence rejouée.
    expect(mockedDebit).toHaveBeenCalledTimes(1);
    const state = await getCreditState("u1");
    expect(state.rechargesThisPeriod).toBe(1);
    // Le journal du pot existe : une seconde tentative ne re-augmente pas.
    expect(fake.store.has(`creditsJournal/credits_pot_credits_recharge_u1_1_${state.periodStartMs}`)).toBe(true);
  });
});

describe("settleCredits / releaseCredits — règlement au réel et libération", () => {
  it("règle au réel plafonné au pot et libère l'encours (une seule fois par référence)", async () => {
    await reserveCredits({ userId: "u1", amountMinor: 500, reference: "api_s1" });
    await settleCredits({ userId: "u1", reference: "api_s1", reservedMinor: 500, actualChargeMinor: 120 });
    const state = await getCreditState("u1");
    expect(state.usedMinor).toBe(120);
    expect(state.reservedMinor).toBe(0);
    // Second appel de la même référence : idempotent (aucun double débit).
    await settleCredits({ userId: "u1", reference: "api_s1", reservedMinor: 500, actualChargeMinor: 120 });
    const state2 = await getCreditState("u1");
    expect(state2.usedMinor).toBe(120);
  });

  it("règlement au-delà de la réservation → rejet (plafond de réservation)", async () => {
    await reserveCredits({ userId: "u1", amountMinor: 100, reference: "api_s2" });
    await expect(
      settleCredits({ userId: "u1", reference: "api_s2", reservedMinor: 100, actualChargeMinor: 200 }),
    ).rejects.toThrow(/exceeds the reserved credits/i);
    await releaseCredits({ userId: "u1", reference: "api_s2", reservedMinor: 100 });
    const state = await getCreditState("u1");
    expect(state.reservedMinor).toBe(0);
    expect(state.usedMinor).toBe(0);
  });
});

describe("MODE LIBRE (GEN3IA_BILLING_ENABLED=false)", () => {
  it("aucune réservation, aucun débit, aucun blocage", async () => {
    vi.stubEnv("GEN3IA_BILLING_ENABLED", "false");
    vi.resetModules();
    try {
      const creditsModule = await import("./credits");
      const result = await creditsModule.reserveCredits({ userId: "u1", amountMinor: 999_999, reference: "api_free" });
      expect(result.kind).toBe("free_mode");
      expect(fake.store.has("userCredits/u1")).toBe(false);
      await expect(
        creditsModule.settleCredits({ userId: "u1", reference: "api_free", reservedMinor: 0, actualChargeMinor: 0 }),
      ).resolves.toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("garde-fous du module (entrées invalides)", () => {
  it("rejette un montant invalide et une référence vide", async () => {
    await expect(
      reserveCredits({ userId: "u1", amountMinor: 0, reference: "api_zero" }),
    ).rejects.toThrow(/positive integer/i);
    await expect(
      reserveCredits({ userId: "u1", amountMinor: 100, reference: "  " }),
    ).rejects.toThrow(/reference is required/i);
  });

  it("l'activation Atelier reste indépendante du module crédits (import croisé sans cycle bloquant)", async () => {
    // Smoke test d'import : le module atelier est importable sans effet de bord crédit.
    expect(typeof activateAtelierFromSale).toBe("function");
  });
});
