/**
 * MÉMOIRE VISUELLE PHOTORÉALISTE — palettes issues de PHOTOS RÉELLES (it.154, GÉNÉRÉ).
 * k-means (k=6, pondéré) : ours = hoturam/bear-dataset ; autres animaux =
 * alessiocorrado99/animals10 ; surfaces = DTD Oxford. Consigné dans
 * data/memoire-visuelle/. Le moteur échantillonne DANS ces palettes :
 * couleurs du monde réel, variation par graine. Aucune valeur inventée.
 */

export interface CouleurPalette { rgb: [number, number, number]; poids: number }

export interface PaletteVisuelle {
  source: string;
  imagesAnalysees: number;
  couleurs: CouleurPalette[];
}

export const PALETTES_VISUELLES_IT154: Record<string, PaletteVisuelle> = {
  "ours": { source: "kaggle/hoturam/bear-dataset (photos r\u00e9elles d'ours)", imagesAnalysees: 20, couleurs: [{ rgb: [142, 149, 114], poids: 0.217 }, { rgb: [107, 113, 86], poids: 0.204 }, { rgb: [21, 23, 25], poids: 0.192 }, { rgb: [67, 69, 60], poids: 0.178 }, { rgb: [196, 174, 132], poids: 0.143 }, { rgb: [215, 211, 200], poids: 0.067 }] },
  "chien": { source: "kaggle/alessiocorrado99/animals10 (photos r\u00e9elles)", imagesAnalysees: 20, couleurs: [{ rgb: [170, 148, 136], poids: 0.191 }, { rgb: [127, 124, 89], poids: 0.186 }, { rgb: [89, 74, 66], poids: 0.176 }, { rgb: [36, 37, 27], poids: 0.171 }, { rgb: [248, 247, 246], poids: 0.154 }, { rgb: [202, 199, 193], poids: 0.123 }] },
  "chat": { source: "kaggle/alessiocorrado99/animals10 (photos r\u00e9elles)", imagesAnalysees: 20, couleurs: [{ rgb: [135, 105, 76], poids: 0.183 }, { rgb: [211, 194, 154], poids: 0.177 }, { rgb: [86, 67, 53], poids: 0.171 }, { rgb: [239, 238, 235], poids: 0.171 }, { rgb: [168, 146, 120], poids: 0.163 }, { rgb: [32, 24, 19], poids: 0.134 }] },
  "vache": { source: "kaggle/alessiocorrado99/animals10 (photos r\u00e9elles)", imagesAnalysees: 20, couleurs: [{ rgb: [154, 154, 100], poids: 0.279 }, { rgb: [104, 101, 62], poids: 0.258 }, { rgb: [47, 45, 34], poids: 0.168 }, { rgb: [196, 190, 162], poids: 0.149 }, { rgb: [110, 121, 125], poids: 0.082 }, { rgb: [234, 244, 245], poids: 0.064 }] },
  "mouton": { source: "kaggle/alessiocorrado99/animals10 (photos r\u00e9elles)", imagesAnalysees: 20, couleurs: [{ rgb: [94, 93, 58], poids: 0.256 }, { rgb: [131, 124, 98], poids: 0.198 }, { rgb: [50, 51, 28], poids: 0.164 }, { rgb: [198, 200, 208], poids: 0.148 }, { rgb: [169, 160, 147], poids: 0.142 }, { rgb: [95, 162, 50], poids: 0.093 }] },
  "cheval": { source: "kaggle/alessiocorrado99/animals10 (photos r\u00e9elles)", imagesAnalysees: 20, couleurs: [{ rgb: [148, 148, 98], poids: 0.231 }, { rgb: [72, 69, 46], poids: 0.202 }, { rgb: [105, 104, 75], poids: 0.196 }, { rgb: [182, 172, 145], poids: 0.175 }, { rgb: [34, 30, 21], poids: 0.114 }, { rgb: [203, 213, 219], poids: 0.082 }] },
  "cracked": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [146, 124, 105], poids: 0.373 }, { rgb: [104, 83, 58], poids: 0.247 }, { rgb: [173, 168, 154], poids: 0.189 }, { rgb: [233, 197, 124], poids: 0.073 }, { rgb: [185, 137, 42], poids: 0.061 }, { rgb: [233, 233, 232], poids: 0.056 }] },
  "fibrous": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [115, 113, 108], poids: 0.205 }, { rgb: [144, 160, 164], poids: 0.204 }, { rgb: [201, 200, 185], poids: 0.181 }, { rgb: [164, 83, 33], poids: 0.16 }, { rgb: [80, 64, 51], poids: 0.149 }, { rgb: [199, 158, 102], poids: 0.101 }] },
  "knitted": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [117, 122, 100], poids: 0.249 }, { rgb: [185, 147, 159], poids: 0.219 }, { rgb: [179, 61, 81], poids: 0.18 }, { rgb: [82, 42, 51], poids: 0.132 }, { rgb: [62, 136, 159], poids: 0.118 }, { rgb: [207, 108, 34], poids: 0.102 }] },
  "marbled": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [135, 129, 125], poids: 0.373 }, { rgb: [136, 93, 64], poids: 0.17 }, { rgb: [218, 227, 209], poids: 0.162 }, { rgb: [203, 181, 156], poids: 0.124 }, { rgb: [79, 59, 48], poids: 0.089 }, { rgb: [221, 100, 60], poids: 0.082 }] },
  "meshed": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [120, 111, 98], poids: 0.274 }, { rgb: [85, 80, 71], poids: 0.227 }, { rgb: [154, 131, 114], poids: 0.211 }, { rgb: [44, 45, 35], poids: 0.112 }, { rgb: [220, 207, 224], poids: 0.105 }, { rgb: [164, 167, 165], poids: 0.071 }] },
  "porous": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [132, 128, 123], poids: 0.276 }, { rgb: [108, 97, 83], poids: 0.245 }, { rgb: [158, 156, 152], poids: 0.198 }, { rgb: [194, 152, 91], poids: 0.118 }, { rgb: [69, 61, 54], poids: 0.088 }, { rgb: [211, 203, 172], poids: 0.073 }] },
  "stained": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [121, 112, 103], poids: 0.23 }, { rgb: [223, 187, 133], poids: 0.183 }, { rgb: [234, 224, 218], poids: 0.18 }, { rgb: [99, 75, 64], poids: 0.179 }, { rgb: [159, 153, 151], poids: 0.167 }, { rgb: [38, 30, 25], poids: 0.061 }] },
  "veined": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [64, 49, 23], poids: 0.317 }, { rgb: [145, 148, 142], poids: 0.197 }, { rgb: [118, 173, 24], poids: 0.186 }, { rgb: [101, 103, 86], poids: 0.165 }, { rgb: [202, 108, 162], poids: 0.084 }, { rgb: [190, 191, 188], poids: 0.051 }] },
  "woven": { source: "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", imagesAnalysees: 20, couleurs: [{ rgb: [136, 81, 58], poids: 0.27 }, { rgb: [215, 192, 171], poids: 0.255 }, { rgb: [148, 151, 81], poids: 0.178 }, { rgb: [41, 41, 37], poids: 0.126 }, { rgb: [163, 66, 139], poids: 0.086 }, { rgb: [208, 183, 232], poids: 0.084 }] },
} as const;
