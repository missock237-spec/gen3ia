/**
 * TESTS config-env — chaque variable d'environnement annoncée par la mission
 * est mesurée : défaut, borne basse, borne haute, valeur invalide (repli
 * déterministe), désactivation explicite.
 */

import { describe, expect, it } from "vitest";

import { configLiveDepuisEnv, configParDefaut } from "./config-env";

describe("configLiveDepuisEnv — variables GEN3IA_LIVE_* mesurées", () => {
  it("les défauts sont actifs, ~1 img/s, session 2 h, vision interne", () => {
    const c = configLiveDepuisEnv({});
    expect(c.active).toBe(true);
    expect(c.intervalleFrameMs).toBe(900);
    expect(c.dureeMaxSessionMs).toBe(2 * 60 * 60 * 1000);
    expect(c.fournisseurVision).toBe("interne");
    expect(configParDefaut()).toEqual(c);
  });

  it("GEN3IA_LIVE_ENABLED=false|0|off désactive (majuscules et espaces tolérés)", () => {
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_ENABLED: "false" }).active).toBe(false);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_ENABLED: "0" }).active).toBe(false);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_ENABLED: "OFF" }).active).toBe(false);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_ENABLED: "true" }).active).toBe(true);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_ENABLED: "" }).active).toBe(true);
  });

  it("l'intervalle de frames est borné [200, 5000] et arrondi", () => {
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_FRAME_INTERVAL_MS: "500" }).intervalleFrameMs).toBe(500);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_FRAME_INTERVAL_MS: "10" }).intervalleFrameMs).toBe(200);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_FRAME_INTERVAL_MS: "99999" }).intervalleFrameMs).toBe(5000);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_FRAME_INTERVAL_MS: "450.7" }).intervalleFrameMs).toBe(451);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_FRAME_INTERVAL_MS: "abc" }).intervalleFrameMs).toBe(900);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_FRAME_INTERVAL_MS: "-5" }).intervalleFrameMs).toBe(900);
  });

  it("la durée maximale de session est bornée (min 1 min, max 24 h)", () => {
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_MAX_SESSION_DURATION_MS: "30000" }).dureeMaxSessionMs).toBe(60_000);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_MAX_SESSION_DURATION_MS: "999999999" }).dureeMaxSessionMs).toBe(24 * 60 * 60 * 1000);
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_MAX_SESSION_DURATION_MS: "7200000" }).dureeMaxSessionMs).toBe(7_200_000);
  });

  it("le fournisseur vision ne prend que les valeurs déclarées", () => {
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_VISION_PROVIDER: "desactive" }).fournisseurVision).toBe("desactive");
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_VISION_PROVIDER: "externe-fictif" }).fournisseurVision).toBe("interne");
    expect(configLiveDepuisEnv({ GEN3IA_LIVE_VISION_PROVIDER: undefined }).fournisseurVision).toBe("interne");
  });
});
