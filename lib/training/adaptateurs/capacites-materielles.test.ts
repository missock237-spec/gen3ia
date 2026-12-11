import { describe, it, expect } from "vitest";
import { capacitesMaterielles, PROJETS_ML, RECETTES_LITGPT, RECETTES_TORCHTUNE } from "./capacites-materielles";

describe("adaptateurs ML → gen3 : capacités matérielles réelles", () => {
  it("les 9 dépôts clonés sont couverts avec leur apport réel", () => {
    expect(PROJETS_ML.map((p) => p.nom).sort()).toEqual(
      ["Megatron-LM", "PixArt-alpha", "StyleTTS2", "audiocraft", "diffusers", "espnet", "kandinsky-5", "litgpt", "torchtune"],
    );
    for (const p of PROJETS_ML) {
      expect(p.apportGen3.length).toBeGreaterThan(60);
    }
  });

  it("verdict honnête : sans GPU, TOUT entraînement ML est bloqué — et le corpus est l'apport réel", async () => {
    const c = await capacitesMaterielles();
    expect(c.ramTotaleGo).toBeGreaterThan(0);
    if (!c.gpuDetecte) {
      for (const v of c.verdicts) {
        expect(v["entraînement"]).toBe("bloqué");
        expect(v.raison).toMatch(/aucun GPU/);
      }
    }
    expect(c.entrainementGen3Reel).toContain("it154");
  });

  it("recettes litgpt/torchtune traduites avec chemin GPU chiffré", () => {
    expect(RECETTES_LITGPT.length).toBeGreaterThanOrEqual(2);
    expect(RECETTES_TORCHTUNE.every((r) => r.gpuVramGo > 0 && r.etapes.length >= 3)).toBe(true);
    expect(RECETTES_LITGPT.some((r) => r.methode === "finetune-lora")).toBe(true);
  });
});
