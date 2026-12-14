import { describe, expect, it } from "vitest";

import {
  betasDepuisConfig,
  construirePlanificateurEuler,
  normaliserEntreeUnet,
  pasEuler,
  predireX0,
  timestepsDepuisConfig,
  type ConfigPlanificateur,
} from "./planificateur-euler";

/** Configuration réelle du bundle stabilityai/sd-turbo. */
const CONFIG_SD_TURBO: ConfigPlanificateur = {
  beta_start: 0.00085,
  beta_end: 0.012,
  beta_schedule: "scaled_linear",
  num_train_timesteps: 1000,
  timestep_spacing: "trailing",
  steps_offset: 1,
  prediction_type: "epsilon",
};

/** Valeurs de référence calculées depuis le scheduler_config.json réel. */
const REFERENCES: Record<number, { timesteps: number[]; sigmas: number[] }> = {
  1: { timesteps: [999], sigmas: [14.614641, 0] },
  2: { timesteps: [999, 499], sigmas: [14.614641, 1.612886, 0] },
  4: {
    timesteps: [999, 749, 499, 249],
    sigmas: [14.614641, 4.081729, 1.612886, 0.693205, 0],
  },
  8: {
    timesteps: [999, 874, 749, 624, 499, 374, 249, 124],
    sigmas: [14.614641, 7.297352, 4.081729, 2.492531, 1.612886, 1.068951, 0.693205, 0.397746, 0],
  },
};

describe("planificateur Euler — conformité SD-Turbo", () => {
  it("produit les timesteps `trailing` de diffusers", () => {
    for (const [pas, attendu] of Object.entries(REFERENCES)) {
      expect(timestepsDepuisConfig(CONFIG_SD_TURBO, Number(pas))).toEqual(attendu.timesteps);
    }
  });

  it("produit les sigmas réels du bundle (et non un ramp linéaire)", () => {
    for (const [pas, attendu] of Object.entries(REFERENCES)) {
      const plan = construirePlanificateurEuler(CONFIG_SD_TURBO, Number(pas));
      expect(plan.sigmas).toHaveLength(attendu.sigmas.length);
      plan.sigmas.forEach((sigma, i) => {
        expect(sigma).toBeCloseTo(attendu.sigmas[i], 4);
      });
    }
  });

  it("termine toujours par un sigma nul (état entièrement débruité)", () => {
    for (const pas of [1, 2, 3, 4, 6, 8]) {
      const plan = construirePlanificateurEuler(CONFIG_SD_TURBO, pas);
      expect(plan.sigmas[plan.sigmas.length - 1]).toBe(0);
      expect(plan.timesteps).toHaveLength(pas);
      expect(plan.sigmas).toHaveLength(pas + 1);
    }
  });

  it("ne confond pas le planning linéaire avec le planning réel", () => {
    const plan = construirePlanificateurEuler(CONFIG_SD_TURBO, 4);
    // L'ancien code produisait 14.61 / 10.96 / 7.31 / 3.66 : écart > 2x.
    expect(plan.sigmas[1]).toBeLessThan(5);
    expect(plan.sigmas[2]).toBeLessThan(2);
  });

  it("respecte les betas linéaires quand le bundle les déclare", () => {
    const betas = betasDepuisConfig({
      beta_start: 0.0001,
      beta_end: 0.02,
      beta_schedule: "linear",
      num_train_timesteps: 10,
    });
    expect(betas[0]).toBeCloseTo(0.0001, 8);
    expect(betas[9]).toBeCloseTo(0.02, 8);
  });

  it("borne le nombre de pas dans [1, 16]", () => {
    expect(construirePlanificateurEuler(CONFIG_SD_TURBO, 0).pas).toBe(1);
    expect(construirePlanificateurEuler(CONFIG_SD_TURBO, 99).pas).toBe(16);
  });
});

describe("pas d'Euler — arithmétique", () => {
  it("normalise l'entrée UNet par sqrt(σ² + 1)", () => {
    const latents = Float32Array.from([2, 4]);
    const sortie = normaliserEntreeUnet(latents, 3);
    expect(sortie[0]).toBeCloseTo(2 / Math.sqrt(10), 6);
    expect(sortie[1]).toBeCloseTo(4 / Math.sqrt(10), 6);
  });

  it("à un pas (σ_next = 0), revient exactement à latents − σ·ε", () => {
    const latents = Float32Array.from([1, -2, 0.5]);
    const eps = Float32Array.from([0.1, 0.2, -0.3]);
    const sortie = pasEuler(latents, eps, 14.614641, 0, "epsilon");
    for (let i = 0; i < latents.length; i++) {
      expect(sortie[i]).toBeCloseTo(latents[i] - 14.614641 * eps[i], 5);
    }
  });

  it("ne re-multiplie PAS les latents par σ/σ_max entre deux pas", () => {
    // Régression du bug 2026-12-14 : l'ancien code faisait
    // latents * (σ/σ_max) puis retranchait (σ − σ_next)·ε, ce qui éteignait
    // progressivement l'image. Ici, un ε nul doit laisser les latents
    // strictement inchangés, quel que soit le pas.
    const latents = Float32Array.from([3, -1.5]);
    const eps = Float32Array.from([0, 0]);
    const sortie = pasEuler(latents, eps, 4.081729, 1.612886, "epsilon");
    expect(Array.from(sortie)).toEqual(Array.from(latents));
  });

  it("supporte v_prediction (backbones dérivés)", () => {
    const latents = Float32Array.from([1]);
    const v = Float32Array.from([0.5]);
    const sigma = 2;
    const x0 = predireX0(latents, v, sigma, "v_prediction");
    expect(x0[0]).toBeCloseTo(0.5 * (-2 / Math.sqrt(5)) + 1 / 5, 6);
  });
});
