import "server-only";

/**
 * PALETTES APPRISES — calibrage RÉEL du rendu scénique par les photographies
 * (demande propriétaire 2026-12-04 : « entraîne gen3… pour qu'il puisse…
 * mieux s'adapter et comprendre des choses pour les reproduire »).
 *
 * L'entraînement (entrainement-image.ts sur le dataset Kaggle Intel) apprend
 * les TONS MOYENS RÉELS des photographies par classe de scène (sea, mountain,
 * forest, buildings, street, glacier) et les persiste dans
 * modeles/scenes-palettes.json. Ce module expose ces palettes au moteur de
 * rendu avec le MAPPING honnête cadres gen3 → classes Kaggle :
 *
 *   ocean → sea | montagne → mountain | forêt → forest
 *   ville → street | glacier → mountain | rivière/lac → sea (tons d'eau)
 *
 * FAIL-SOFT : sans modèle entraîné (fichier absent ou illisible) → null et
 * le moteur garde ses palettes artisanales — un calibrage manquant ne coûte
 * jamais un rendu. Cache en mémoire (les modèles sont statiques par build).
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export interface PaletteApprise {
  /** Classe Kaggle réellement apprise (ex. "sea"). */
  classe: string;
  /** [clair, sombre, chaud, froid] — tons moyens RÉELS des photos. */
  tons: readonly [string, string, string, string];
  /** Exactitude du classifieur associé (traçabilité honnête). */
  exactitude: number;
}

/** Mapping cadres gen3 → classes Kaggle (null = pas de dataset correspondant). */
const CADRE_VERS_CLASSE: Record<string, string | null> = {
  ocean: "sea",
  montagne: "mountain",
  foret: "forest",
  ville: "street",
  glacier: "mountain",
  riviere: "sea",
  lac: "sea",
  desert: null,
  campagne: null,
  espace: null,
};

let cache: { donnees: Record<string, readonly string[]>; exactitude: number } | null = null;

function charger(dossierModeles: string): { donnees: Record<string, readonly string[]>; exactitude: number } | null {
  const chemin = join(dossierModeles, "scenes-palettes.json");
  if (!existsSync(chemin)) return null;
  try {
    const brut = JSON.parse(readFileSync(chemin, "utf8")) as {
      palettes: Record<string, readonly string[]>;
      exactitude: number;
    };
    return { donnees: brut.palettes, exactitude: brut.exactitude ?? 0 };
  } catch {
    return null;
  }
}

/** Palette apprise pour un cadre gen3 (ou null — fail-soft). */
export function paletteApprisePourCadre(
  cadre: string | null,
  dossierModeles = join(process.cwd(), "lib/neural/entrainement-datasets/modeles"),
): PaletteApprise | null {
  if (!cadre) return null;
  if (!cache) {
    const charge = charger(dossierModeles);
    if (!charge) return null;
    cache = charge;
  }
  const classe = CADRE_VERS_CLASSE[cadre.toLowerCase()];
  if (!classe) return null;
  const tons = cache.donnees[classe];
  if (!tons || tons.length < 4) return null;
  return { classe, tons: [tons[0]!, tons[1]!, tons[2]!, tons[3]!], exactitude: cache.exactitude };
}

/** Réinitialise le cache (tests). */
export function reinitialiserCachePalettes(): void {
  cache = null;
}
