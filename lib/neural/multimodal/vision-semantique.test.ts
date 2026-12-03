/**
 * TESTS DE LA VISION SÉMANTIQUE LOCALE (audit 2026-12 — catégorisation
 * CLIP). Le classifieur est INJECTÉ (aucun réseau, aucun modèle en test) —
 * la grille déclarée, le remappage prompt EN → étiquette FR, le seuil de
 * fiabilité et le refus d'inventer sont testés réellement.
 */

import { describe, expect, it } from "vitest";

import { comprendreImageSemantiquement, ETIQUETTES_SCENE, type ClassifieurClip } from "./vision-semantique";

describe("Audit 2026-12 — VISION SÉMANTIQUE (grille déclarée)", () => {
  it("chaque étiquette est unique et chaque prompt est unique", () => {
    const etiquettes = ETIQUETTES_SCENE.map((e) => e.etiquette);
    const prompts = ETIQUETTES_SCENE.map((e) => e.prompt);
    expect(new Set(etiquettes).size).toBe(etiquettes.length);
    expect(new Set(prompts).size).toBe(prompts.length);
    for (const e of ETIQUETTES_SCENE) {
      expect(e.etiquette.length).toBeGreaterThan(2);
      expect(e.prompt.length).toBeGreaterThan(5);
    }
  });

  it("la grille couvre les documents d'usage professionnel visés par l'audit", () => {
    const etiquettes = ETIQUETTES_SCENE.map((e) => e.etiquette).join(" | ");
    expect(etiquettes).toContain("facture");
    expect(etiquettes).toContain("document");
    expect(etiquettes).toContain("capture d'écran");
    expect(etiquettes).toContain("graphique");
  });

  it("les prompts sont en anglais (langue d'entraînement de CLIP) — doctrine honnête", () => {
    // Le prompt doit être anglais ; l'étiquette doit être française.
    const e = ETIQUETTES_SCENE[0];
    expect(e?.prompt).toMatch(/^a /);
    expect(e?.prompt).not.toMatch(/une |un |la |le /);
  });
});

describe("Audit 2026-12 — VISION SÉMANTIQUE (catégorisation CLIP, injectée)", () => {
  it("remappe les prompts EN vers les étiquettes FR et trie par score", async () => {
    const prompts = ETIQUETTES_SCENE.map((e) => e.prompt);
    const classifieur: ClassifieurClip = async (png, candidats) => {
      expect(png.length).toBeGreaterThan(0);
      expect(candidats).toEqual(prompts);
      // Réponse volontairement en désordre : le module doit trier.
      return [
        { label: prompts[5], score: 0.31 },
        { label: prompts[0], score: 0.62 },
        { label: prompts[2], score: 0.45 },
      ];
    };
    const png = Buffer.from([1, 2, 3]);
    const resultat = await comprendreImageSemantiquement(png, { classifieur, topK: 3 });
    expect(resultat.comprise).toBe(true);
    expect(resultat.moteur).toBe("clip-local-onnx");
    expect(resultat.etiquettes.map((e) => e.etiquette)).toEqual(["portrait de personne", "document ou papier scanné", "capture d'écran de code"]);
    expect(resultat.etiquettes[0]?.score).toBe(0.62);
    expect(resultat.fiable).toBe(true);
    expect(resultat.descriptionHonnete).toContain("PAS une description exhaustive");
  });

  it("les étiquettes sous le seuil sont écartées (jamais de catégorie douteuse)", async () => {
    const prompts = ETIQUETTES_SCENE.map((e) => e.prompt);
    const classifieur: ClassifieurClip = async () => [
      { label: prompts[0], score: 0.4 },
      { label: prompts[1], score: 0.05 },
      { label: prompts[2], score: 0.11 },
    ];
    const resultat = await comprendreImageSemantiquement(Buffer.from([1]), { classifieur, seuil: 0.12 });
    expect(resultat.etiquettes.length).toBe(1);
    expect(resultat.etiquettes[0]?.etiquette).toBe("portrait de personne");
  });

  it("aucune catégorie au-dessus du seuil → fiable=false et refus d'inventer", async () => {
    const prompts = ETIQUETTES_SCENE.map((e) => e.prompt);
    const classifieur: ClassifieurClip = async () => prompts.map((label) => ({ label, score: 0.02 }));
    const resultat = await comprendreImageSemantiquement(Buffer.from([1]), { classifieur, seuil: 0.12 });
    expect(resultat.fiable).toBe(false);
    expect(resultat.etiquettes.length).toBe(0);
    expect(resultat.descriptionHonnete).toContain("refuse d'inventer");
  });

  it("topK borne le nombre d'étiquettes renvoyées", async () => {
    const prompts = ETIQUETTES_SCENE.map((e) => e.prompt);
    const classifieur: ClassifieurClip = async () => prompts.map((label, i) => ({ label, score: 0.9 - i * 0.01 }));
    const resultat = await comprendreImageSemantiquement(Buffer.from([1]), { classifieur, topK: 2, seuil: 0 });
    expect(resultat.etiquettes.length).toBe(2);
  });

  it("une image vide est refusée honnêtement", async () => {
    const classifieur: ClassifieurClip = async () => [];
    await expect(comprendreImageSemantiquement(Buffer.alloc(0), { classifieur })).rejects.toThrow(/refus honnête/);
  });

  it("un label inconnu du remappage est reporté tel quel (jamais perdu)", async () => {
    const classifieur: ClassifieurClip = async () => [{ label: "prompt inconnu du remappage", score: 0.9 }];
    const resultat = await comprendreImageSemantiquement(Buffer.from([1]), { classifieur });
    expect(resultat.etiquettes[0]?.etiquette).toBe("prompt inconnu du remappage");
  });
});

describe("Audit 2026-12 — surface de sémantique", () => {
  it("déclare le moteur, le modèle et la taille de la grille", async () => {
    const { surfaceSemantique } = await import("./vision-semantique");
    const surface = surfaceSemantique();
    expect(surface.moteur).toBe("clip-local-onnx");
    expect(surface.modele).toBe("Xenova/clip-vit-base-patch32");
    expect(surface.tailleGrille).toBe(ETIQUETTES_SCENE.length);
    expect(surface.tailleGrille).toBeGreaterThanOrEqual(24);
  });
});
