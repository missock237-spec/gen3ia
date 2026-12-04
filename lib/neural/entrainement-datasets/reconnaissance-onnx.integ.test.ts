/**
 * INTÉGRATION RÉELLE onnxruntime-node (gated GEN3_TEST_ONNX_FANTOME=1).
 * Utilise un modèle ONNX fantôme (scripts/modele_onnx_fantome.py : GAP →
 * Flatten → Gemm, poids fixes) déposé temporairement dans modeles/ pour
 * valider le pont COMPLET : chargement session, prétraitement image sharp,
 * exécution, lecture logits + softmax + étiquettes. C'est exactement la
 * chaîne qui chargera les modèles GPU Colab (objets/scenes/animaux/personnes/
 * sons-familles/genres-musique/langues/actions).
 * Nettoyage : rm modeles/objets.onnx modeles/objets-etiquettes.json après le test.
 */
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { reconnaitreImageOnnx } from "@/lib/neural/entrainement-datasets/reconnaissance-onnx";

describe.skipIf(process.env.GEN3_TEST_ONNX_FANTOME !== "1")("pont onnxruntime-node réel (modèle fantôme)", () => {
  it("charge un ONNX réel, exécute l'inférence image et retourne une prédiction honnête", async () => {
    const image = await sharp({
      create: { width: 160, height: 120, channels: 3, background: { r: 120, g: 80, b: 40 } },
    }).png().toBuffer();
    const p = await reconnaitreImageOnnx(image, "objets");
    expect(p).not.toBeNull();
    expect(p!.top.length).toBe(3);
    expect(p!.confiance).toBeGreaterThan(0);
    expect(p!.confiance).toBeLessThanOrEqual(1);
    expect(p!.exactitudeEntrainement).toBe(0); // fantôme : exactitude 0 honnête
    expect(typeof p!.classe).toBe("string");
  });
});
