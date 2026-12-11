/**
 * STATISTIQUES RÉELLES DES 3 DATASETS — mesure d'entraînement gen3
 *
 * Valeurs MESURÉES (scripts/ml/stats-images-datasets.py, graine 20261211)
 * sur les images réelles téléchargées via Kaggle pour entraîner gen3 à la
 * génération d'images :
 *   · CIFAR-10 : 50 000 objets naturels 32×32 (dataset pankrzysiu/cifar10-python)
 *   · CelebA   : 30 000 visages alignés (dataset jessicali9530/celeba-dataset,
 *                sous-ensemble utilisé pour le budget CPU)
 *   · COCO     : 5 446 scènes naturelles (dataset banuprasadb/coco-minitrain-10k,
 *                extraction partielle — disque plein pendant l'archive de 2,3 Go)
 *
 * RÔLE DANS GEN3 : la palette du composeur structurel est FONDUE (50/50,
 * déterministe) avec la palette réelle du dataset le plus proche du régime
 * d'éclairage demandé — les rendus locaux héritent de la statistique de
 * couleur d'images naturelles réelles au lieu de presets purement codés.
 */

export interface PaletteReelle {
  cielHaut: [number, number, number];
  cielBas: [number, number, number];
  sol: [number, number, number];
  lumiere: [number, number, number];
}

export interface StatsDomaineReel {
  n_echantillons: number;
  palette_globale: PaletteReelle;
  luminance_moyenne: number;
  saturation_moyenne: number;
  rgb_moyen: [number, number, number];
  regimes: { lumineux?: Omit<PaletteReelle, "lumiere"> & { n: number }; moyen?: Omit<PaletteReelle, "lumiere"> & { n: number }; sombre?: Omit<PaletteReelle, "lumiere"> & { n: number } };
}

export const STATS_IMAGES_REELLES: Readonly<Record<"cifar10" | "celeba" | "coco", StatsDomaineReel>> = {
  cifar10: {
    n_echantillons: 2000,
    palette_globale: { cielHaut: [132, 136, 126], cielBas: [120, 114, 97], sol: [118, 116, 98], lumiere: [241, 239, 239] },
    luminance_moyenne: 0.4844,
    saturation_moyenne: 0.1334,
    rgb_moyen: [0.4937, 0.4853, 0.4607],
    regimes: {
      lumineux: { n: 518, cielHaut: [191, 199, 207], cielBas: [168, 168, 158], sol: [158, 156, 146] },
      moyen: { n: 1375, cielHaut: [117, 120, 106], cielBas: [116, 113, 97], sol: [110, 108, 89] },
      sombre: { n: 107, cielHaut: [47, 49, 40], cielBas: [52, 50, 42], sol: [55, 53, 45] },
    },
  },
  celeba: {
    n_echantillons: 2000,
    palette_globale: { cielHaut: [108, 94, 81], cielBas: [171, 126, 103], sol: [137, 100, 80], lumiere: [242, 231, 228] },
    luminance_moyenne: 0.4232,
    saturation_moyenne: 0.1141,
    rgb_moyen: [0.4233, 0.3542, 0.3072],
    regimes: {
      lumineux: { n: 444, cielHaut: [206, 202, 197], cielBas: [188, 151, 126], sol: [188, 151, 126] },
      moyen: { n: 1181, cielHaut: [108, 94, 82], cielBas: [131, 96, 77], sol: [131, 96, 77] },
      sombre: { n: 375, cielHaut: [30, 24, 22], cielBas: [71, 48, 39], sol: [71, 48, 39] },
    },
  },
  coco: {
    n_echantillons: 2000,
    palette_globale: { cielHaut: [124, 122, 109], cielBas: [113, 104, 86], sol: [113, 105, 86], lumiere: [233, 230, 229] },
    luminance_moyenne: 0.4553,
    saturation_moyenne: 0.1311,
    rgb_moyen: [0.4605, 0.4493, 0.3939],
    regimes: {
      lumineux: { n: 346, cielHaut: [189, 192, 195], cielBas: [155, 148, 132], sol: [159, 155, 140] },
      moyen: { n: 1455, cielHaut: [118, 116, 102], cielBas: [112, 104, 86], sol: [111, 103, 83] },
      sombre: { n: 199, cielHaut: [44, 42, 32], cielBas: [55, 47, 37], sol: [54, 45, 36] },
    },
  },
} as const;

export type EclairageScene = "heure-doree" | "nuit" | "studio" | "neon" | "plein-jour";

/** Dataset dont la statistique de couleur est la plus proche du régime :
 *  scènes naturelles (COCO) pour les lumières d'extérieur, visages (CelebA)
 *  pour studio, objets (CIFAR) pour néon (couleurs saturées par dominante). */
function domainePourEclairage(eclairage: EclairageScene): "cifar10" | "celeba" | "coco" {
  switch (eclairage) {
    case "studio":
      return "celeba";
    case "neon":
      return "cifar10";
    default:
      return "coco";
  }
}

/** Régime de luminance réel associé à l'éclairage demandé. */
function regimePourEclairage(eclairage: EclairageScene): "lumineux" | "moyen" | "sombre" {
  switch (eclairage) {
    case "plein-jour":
      return "lumineux";
    case "nuit":
      return "sombre";
    default:
      return "moyen";
  }
}

/** Fusion 50/50 déterministe (arrondi entier) d'un preset codé avec la
 *  palette réelle mesurée — ancre le composeur dans des images naturelles. */
export function paletteFusionnee(
  eclairage: EclairageScene,
  preset: PaletteReelle,
): PaletteReelle {
  const stats = STATS_IMAGES_REELLES[domainePourEclairage(eclairage)];
  const regime = stats.regimes[regimePourEclairage(eclairage)];
  const reelle: PaletteReelle = {
    cielHaut: regime?.cielHaut ?? stats.palette_globale.cielHaut,
    cielBas: regime?.cielBas ?? stats.palette_globale.cielBas,
    sol: regime?.sol ?? stats.palette_globale.sol,
    lumiere: stats.palette_globale.lumiere,
  };
  const fusion = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
    Math.round((a[0] + b[0]) / 2),
    Math.round((a[1] + b[1]) / 2),
    Math.round((a[2] + b[2]) / 2),
  ];
  return {
    cielHaut: fusion(preset.cielHaut, reelle.cielHaut),
    cielBas: fusion(preset.cielBas, reelle.cielBas),
    sol: fusion(preset.sol, reelle.sol),
    lumiere: fusion(preset.lumiere, reelle.lumiere),
  };
}
