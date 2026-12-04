/**
 * GARDES RECONNAISSANCE ONNX — pont vers les modèles GPU Colab (notebook
 * colab/gen3-entrainement-colab.ipynb, entraînement grande échelle — demande
 * propriétaire 2026-12-04). Sans modèle ONNX présent dans modeles/ (cas
 * normal du dépôt : les ONNX Colab ne sont pas committés), TOUTE la chaîne
 * doit être FAIL-SOFT (null, jamais d'échec) — les classifieurs CPU gen3
 * restent alors actifs. Le chemin RÉEL (modèle présent) est validé en
 * intégration par un modèle fantôme ONNX (scripts/modele_onnx_fantome.py)
 * et par le notebook lui-même à l'exécution.
 */
import { describe, expect, it } from "vitest";
import { reconnaitreImageOnnx, reconnaitreAudioOnnx, reconnaitreActionOnnx, reinitialiserCacheOnnx } from "@/lib/neural/entrainement-datasets/reconnaissance-onnx";

describe("reconnaissance-onnx — fail-soft sans modèle Colab présent", () => {
  it("image : sans objets.onnx → null (repli classifieurs CPU gen3)", async () => {
    const p = await reconnaitreImageOnnx(Buffer.alloc(2048, 7), "objets");
    expect(p).toBeNull();
  });

  it("audio : sans langues.onnx → null", async () => {
    const p = await reconnaitreAudioOnnx(Buffer.alloc(2048, 7), "langues");
    expect(p).toBeNull();
  });

  it("vidéo : sans actions.onnx (fichier inexistant) → null", async () => {
    const p = await reconnaitreActionOnnx("/inexistant/video.mp4", "actions");
    expect(p).toBeNull();
  });

  it("cache réinitialisable sans erreur", () => {
    expect(() => reinitialiserCacheOnnx()).not.toThrow();
  });
});
