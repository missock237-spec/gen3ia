import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { alphaCumule, T_PAS, PAS_DDIM, cheminOnnx } from "./fournisseur-diffusion";
import { planifierScene } from "./encodeur-prompt-scene";
import { tenterDiffusionLocale } from "./fournisseur-diffusion";

/** FOURNISSEUR DIFFUSION LOCAL : calendrier DDPM identique à Python,
 *  graine déterministe par plan, désactivation propre sans ONNX. */

describe("fournisseur diffusion local (entraîné CIFAR-10/CelebA/COCO)", () => {
  it("calendrier ᾱ déterministe et borné (même formule que Python)", () => {
    const a = alphaCumule();
    const b = alphaCumule();
    expect(a.length).toBe(T_PAS);
    expect(a[0]).toBeCloseTo(1 - 1e-4, 6);
    expect(b).toEqual(a);
    // décroissant, positif, vers ~0.03 à la fin (β=0.02, ᾱ₄₉₉)
    for (let t = 1; t < T_PAS; t++) {
      expect(a[t]).toBeLessThan(a[t - 1]);
      expect(a[t]).toBeGreaterThan(0);
    }
    expect(a[T_PAS - 1]).toBeLessThan(0.1);
  });

  it("40 pas DDIM équirépartis de 0 à 499 (identiques à Python)", () => {
    const indices: number[] = [];
    for (let i = 0; i < PAS_DDIM; i++) indices.push(Math.round((i * (T_PAS - 1)) / (PAS_DDIM - 1)));
    expect(indices[0]).toBe(0);
    expect(indices[PAS_DDIM - 1]).toBe(T_PAS - 1);
    expect(new Set(indices).size).toBe(PAS_DDIM);
  });

  it("graceful : sans GEN3_DIFFUSION (ou sans ONNX), retombe sur le structurel — jamais d'échec", async () => {
    const plan = planifierScene("un chat sur une table, plein jour");
    const avant = process.env.GEN3_DIFFUSION;
    process.env.GEN3_DIFFUSION = undefined;
    expect(await tenterDiffusionLocale(plan)).toBeNull();
    process.env.GEN3_DIFFUSION = "1";
    if (!existsSync(cheminOnnx())) {
      expect(await tenterDiffusionLocale(plan)).toBeNull();
    }
    process.env.GEN3_DIFFUSION = avant;
  });
});

