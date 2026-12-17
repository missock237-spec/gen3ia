import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FACTURATION DE L'USAGE API PAR CLÉ `g3a_` (NOUVEAU SYSTÈME — demande
 * utilisateur) — contrat de la couche tarification + cycle de crédits :
 *
 *  1. Formule EXACTE en entiers : 5,00 € par MILLIARD de tokens, tarif
 *     IDENTIQUE entrant et sortant (5 nano€/token) — 0 token, 1 token,
 *     1 milliard de tokens, arrondis déterministes ;
 *  2. Cycle de CRÉDITS d'utilisation : réservation (estimation, 402 si pot
 *     et recharge automatique insuffisants) → exécution → règlement au RÉEL
 *     mesuré → libération sur échec ;
 *  3. Transparence : tokens mesurés + montants exacts dans le résultat.
 *
 * Les modules financiers sont simulés ici (le cycle RÉEL crédits + wallet au-
 * dessus d'un adminDb factice est couvert dans api-usage.wallet.test.ts).
 */

vi.mock("./wallet", () => ({
  WALLET_CURRENCY: "XAF",
}));

vi.mock("./credits", () => {
  class InsufficientCreditsError extends Error {
    constructor(
      message: string,
      readonly remainingMinor: number,
      readonly potSizeMinor: number,
    ) {
      super(message);
      this.name = "InsufficientCreditsError";
    }
  }
  return {
    InsufficientCreditsError,
    reserveCredits: vi.fn(),
    settleCredits: vi.fn(),
    releaseCredits: vi.fn(),
    getCreditState: vi.fn(),
  };
});

import {
  API_INPUT_NANO_EUR_PER_TOKEN,
  API_OUTPUT_NANO_EUR_PER_TOKEN,
  API_TOKEN_EUR_PER_BILLION,
  computeApiTokenCharge,
  estimateApiRunReserveMinor,
  estimateTokensFromText,
  microEurToWalletMinor,
  runWithApiTokenBilling,
} from "./api-usage";
import { InsufficientCreditsError, releaseCredits, reserveCredits, settleCredits } from "./credits";
import { HttpError } from "@/lib/security/http-errors";

const mockedReserve = vi.mocked(reserveCredits);
const mockedSettle = vi.mocked(settleCredits);
const mockedRelease = vi.mocked(releaseCredits);

beforeEach(() => {
  vi.clearAllMocks();
  mockedReserve.mockResolvedValue({ kind: "reserved", state: {} as never });
  mockedSettle.mockResolvedValue(undefined);
  mockedRelease.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("computeApiTokenCharge — formule exacte (entiers)", () => {
  it("tarifs officiels exposés : 5,00 € / 1 milliard de tokens, entrant ET sortant", () => {
    expect(API_TOKEN_EUR_PER_BILLION).toBe(5);
    expect(API_INPUT_NANO_EUR_PER_TOKEN).toBe(5);
    expect(API_OUTPUT_NANO_EUR_PER_TOKEN).toBe(5);
  });

  it("0 token → charge nulle (aucun débit possible)", () => {
    const charge = computeApiTokenCharge({ inputTokens: 0, outputTokens: 0 });
    expect(charge.totalNanoEur).toBe(0);
    expect(charge.chargeMicroEur).toBe(0);
    expect(charge.chargeMinor).toBe(0);
  });

  it("1 token entrant = 5 nano€ → 1 micro€ (arrondi supérieur, proratisation exacte)", () => {
    const charge = computeApiTokenCharge({ inputTokens: 1, outputTokens: 0 });
    expect(charge.inputNanoEur).toBe(5);
    expect(charge.chargeMicroEur).toBe(1);
    // 1 micro€ = 655 957 nano-XAF → 0,0656 minor → arrondi supérieur = 1 minor.
    expect(charge.chargeMinor).toBe(1);
  });

  it("1 token sortant = 5 nano€ (MÊME tarif que l'entrant — demande utilisateur)", () => {
    const charge = computeApiTokenCharge({ inputTokens: 0, outputTokens: 1 });
    expect(charge.outputNanoEur).toBe(5);
    expect(charge.chargeMicroEur).toBe(1);
    expect(charge.chargeMinor).toBe(1);
  });

  it("1 million de tokens entrants = 0,005 € → 328 minor XAF (ceil de 327,98)", () => {
    const charge = computeApiTokenCharge({ inputTokens: 1_000_000, outputTokens: 0 });
    expect(charge.chargeMicroEur).toBe(5_000);
    expect(charge.chargeMinor).toBe(328);
  });

  it("1 MILLIARD de tokens (entrant ou sortant) = exactement 5,00 € → 327 979 minor", () => {
    const charge = computeApiTokenCharge({ inputTokens: 1_000_000_000, outputTokens: 0 });
    expect(charge.totalNanoEur).toBe(5_000_000_000);
    expect(charge.chargeMicroEur).toBe(5_000_000);
    expect(charge.chargeMinor).toBe(327_979); // 5 € en XAF minor (parité fixe)
    const chargeOut = computeApiTokenCharge({ inputTokens: 0, outputTokens: 1_000_000_000 });
    expect(chargeOut.chargeMinor).toBe(327_979);
  });

  it("arrondi déterministe : 3 entrants + 1 sortant = 20 nano€ → 1 micro€", () => {
    const charge = computeApiTokenCharge({ inputTokens: 3, outputTokens: 1 });
    expect(charge.totalNanoEur).toBe(20);
    expect(charge.chargeMicroEur).toBe(1);
  });

  it("500M entrants + 500M sortants = 5,00 € (total combiné au même tarif)", () => {
    const charge = computeApiTokenCharge({ inputTokens: 500_000_000, outputTokens: 500_000_000 });
    expect(charge.chargeMicroEur).toBe(5_000_000);
    expect(charge.chargeMinor).toBe(327_979);
  });

  it("normalise les entrées invalides (négatif, NaN) à zéro — jamais de charge négative", () => {
    expect(computeApiTokenCharge({ inputTokens: -5, outputTokens: Number.NaN }).chargeMicroEur).toBe(0);
  });
});

describe("microEurToWalletMinor — conversion BigInt (aucun arrondi flottant)", () => {
  it("1 € (1M micro€) → 65 596 minor (ceil)", () => {
    expect(microEurToWalletMinor(1_000_000)).toBe(65_596);
  });

  it("0 et valeurs invalides → 0", () => {
    expect(microEurToWalletMinor(0)).toBe(0);
    expect(microEurToWalletMinor(-1)).toBe(0);
  });

  it("grands montants sans dépassement de précision (2^53 safe)", () => {
    // 10 000 € → 655 957 000 minor exactement (parité fixe, aucune perte).
    expect(microEurToWalletMinor(10_000 * 1_000_000)).toBe(655_957_000);
  });
});

describe("estimateTokensFromText / estimateApiRunReserveMinor — ESTIMATIONS documentées", () => {
  it("tokens ≈ caractères/4 (estimation affichée comme telle)", () => {
    expect(estimateTokensFromText("")).toBe(0);
    expect(estimateTokensFromText("12345678")).toBe(2);
    expect(estimateTokensFromText("123456789")).toBe(3);
  });

  it("la réservation est planchée (100 minor) et plafonnée (10 €), jamais excessive", () => {
    const small = estimateApiRunReserveMinor("x");
    expect(small).toBeGreaterThanOrEqual(100);
    const huge = estimateApiRunReserveMinor("a".repeat(100_000));
    expect(huge).toBeLessThanOrEqual(655_957_000); // cap 10 € en minor
  });
});

describe("runWithApiTokenBilling — cycle réservation/règlement de CRÉDITS", () => {
  it("réserve des crédits AVANT l'exécution puis règle au RÉEL mesuré (plafonné)", async () => {
    const order: string[] = [];
    mockedReserve.mockImplementation(async () => {
      order.push("reserve");
      return { kind: "reserved", state: {} as never };
    });
    mockedSettle.mockImplementation(async () => {
      order.push("settle");
    });

    const { result, usage } = await runWithApiTokenBilling({
      userId: "u1",
      apiKeyId: "hash1",
      apiKeyPrefix: "g3a_Ab12Cd",
      endpoint: "POST /api/v1/agents/{agentId}/run",
      objective: "Surveille le marché",
      executionId: "exec-1",
      fn: async () => {
        order.push("run");
        return { status: "completed" };
      },
      measure: () => ({ inputTokens: 12_000, outputTokens: 24_576 }),
    });

    expect(order).toEqual(["reserve", "run", "settle"]);
    expect(result).toEqual({ status: "completed" });
    // Réservation = estimation planchée : (12 000 + 24 576) × 5 nano€ =
    // 182 880 nano€ → 183 micro€ → 13 minor XAF → PLANCHER 100 minor.
    expect(mockedReserve).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        reference: "api_exec-1",
        amountMinor: 100,
        metadata: expect.objectContaining({ source: "api_usage", apiKeyPrefix: "g3a_Ab12Cd" }),
      }),
    );
    // Règlement au réel mesuré (mêmes tokens ici → même tarif, sans clamp).
    expect(mockedSettle).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        reference: "api_exec-1",
        reservedMinor: 100,
        actualChargeMinor: 13,
        metadata: expect.objectContaining({
          inputTokens: "12000",
          outputTokens: "24576",
          chargeMicroEur: "183",
          tariff: "5EUR_per_1B_tokens_input_and_output",
        }),
      }),
    );
    expect(usage.billed).toBe(true);
    expect(usage.debitedMinor).toBe(13);
    expect(usage.charge.chargeMicroEur).toBe(183);
    expect(usage.measuredTokens).toEqual({ inputTokens: 12_000, outputTokens: 24_576 });
  });

  it("mesure > réservation : le clamp est exposé honnêtement (platformAbsorbedMinor)", async () => {
    const { usage } = await runWithApiTokenBilling({
      userId: "u1",
      apiKeyId: "hash1",
      apiKeyPrefix: "g3a_Ab12Cd",
      endpoint: "e",
      objective: "x",
      executionId: "exec-2",
      fn: async () => ({}),
      // 1M in + 1M out = 10 000 micro€ = 656 minor > réservation planchée (100).
      measure: () => ({ inputTokens: 1_000_000, outputTokens: 1_000_000 }),
    });
    expect(usage.charge.chargeMinor).toBe(656);
    expect(usage.debitedMinor).toBe(100);
    expect(usage.platformAbsorbedMinor).toBe(556);
    // Transparence : les tokens RÉELS restent rapportés.
    expect(usage.measuredTokens).toEqual({ inputTokens: 1_000_000, outputTokens: 1_000_000 });
  });

  it("crédits épuisés ET recharge automatique impossible (portefeuille à sec) → 402 AVANT l'exécution", async () => {
    mockedReserve.mockRejectedValue(
      new InsufficientCreditsError(
        "Crédits d'utilisation épuisés et recharge automatique impossible : solde du portefeuille insuffisant.",
        0,
        500000,
      ),
    );
    const fn = vi.fn(async () => ({ status: "completed" }));
    await expect(
      runWithApiTokenBilling({
        userId: "u1",
        apiKeyId: "hash1",
        apiKeyPrefix: "g3a_Ab12Cd",
        endpoint: "e",
        objective: "x",
        executionId: "exec-3",
        fn,
        measure: () => ({ inputTokens: 0, outputTokens: 0 }),
      }),
    ).rejects.toMatchObject({ status: 402 });
    expect(fn).not.toHaveBeenCalled();
  });

  it("pot insuffisant non re-finançable (unfunded) → 402 AVANT l'exécution", async () => {
    mockedReserve.mockResolvedValue({ kind: "unfunded", state: { autoRechargeAmountMinor: 500000 } as never });
    const fn = vi.fn(async () => ({ status: "completed" }));
    await expect(
      runWithApiTokenBilling({
        userId: "u1",
        apiKeyId: "hash1",
        apiKeyPrefix: "g3a_Ab12Cd",
        endpoint: "e",
        objective: "x",
        executionId: "exec-3b",
        fn,
        measure: () => ({ inputTokens: 0, outputTokens: 0 }),
      }),
    ).rejects.toMatchObject({ status: 402 });
    expect(fn).not.toHaveBeenCalled();
  });

  it("recharge automatique réussie (recharged_and_reserved) → l'exécution part normalement", async () => {
    mockedReserve.mockResolvedValue({ kind: "recharged_and_reserved", state: {} as never, rechargeMinor: 500000 });
    const fn = vi.fn(async () => ({ status: "completed" }));
    const { usage } = await runWithApiTokenBilling({
      userId: "u1",
      apiKeyId: "hash1",
      apiKeyPrefix: "g3a_Ab12Cd",
      endpoint: "e",
      objective: "x",
      executionId: "exec-3c",
      fn,
      measure: () => ({ inputTokens: 0, outputTokens: 0 }),
    });
    expect(fn).toHaveBeenCalled();
    expect(usage.billed).toBe(false); // 0 token mesuré → aucun règlement réel
    expect(usage.debitedMinor).toBe(0);
  });

  it("échec de l'exécution → réservation LIBÉRÉE (jamais payé pour un crash)", async () => {
    const fn = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(
      runWithApiTokenBilling({
        userId: "u1",
        apiKeyId: "hash1",
        apiKeyPrefix: "g3a_Ab12Cd",
        endpoint: "e",
        objective: "x",
        executionId: "exec-4",
        fn,
        measure: () => ({ inputTokens: 0, outputTokens: 0 }),
      }),
    ).rejects.toThrow("boom");
    expect(mockedRelease).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", reference: "api_exec-4", reservedMinor: expect.any(Number) }),
    );
    expect(mockedSettle).not.toHaveBeenCalled();
  });

  it("exposition d'une HttpError levée DANS l'exécution (statut sémantique conservé)", async () => {
    const fn = vi.fn(async () => {
      throw new HttpError(429, "quota");
    });
    await expect(
      runWithApiTokenBilling({
        userId: "u1",
        apiKeyId: "hash1",
        apiKeyPrefix: "g3a_Ab12Cd",
        endpoint: "e",
        objective: "x",
        executionId: "exec-5",
        fn,
        measure: () => ({ inputTokens: 0, outputTokens: 0 }),
      }),
    ).rejects.toMatchObject({ status: 429 });
    expect(mockedRelease).toHaveBeenCalled();
  });

  it("MODE LIBRE (GEN3IA_BILLING_ENABLED=false) : aucune réservation, aucun débit, tarification au réel transparente", async () => {
    vi.stubEnv("GEN3IA_BILLING_ENABLED", "false");
    vi.resetModules();
    try {
      const { runWithApiTokenBilling: freeModeBilling } = await import("./api-usage");
      const { usage } = await freeModeBilling({
        userId: "u1",
        apiKeyId: "hash1",
        apiKeyPrefix: "g3a_Ab12Cd",
        endpoint: "e",
        objective: "x",
        executionId: "exec-free",
        fn: async () => ({ ok: true }),
        measure: () => ({ inputTokens: 1_000_000, outputTokens: 1_000_000 }),
      });
      expect(usage.billingEnabled).toBe(false);
      expect(usage.billed).toBe(false);
      expect(usage.debitedMinor).toBe(0);
      expect(usage.reservedMinor).toBe(0);
      // Le comptage réel continue (transparence) même sans débit :
      // 2M tokens × 5 nano€ = 10 000 micro€ (0,01 €).
      expect(usage.charge.chargeMicroEur).toBe(10_000);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
