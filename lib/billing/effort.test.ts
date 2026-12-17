import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * EFFORT DES REQUÊTES (demande utilisateur) — chaque requête plateforme
 * diminue les crédits journaliers selon son EFFORT :
 *
 *  1. Catalogue officiel : chat 1, chat_outils 3, vision 5, dataset_import 5,
 *     agent_run 10, monde_virtuel 15, media_voix 15, media_image 20,
 *     agent_mission 25, media_video 40 ;
 *  2. La garde de route (`requiertCreditsOu402`) renvoie null si la requête
 *     passe, une Response 402 si les crédits du jour sont épuisés ET la
 *     recharge automatique impossible (portefeuille à sec) ;
 *  3. Panne d'infrastructure → fail-open (la requête passe, la perte est
 *     journalisée).
 */

const fakeCredits = vi.hoisted(() => {
  class InsufficientCreditsError extends Error {
    constructor(
      message: string,
      readonly remainingUnits: number,
      readonly requiredUnits: number,
    ) {
      super(message);
      this.name = "InsufficientCreditsError";
    }
  }
  return {
    InsufficientCreditsError,
    consumeCredits: vi.fn(),
    getCreditState: vi.fn(),
    reserveCredits: vi.fn(),
    settleCredits: vi.fn(),
    releaseCredits: vi.fn(),
    remainingUnits: vi.fn(() => 0),
    dailyCreditsForPlan: vi.fn(() => 200),
    rechargePotUnits: vi.fn(() => 200),
    rechargePriceMinor: vi.fn(() => 100_000),
    autoRechargeEnabled: vi.fn(() => true),
    toPublicCreditState: vi.fn(),
    dayKeyFor: vi.fn(() => "2026-01-01"),
    DAILY_CREDITS_GRATUIT_DEFAULT: 200,
    DAILY_CREDITS_PRO_DEFAULT: 1500,
    DAILY_CREDITS_ENTREPRISE_DEFAULT: 5000,
    CREDITS_RECHARGE_PRICE_MINOR_DEFAULT: 100_000,
  };
});

vi.mock("./credits", () => fakeCredits);

import {
  EFFORT_UNITS,
  REQUEST_EFFORT_NAMES,
  effortShortfallMessage,
  effortUnits,
  isKnownRequestEffort,
  requiertCreditsOu402,
} from "./effort";
import { consumeCredits, InsufficientCreditsError } from "./credits";

const mockedConsume = vi.mocked(consumeCredits);

afterEach(() => {
  vi.clearAllMocks();
});

describe("catalogue des efforts", () => {
  it("tarifs officiels par requête (unités de crédits)", () => {
    expect(EFFORT_UNITS.chat).toBe(1);
    expect(EFFORT_UNITS.chat_outils).toBe(3);
    expect(EFFORT_UNITS.vision).toBe(5);
    expect(EFFORT_UNITS.dataset_import).toBe(5);
    expect(EFFORT_UNITS.agent_run).toBe(10);
    expect(EFFORT_UNITS.monde_virtuel).toBe(15);
    expect(EFFORT_UNITS.media_voix).toBe(15);
    expect(EFFORT_UNITS.media_image).toBe(20);
    expect(EFFORT_UNITS.agent_mission).toBe(25);
    expect(EFFORT_UNITS.media_video).toBe(40);
    expect(REQUEST_EFFORT_NAMES).toHaveLength(10);
  });

  it("effort inconnu → coût le plus doux (1), jamais de surcoût arbitraire", () => {
    expect(effortUnits("agent_run")).toBe(10);
    expect(effortUnits("inconnu")).toBe(1);
    expect(isKnownRequestEffort("chat")).toBe(true);
    expect(isKnownRequestEffort("teleportation")).toBe(false);
  });
});

describe("requiertCreditsOu402 — garde de route", () => {
  it("crédits suffisants → null (la requête part) avec l'effort débité", async () => {
    mockedConsume.mockResolvedValue({ kind: "consumed", state: {} as never, units: 10 });
    const garde = await requiertCreditsOu402({
      userId: "u1",
      effort: "agent_run",
      reference: "agent_run_u1_e1",
    });
    expect(garde).toBeNull();
    expect(mockedConsume).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        units: 10,
        reference: "agent_run_u1_e1",
        metadata: expect.objectContaining({ effort: "agent_run" }),
      }),
    );
  });

  it("crédits épuisés ET recharge impossible → Response 402 avec message explicite", async () => {
    mockedConsume.mockRejectedValue(
      new InsufficientCreditsError("Crédits d'utilisation du jour épuisés (0 restants, 15 requis).", 0, 15),
    );
    const garde = await requiertCreditsOu402({ userId: "u1", effort: "media_voix", reference: "r2" });
    expect(garde).not.toBeNull();
    expect(garde?.status).toBe(402);
    const body = (await garde?.json()) as { error?: string };
    expect(body.error).toContain("épuisés");
  });

  it("recharge automatique réussie → la requête passe normalement", async () => {
    mockedConsume.mockResolvedValue({ kind: "recharged_and_consumed", state: {} as never, units: 15, rechargeUnits: 1500 });
    const garde = await requiertCreditsOu402({ userId: "u1", effort: "media_voix", reference: "r3" });
    expect(garde).toBeNull();
  });

  it("panne d'infrastructure → fail-open (la requête passe, jamais bloquée)", async () => {
    mockedConsume.mockRejectedValue(new Error("Firestore unavailable"));
    const garde = await requiertCreditsOu402({ userId: "u1", effort: "chat", reference: "r4" });
    expect(garde).toBeNull();
  });

  it("mode libre (kind: free_mode) → la requête passe sans débit", async () => {
    mockedConsume.mockResolvedValue({ kind: "free_mode" });
    const garde = await requiertCreditsOu402({ userId: "u1", effort: "chat", reference: "r5" });
    expect(garde).toBeNull();
  });

  it("message 402 standardisé pour une erreur non-Insufficient", () => {
    expect(effortShortfallMessage(new Error("boom"))).toBe("Crédits d'utilisation insuffisants.");
    expect(effortShortfallMessage(new InsufficientCreditsError("détail", 0, 5))).toBe("détail");
  });
});
