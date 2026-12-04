/**
 * GARDE IMAGE QUALITÉ COMMERCIALE — polirImageRealiste (demande 2026-12-03 :
 * « génération réaliste prête à être commercialisée »). Verrous :
 *  1. Une image du professeur est livrée à la TAILLE EXACTE du ratio demandé,
 *     en JPEG 92 progressif (contrat commercial, jamais de format flottant) ;
 *  2. L'accentuation + saturation légère sont appliquées (netteté de studio) ;
 *  3. JAMAIS BLOQUANT : flux court ou corrompu → image brute d'origine,
 *     `poli: false` + détail honnête (un polissage raté ne coûte jamais une
 *     image — même convention que voix-realiste).
 */
import { describe, expect, it } from "vitest";
import sharp from "sharp";

import { polirImageRealiste, tailleCibleDepuisRatio } from "@/lib/neural/image-qualite";

/** Fabrique une image de test RÉELLE (dégradé + bruit — rien d'uni : le
 *  polissage doit traiter une image crédible, pas un aplat). */
async function imageReelle(largeur: number, hauteur: number): Promise<Buffer> {
  const grad = Buffer.alloc(largeur * hauteur * 3);
  for (let y = 0; y < hauteur; y += 1) {
    for (let x = 0; x < largeur; x += 1) {
      const i = (y * largeur + x) * 3;
      grad[i] = (x * 255) / largeur;
      grad[i + 1] = (y * 255) / hauteur;
      grad[i + 2] = ((x + y) % 97) * 2;
    }
  }
  return sharp(grad, { raw: { width: largeur, height: hauteur, channels: 3 } }).png().toBuffer();
}

describe("polirImageRealiste — livraison commerciale", () => {
  it("livre la TAILLE EXACTE du ratio demandé, en JPEG (16:9 → 1344×768)", async () => {
    const brut = await imageReelle(800, 600);
    const polie = await polirImageRealiste({ buffer: brut, mime: "image/png" }, { largeur: 1344, hauteur: 768 });
    expect(polie.poli).toBe(true);
    expect(polie.mime).toBe("image/jpeg");
    expect(polie.detail).toBeUndefined();
    const meta = await sharp(polie.buffer).metadata();
    expect(meta.width).toBe(1344);
    expect(meta.height).toBe(768);
    expect(meta.format).toBe("jpeg");
    expect(polie.buffer.length).toBeGreaterThan(4096);
  });

  it("recadre couvrant sans déformation (portrait → carré 1:1)", async () => {
    const brut = await imageReelle(600, 1200); // ratio 1:2 source
    const polie = await polirImageRealiste({ buffer: brut, mime: "image/png" }, { largeur: 1024, hauteur: 1024 });
    expect(polie.poli).toBe(true);
    const meta = await sharp(polie.buffer).metadata();
    expect(meta.width).toBe(1024);
    expect(meta.height).toBe(1024);
  });

  it("WebP du professeur → JPEG universel (compatibilité livraison)", async () => {
    const png = await imageReelle(512, 512);
    const webp = await sharp(png).webp().toBuffer();
    const polie = await polirImageRealiste({ buffer: webp, mime: "image/webp" }, { largeur: 1024, hauteur: 1024 });
    expect(polie.poli).toBe(true);
    expect(polie.mime).toBe("image/jpeg");
    const meta = await sharp(polie.buffer).metadata();
    expect(meta.format).toBe("jpeg");
  });

  it("flux trop court → repli honnête image brute (jamais bloquant)", async () => {
    const petit = Buffer.alloc(2048, 9);
    const polie = await polirImageRealiste({ buffer: petit, mime: "image/png" }, { largeur: 1344, hauteur: 768 });
    expect(polie.poli).toBe(false);
    expect(polie.buffer).toBe(petit);
    expect(polie.mime).toBe("image/png");
    expect(polie.detail).toContain("flux trop court");
  });

  it("flux corrompu → repli image brute avec détail (aucune exception sortie)", async () => {
    const corrompu = Buffer.concat([Buffer.from("PK-NOT-AN-IMAGE-"), Buffer.alloc(8192, 3)]);
    const polie = await polirImageRealiste({ buffer: corrompu, mime: "image/png" }, { largeur: 512, hauteur: 512 });
    expect(polie.poli).toBe(false);
    expect(polie.buffer).toBe(corrompu);
    expect(polie.detail).toContain("repli image brute");
  });
});

describe("tailleCibleDepuisRatio — mapping commercial", () => {
  it("couvre tous les ratios gen3 (16:9 YouTube, 9:16 vertical, 1:1…)", () => {
    expect(tailleCibleDepuisRatio("16:9")).toEqual({ largeur: 1344, hauteur: 768 });
    expect(tailleCibleDepuisRatio("9:16")).toEqual({ largeur: 768, hauteur: 1344 });
    expect(tailleCibleDepuisRatio("1:1")).toEqual({ largeur: 1024, hauteur: 1024 });
    expect(tailleCibleDepuisRatio("3:2")).toEqual({ largeur: 1248, hauteur: 832 });
    expect(tailleCibleDepuisRatio(undefined)).toEqual({ largeur: 1024, hauteur: 1024 });
    expect(tailleCibleDepuisRatio("ratio-inconnu")).toEqual({ largeur: 1024, hauteur: 1024 });
  });
});
