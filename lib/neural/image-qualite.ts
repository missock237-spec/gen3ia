import "server-only";

/**
 * IMAGE QUALITÉ COMMERCIALE — post-traitement AUTOMATIQUE des images du
 * professeur (l'équivalent image de voix-realiste.ts).
 *
 * Demande propriétaire (2026-12-03) : « le projet manque de génération
 * réaliste prête à être commercialisée — corrige ça correctement ». Une
 * image « prête à vendre » n'est pas seulement photoréaliste : elle a une
 * RÉSOLUTION EXACTE au ratio demandé, une netteté de rendu et un niveau
 * de compression maîtrisé. Ce module applique donc systématiquement, sur
 * toute image du professeur (passerelle / HF / espaces) :
 *   1. recadrage couvrant à la taille EXACTE du ratio demandé (jamais
 *      d'image hors-format livrée à un client) ;
 *   2. accentuation douce (unsharp maîtrisé — rendu net sans halo) ;
 *   3. saturation légère (+3 % — rendu « lifelike » sans sur-saturation) ;
 *   4. ré-encodage JPEG qualité 92 progressif (compatibilité universelle,
 *      poids maîtrisé).
 *
 * JAMAIS BLOQUANT : tout incident (sharp indisponible, flux corrompu,
 * taille hors bornes) rend l'image BRUTE d'origine — un polissage raté ne
 * doit jamais coûter une image. Le champ `poli` porte l'honnêteté du
 * résultat (même convention que voix-realiste.ts).
 */

import sharp from "sharp";

/** Taille minimale d'une image réelle à polir : les moteurs du professeur
 *  livrent des images de plusieurs dizaines de Ko ; en dessous de ce seuil
 *  il s'agit d'un flux de test / d'un artefact — le polir serait du travail
 *  perdu (et il resterait sous le seuil de livraison de toute façon). */
const SEUIL_OCTETS = 4096;

/** Qualité JPEG de livraison (compromis commercial : fidélité / poids). */
const QUALITE_JPEG = 92;

export interface ImagePolie {
  buffer: Buffer;
  mime: string;
  /** TRUE quand le polissage sharp a réellement produit l'image finale. */
  poli: boolean;
  /** Détail honnête en cas de repli à l'image brute (journal/télémetrie). */
  detail?: string;
}

/** Taille cible (px) par ratio gen3 — mêmes dimensions que le professeur. */
const TAILLES_CIBLE: Record<string, { largeur: number; hauteur: number }> = {
  "1:1": { largeur: 1024, hauteur: 1024 },
  "3:4": { largeur: 864, hauteur: 1152 },
  "4:3": { largeur: 1152, hauteur: 864 },
  "16:9": { largeur: 1344, hauteur: 768 },
  "9:16": { largeur: 768, hauteur: 1344 },
  "2:3": { largeur: 832, hauteur: 1248 },
  "3:2": { largeur: 1248, hauteur: 832 },
  "21:9": { largeur: 1344, hauteur: 576 },
};

/** Taille cible du ratio demandé (repli : carré 1024). Exporté pour les gardes. */
export function tailleCibleDepuisRatio(ratio?: string): { largeur: number; hauteur: number } {
  return TAILLES_CIBLE[ratio ?? "1:1"] ?? TAILLES_CIBLE["1:1"]!;
}

/**
 * Polit une image de professeur (JPEG / PNG / WebP) → JPEG qualité 92 à la
 * taille EXACTE du ratio demandé, accentuée et légèrement saturée.
 * Ré entrant et sans I/O réseau — tout passe par sharp en mémoire.
 */
export async function polirImageRealiste(
  brut: { buffer: Buffer; mime: string },
  tailleCible?: { largeur: number; hauteur: number },
): Promise<ImagePolie> {
  if (!brut?.buffer || brut.buffer.length < SEUIL_OCTETS) {
    return {
      buffer: brut?.buffer ?? Buffer.alloc(0),
      mime: brut?.mime ?? "image/jpeg",
      poli: false,
      detail: "flux trop court pour polissage",
    };
  }
  try {
    const cible = tailleCible ?? (await cibleDepuisImage(brut.buffer));
    const image = sharp(brut.buffer, { failOn: "none" })
      // Le ratio commercial est CONTRACTUEL : couverture exacte (jamais de
      // déformation, jamais de bord vide — recadrage centré si nécessaire).
      .resize(cible.largeur, cible.hauteur, { fit: "cover", position: "centre" })
      // Fond blanc derrière une éventuelle transparence (JPEG n'a pas d'alpha).
      .flatten({ background: "#ffffff" })
      // Accentuation douce : netteté perceptible sans halo d'accentuation.
      .sharpen({ sigma: 0.7, m1: 0.6, m2: 1.6 })
      // Saturation légère : le rendu photo « vivant », sans sur-saturation.
      .modulate({ saturation: 1.03 });
    const poli = await image
      .jpeg({ quality: QUALITE_JPEG, progressive: true, chromaSubsampling: "4:4:4" })
      .toBuffer();
    if (poli.length < 1024) throw new Error("polissage : sortie anormalement courte");
    return { buffer: poli, mime: "image/jpeg", poli: true };
  } catch (erreur) {
    return {
      buffer: brut.buffer,
      mime: brut.mime,
      poli: false,
      detail: `repli image brute : ${erreur instanceof Error ? erreur.message : String(erreur)}`,
    };
  }
}

/** Sans taille cible explicite : garder les dimensions d'origine (bornées). */
async function cibleDepuisImage(buffer: Buffer): Promise<{ largeur: number; hauteur: number }> {
  const meta = await sharp(buffer, { failOn: "none" }).metadata();
  const largeur = Math.min(2048, Math.max(256, meta.width ?? 1024));
  const hauteur = Math.min(2048, Math.max(256, meta.height ?? 1024));
  return { largeur, hauteur };
}
