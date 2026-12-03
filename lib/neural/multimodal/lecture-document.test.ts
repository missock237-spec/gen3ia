/**
 * TESTS DE LA LECTURE DE DOCUMENTS LOCALE (audit 2026-12 — P0 OCR).
 * Le lecteur Tesseract est INJECTÉ (aucun réseau, aucun WASM en test) —
 * la normalisation du texte, le comptage honnête (lignes, mots, confiance)
 * et les refus honnêtes sont testés réellement.
 */

import { describe, expect, it } from "vitest";

import { lireTexteImage, normaliserTexteOcr, type LecteurOcr } from "./lecture-document";

describe("Audit 2026-12 — LECTURE OCR (normalisation déterministe)", () => {
  it("compacte les espaces et trim chaque ligne sans toucher au contenu lu", () => {
    const brut = "  Facture   N°  2026-12\t\tTOTAL:   9 750 FCFA  \r\n\r\n\r\n\r\nMerci   de votre confiance ";
    expect(normaliserTexteOcr(brut)).toBe("Facture N° 2026-12 TOTAL: 9 750 FCFA\n\nMerci de votre confiance");
  });

  it("un texte vide reste vide (aucune invention de contenu)", () => {
    expect(normaliserTexteOcr("   \n   ")).toBe("");
  });
});

describe("Audit 2026-12 — LECTURE OCR (pipeline Tesseract local, injecté)", () => {
  it("lit une image et compte lignes, mots et confiance honnêtement", async () => {
    const lecteur: LecteurOcr = async (png, langues) => {
      // Le pré-traitement sharp a bien produit un PNG non vide.
      expect(png.length).toBeGreaterThan(0);
      expect(langues).toBe("fra+eng");
      return { texte: "Première ligne\nDeuxième ligne avec des mots", confiance: 87.54 };
    };
    const sharp = (await import("sharp")).default;
    const vraiPng = await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: 250, g: 250, b: 250 } } }).png().toBuffer();
    const resultat = await lireTexteImage(vraiPng, { lecteur });
    expect(resultat.comprise).toBe(true);
    expect(resultat.moteur).toBe("tesseract-local-wasm");
    expect(resultat.texte).toBe("Première ligne\nDeuxième ligne avec des mots");
    expect(resultat.nbLignes).toBe(2);
    expect(resultat.nbMots).toBe(7);
    expect(resultat.confianceMoyenne).toBe(87.5);
    expect(resultat.aucunTexte).toBe(false);
  });

  it("aucun texte détecté → aucunTexte vaut true (le cerveau refuse d'inventer)", async () => {
    const lecteur: LecteurOcr = async () => ({ texte: "   \n  ", confiance: 0 });
    const sharp = (await import("sharp")).default;
    const vraiPng = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 0, g: 0, b: 0 } } }).png().toBuffer();
    const resultat = await lireTexteImage(vraiPng, { lecteur });
    expect(resultat.aucunTexte).toBe(true);
    expect(resultat.texte).toBe("");
    expect(resultat.nbLignes).toBe(0);
    expect(resultat.nbMots).toBe(0);
  });

  it("une image vide est refusée honnêtement", async () => {
    await expect(lireTexteImage(Buffer.alloc(0))).rejects.toThrow(/refus honnête/);
  });

  it("une image trop volumineuse est refusée honnêtement (plafond OCR local)", async () => {
    const gros = Buffer.alloc(21 * 1024 * 1024, 1);
    await expect(lireTexteImage(gros)).rejects.toThrow(/trop volumineuse/);
  });

  it("les langues demandées sont transmises telles quelles au lecteur", async () => {
    let languesRecues = "";
    const lecteur: LecteurOcr = async (_png, langues) => {
      languesRecues = langues;
      return { texte: "bonjour", confiance: 50 };
    };
    const sharp = (await import("sharp")).default;
    const vraiPng = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
    await lireTexteImage(vraiPng, { langues: "fra", lecteur });
    expect(languesRecues).toBe("fra");
  });
});

describe("Audit 2026-12 — surface de lecture", () => {
  it("déclare le moteur WASM et les langues par défaut", async () => {
    const { surfaceLecture } = await import("./lecture-document");
    const surface = surfaceLecture();
    expect(surface.moteur).toBe("tesseract-local-wasm");
    expect(surface.languesDefaut).toBe("fra+eng");
  });
});
