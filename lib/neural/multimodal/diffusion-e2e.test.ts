import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { planifierScene } from "./encodeur-prompt-scene";
import { tenterDiffusionLocale, cheminOnnx } from "./fournisseur-diffusion";
import { creerLivraisonMultimodale } from "./facade-multimodale";
import type { ProfilVoix } from "./generateur-voix";

/** TEST END-TO-END DE LA DIFFUSION LOCALE : le UNet entraîné sur les 3
 *  datasets Kaggle (CIFAR-10, CelebA, COCO) débuisse en Node (onnxruntime
 *  CPU) et produit un PNG réel — étiquette honnête structurel-local. */

describe("diffusion locale end-to-end (modèle entraîné réel)", () => {
  it("génère un PNG 256×256 déterministe via onnxruntime-node", { timeout: 120_000 }, async () => {
    expect(existsSync(cheminOnnx())).toBe(true); // asset embarqué dans le dépôt
    process.env.GEN3_DIFFUSION = "1";
    try {
      const plan = planifierScene("un avion dans un ciel bleu, plein jour");
      const rendu = await tenterDiffusionLocale(plan);
      expect(rendu).not.toBeNull();
      expect(rendu!.png.length).toBeGreaterThan(1000);
      expect(rendu!.png.slice(1, 4).toString("latin1")).toBe("PNG"); // signature réelle
      expect(rendu!.fournisseur).toContain("gen3-diffusion-local-32");
      expect(rendu!.niveauRealisme).toBe("structurel-local"); // jamais photoréaliste-réseau
      // déterminisme : même plan → mêmes octets
      const rendu2 = await tenterDiffusionLocale(plan);
      expect(rendu2!.png.equals(rendu!.png)).toBe(true);
    } finally {
      delete process.env.GEN3_DIFFUSION;
    }
  });

  it("la façade livre la diffusion locale quand elle est active", { timeout: 120_000 }, async () => {
    process.env.GEN3_DIFFUSION = "1";
    try {
      const profil = { nom: "declaré-neutre", consentement: "déclaré" } as unknown as ProfilVoix;
      // prompt SANS classe reconnue → repli composeur structurel (jamais
      // hors-sujet) ; prompt AVEC classe → diffusion conditionnelle
      const sansClasse = await creerLivraisonMultimodale("une rue la nuit, néon", profil);
      expect(sansClasse.image.fournisseur).not.toContain("gen3-diffusion-local-32");
      const avecClasse = await creerLivraisonMultimodale("un homme de profil, studio", profil);
      expect(avecClasse.image.fournisseur).toContain("gen3-diffusion-local-32");
      expect(avecClasse.image.fournisseur).toContain("visage"); // classe suivie
    } finally {
      delete process.env.GEN3_DIFFUSION;
    }
  });
});
