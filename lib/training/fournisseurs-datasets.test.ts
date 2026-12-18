import { describe, expect, it } from "vitest";

import {
  FOURNISSEURS_DATASETS,
  MODALITES_DATASETS,
  listerFournisseursDatasets,
  fournisseursParModalite,
  trouverFournisseurDatasets,
  type ModaliteDataset,
} from "./fournisseurs-datasets";

/* ------------------------------------------------------------------ */
/* LES 10 FOURNISSEURS DE DATASETS GRATUITS — demande propriétaire       */
/* 2026-12-17 : ils servent à entraîner les modèles IA des utilisateurs. */
/* ------------------------------------------------------------------ */

describe("fournisseurs-datasets", () => {
  it("référence exactement 10 fournisseurs", () => {
    expect(FOURNISSEURS_DATASETS).toHaveLength(10);
    expect(listerFournisseursDatasets()).toHaveLength(10);
  });

  it("noms officiels des 10 fournisseurs attendus", () => {
    const noms = FOURNISSEURS_DATASETS.map((f) => f.nom);
    expect(noms).toEqual([
      "Hugging Face Datasets",
      "Kaggle Datasets",
      "Common Crawl",
      "Wikimedia Dumps (Wikipédia)",
      "The Pile (EleutherAI)",
      "RedPajama-Data (Together AI)",
      "Mozilla Common Voice",
      "LAION-5B",
      "The Stack v2 (BigCode)",
      "Open Assistant (OASST2)",
    ]);
  });

  it("identifiants uniques et stables", () => {
    const ids = FOURNISSEURS_DATASETS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it("chaque fournisseur est gratuit avec une source officielle https valide", () => {
    for (const f of FOURNISSEURS_DATASETS) {
      expect(f.url).toMatch(/^https:\/\/[^\s]+$/);
      expect(() => new URL(f.url)).not.toThrow();
      expect(f.licence.trim().length).toBeGreaterThan(5);
      expect(f.acces.trim().length).toBeGreaterThan(5);
      expect(f.description.trim().length).toBeGreaterThan(40);
      expect(f.volume.trim().length).toBeGreaterThan(3);
      expect(f.langues.trim().length).toBeGreaterThan(2);
      expect(f.usages.length).toBeGreaterThanOrEqual(2);
      for (const usage of f.usages) expect(usage.trim().length).toBeGreaterThan(5);
    }
  });

  it("modalités valides et couverture complète des 7 modalités", () => {
    const couvertes = new Set<ModaliteDataset>();
    for (const f of FOURNISSEURS_DATASETS) {
      expect(f.modalites.length).toBeGreaterThanOrEqual(1);
      for (const m of f.modalites) {
        expect(MODALITES_DATASETS).toContain(m);
        couvertes.add(m);
      }
    }
    // Toutes les modalités d'entraînement sont couvertes par AU MOINS un
    // fournisseur (texte, conversations, code, audio, image, tabulaire, web).
    expect([...couvertes].sort()).toEqual([...MODALITES_DATASETS].sort());
  });

  it("fournisseursParModalite filtre correctement", () => {
    const audio = fournisseursParModalite("audio");
    expect(audio.map((f) => f.id)).toContain("common-voice");
    const code = fournisseursParModalite("code");
    expect(code.map((f) => f.id)).toContain("the-stack-v2");
    const web = fournisseursParModalite("web");
    expect(web).toHaveLength(1);
    expect(web[0].id).toBe("common-crawl");
    expect(fournisseursParModalite("tabulaire").map((f) => f.id)).toContain("kaggle-datasets");
  });

  it("trouverFournisseurDatasets répond par id comme par nom", () => {
    expect(trouverFournisseurDatasets("common-voice")?.nom).toBe("Mozilla Common Voice");
    expect(trouverFournisseurDatasets("Mozilla Common Voice")?.id).toBe("common-voice");
    expect(trouverFournisseurDatasets("  HUGGING FACE DATASETS ")?.id).toBe("huggingface-datasets");
    expect(trouverFournisseurDatasets("inexistant")).toBeUndefined();
    expect(trouverFournisseurDatasets("")).toBeUndefined();
    expect(trouverFournisseurDatasets("   ")).toBeUndefined();
  });

  it("listerFournisseursDatasets renvoie des copies défensives", () => {
    const liste = listerFournisseursDatasets();
    liste[0].nom = "muté";
    liste[0].modalites.push("web" as ModaliteDataset);
    expect(FOURNISSEURS_DATASETS[0].nom).not.toBe("muté");
    expect(FOURNISSEURS_DATASETS[0].modalites).not.toContain("web");
  });
});
