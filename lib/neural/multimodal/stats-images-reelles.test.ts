import { describe, it, expect } from "vitest";
import { planifierScene } from "./encodeur-prompt-scene";
import { STATS_IMAGES_REELLES, paletteFusionnee } from "./stats-images-reelles";
import { CORPUS_DATASETS_IMAGES_IT155 } from "../generation/corpus-datasets-images-it155";
import { CortexLangagierGen3 } from "../generation/language";

/** ENTRAÎNEMENT IMAGES RÉELS → GEN3 : les palettes mesurées sur les 3
 *  datasets Kaggle (CIFAR-10, CelebA, COCO) fondent au composeur, et les
 *  connaissances des datasets (it155) sont restituables dans le chat. */

describe("statistiques réelles des datasets d'images", () => {
  it("les 3 datasets sont mesurés avec des palettes naturelles plausibles", () => {
    for (const nom of ["cifar10", "celeba", "coco"] as const) {
      const s = STATS_IMAGES_REELLES[nom];
      expect(s.n_echantillons).toBeGreaterThan(0);
      expect(s.luminance_moyenne).toBeGreaterThan(0.2);
      expect(s.luminance_moyenne).toBeLessThan(0.8);
      // lumière : les pixels les plus brillants sont quasi blancs sur images naturelles
      expect(s.palette_globale.lumiere[0]).toBeGreaterThan(200);
    }
    // tons chair réels de CelebA : R > G > B (peau)
    const c = STATS_IMAGES_REELLES.celeba.palette_globale.sol;
    expect(c[0]).toBeGreaterThan(c[1]);
    expect(c[1]).toBeGreaterThan(c[2]);
  });

  it("la fusion palette est déterministe et tirée vers le régime réel", () => {
    const presetNuit = STATS_IMAGES_REELLES.coco.palette_globale; // n'importe quel preset
    const a = paletteFusionnee("nuit", presetNuit);
    const b = paletteFusionnee("nuit", presetNuit);
    expect(a).toEqual(b);
    // nuit → régime sombre de COCO : ciel plus sombre que le preset studio
    const sombre = STATS_IMAGES_REELLES.coco.regimes.sombre!;
    expect(sombre.cielHaut[0]).toBeLessThan(100);
    // plein-jour → régime lumineux : ciel clair
    const lumineux = STATS_IMAGES_REELLES.coco.regimes.lumineux!;
    expect(lumineux.cielHaut[0]).toBeGreaterThan(150);
  });

  it("le composeur hérite des palettes réelles (plans de scène fondus)", () => {
    const planJour = planifierScene("un chat sur une table, plein jour");
    const planNuit = planifierScene("une rue la nuit, néon");
    // différence réelle entre éclairages, tirée des datasets ET des presets
    expect(planJour.palette.cielHaut).not.toEqual(planNuit.palette.cielHaut);
    // palette ≠ preset brut : la fusion a bien appliqué la statistique réelle
    expect(planJour.palette.sol).not.toEqual([96, 128, 72]); // preset plein-jour brut
  });
});

describe("corpus datasets images it155 — entraînement et restitution", () => {
  it("le corpus est traçable et appris par le cortex", () => {
    expect(CORPUS_DATASETS_IMAGES_IT155.length).toBeGreaterThanOrEqual(18);
    const etiquettes = new Set(
      CORPUS_DATASETS_IMAGES_IT155.map((p) => /^\[dataset:[^\]]+\]/.exec(p.reponse)?.[0] ?? "absent"),
    );
    for (const e of ["[dataset:cifar10]", "[dataset:celeba]", "[dataset:coco]", "[dataset:kaggle-gen3]"]) {
      expect(etiquettes.has(e)).toBe(true);
    }
    const cortex = new CortexLangagierGen3();
    const stats = cortex.apprendre(CORPUS_DATASETS_IMAGES_IT155);
    expect(stats.pairesAjoutees).toBe(CORPUS_DATASETS_IMAGES_IT155.length);
    expect(cortex.apprendre(CORPUS_DATASETS_IMAGES_IT155).pairesAjoutees).toBe(0); // idempotent
  });

  it("RESTITUTION française : datasets, méthode et limites honnêtes", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(CORPUS_DATASETS_IMAGES_IT155);
    const questions = [
      "Avec quelles données as-tu appris à générer des images ?",
      "Comment fonctionne un modèle de diffusion comme le tien ?",
      "Peux-tu générer des images photoréalistes ?",
    ];
    const restitutions = questions.map((q) => cortex.repondre(q));
    expect(restitutions.every((r) => r !== null)).toBe(true);
    expect(restitutions[0]!.texte).toContain("[dataset:kaggle-gen3]");
    expect(restitutions[0]!.texte).toContain("85 446");
    expect(restitutions[2]!.texte).toMatch(/honnête|ébauche|GPU/);
  });
});
