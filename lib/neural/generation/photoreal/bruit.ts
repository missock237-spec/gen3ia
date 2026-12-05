/**
 * BRUIT DÉTERMINISTE — module PUR (aucune dépendance, aucun réseau).
 *
 * Fondations du rendu photoréaliste : tout le « naturel » de l'image
 * (nuages, montagnes, eau, textures, grain) repose sur des champs de
 * bruit REPRODUCTIBLES bit-à-bit à graine égale.
 *
 * Techniques :
 *   - hachage entier rapide (mulberry / xorshift, Math.imul 32 bits) ;
 *   - bruit de VALEUR 2D/3D sur grille entière, interpolation quintique
 *     (dérivées continues → pas d'artefacts en damier) ;
 *   - fbm (fractal Brownian motion) à N octaves, persistance et
 *     lacunarité paramétrables (défaut 5 octaves) ;
 *   - bruit RIDGED (crêtes : 1 - |2v-1|, élevé au carré, pondération
 *     rétroactive) pour les chaînes de montagnes ;
 *   - domaine WARPING léger : les coordonnées sont déformées par deux
 *     champs fbm basse fréquence avant échantillonnage — casse la
 *     régularité en « blobs » des nuages et donne des volutes organiques ;
 *   - bruit BLANC par hachage direct (étoiles, pluie, flocons, grain).
 *
 * La table de permutation (256 entrées doublées) est précalculée par
 * instance et mélangée avec mulberry32 — deux instances de même graine
 * produisent EXACTEMENT les mêmes valeurs.
 */

/* ------------------------------------------------------------------ */
/* Générateurs pseudo-aléatoires                                       */
/* ------------------------------------------------------------------ */

/** Type d'un générateur pseudo-aléatoire renvoyant [0, 1). */
export type Generateur = () => number;

/**
 * mulberry32 : PRNG 32 bits déterministe, très rapide, qualité largement
 * suffisante pour la composition de scène (positions, tailles, teintes).
 */
export function mulberry32(graine: number): Generateur {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Combine plusieurs entiers en une graine 32 bits (l'ordre est
 * significatif). Sert à dériver des sous-graines indépendantes
 * (« nuages », « étoiles », « grain »…) d'une seule graine de scène.
 */
export function creerGraine(...parties: number[]): number {
  let h = 2166136261 >>> 0; // offset FNV
  for (const p of parties) {
    h = (h ^ Math.imul((p | 0) ^ 0x9e3779b9, 0x85ebca6b)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ */
/* Bruit blanc (hachage direct)                                        */
/* ------------------------------------------------------------------ */

/**
 * Bruit blanc 2D : hachage entier direct des coordonnées, aucune
 * interpolation. Sert pour les étoiles (une par cellule), la pluie, les
 * flocons et le grain de film — partout où l'on veut du pur aléatoire
 * déterministe indexé spatialement.
 */
export function bruitBlanc2D(x: number, y: number, graine: number): number {
  let h = (graine ^ Math.imul(x | 0, 0x27d4eb2f) ^ Math.imul(y | 0, 0x165667b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Bruit blanc 3D (même principe, une dimension de plus dans le hachage). */
export function bruitBlanc3D(x: number, y: number, z: number, graine: number): number {
  let h =
    (graine ^ Math.imul(x | 0, 0x27d4eb2f) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/* ------------------------------------------------------------------ */
/* Bruit de valeur avec table de permutation                           */
/* ------------------------------------------------------------------ */

/** Fonction de lissage quintique (C2) : 6t⁵ - 15t⁴ + 10t³. */
function fondu(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Champ de bruit de valeur reproductible. Une instance = une table de
 * permutation dérivée de la graine ; toutes les méthodes lisent cette
 * table (aucune allocation par appel).
 */
export class Bruit {
  private readonly perm: Uint8Array; // 512 entrées : perm[i] = perm[i & 255]

  constructor(graine: number) {
    const rng = mulberry32(creerGraine(graine, 0x62727569));
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) base[i] = i;
    // Mélange de Fisher-Yates (chaque permutation est équivalente).
    for (let i = 255; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const t = base[i];
      base[i] = base[j];
      base[j] = t;
    }
    const perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) perm[i] = base[i & 255];
    this.perm = perm;
  }

  /** Valeur de bruit lissée 2D dans [0, 1] (moyenne 0.5). */
  valeur2D(x: number, y: number): number {
    const perm = this.perm;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const x0 = xi & 255;
    const y0 = yi & 255;
    const x1 = (x0 + 1) & 255;
    const y1 = (y0 + 1) & 255;
    const a = perm[perm[x0] + y0];
    const b = perm[perm[x1] + y0];
    const c = perm[perm[x0] + y1];
    const d = perm[perm[x1] + y1];
    const u = fondu(xf);
    const v = fondu(yf);
    const haut = a + (b - a) * u;
    const bas = c + (d - c) * u;
    return (haut + (bas - haut) * v) / 255;
  }

  /** Valeur de bruit lissée 3D dans [0, 1] (réservé aux volumes, nuages). */
  valeur3D(x: number, y: number, z: number): number {
    const perm = this.perm;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const xf = x - xi;
    const yf = y - yi;
    const zf = z - zi;
    const x0 = xi & 255;
    const y0 = yi & 255;
    const z0 = zi & 255;
    const x1 = (x0 + 1) & 255;
    const y1 = (y0 + 1) & 255;
    const z1 = (z0 + 1) & 255;
    const u = fondu(xf);
    const v = fondu(yf);
    const w = fondu(zf);
    const p00 = perm[perm[x0] + y0];
    const p10 = perm[perm[x1] + y0];
    const p01 = perm[perm[x0] + y1];
    const p11 = perm[perm[x1] + y1];
    const c000 = perm[p00 + z0];
    const c100 = perm[p10 + z0];
    const c010 = perm[p01 + z0];
    const c110 = perm[p11 + z0];
    const c001 = perm[p00 + z1];
    const c101 = perm[p10 + z1];
    const c011 = perm[p01 + z1];
    const c111 = perm[p11 + z1];
    const x00 = c000 + (c100 - c000) * u;
    const x10 = c010 + (c110 - c010) * u;
    const x01 = c001 + (c101 - c001) * u;
    const x11 = c011 + (c111 - c011) * u;
    const y0v = x00 + (x10 - x00) * v;
    const y1v = x01 + (x11 - x01) * v;
    return (y0v + (y1v - y0v) * w) / 255;
  }

  /**
   * fbm 2D (fractal Brownian motion) : somme d'octaves d'amplitude
   * décroissante, normalisée dans [0, 1]. Défaut : 5 octaves.
   */
  fbm2D(x: number, y: number, octaves = 5, persistance = 0.5, lacunarite = 2.0): number {
    let amplitude = 1;
    let frequence = 1;
    let somme = 0;
    let norme = 0;
    for (let o = 0; o < octaves; o++) {
      somme += amplitude * this.valeur2D(x * frequence, y * frequence);
      norme += amplitude;
      amplitude *= persistance;
      frequence *= lacunarite;
    }
    return somme / norme;
  }

  /** fbm 3D (défaut 5 octaves). */
  fbm3D(x: number, y: number, z: number, octaves = 5, persistance = 0.5, lacunarite = 2.0): number {
    let amplitude = 1;
    let frequence = 1;
    let somme = 0;
    let norme = 0;
    for (let o = 0; o < octaves; o++) {
      somme += amplitude * this.valeur3D(x * frequence, y * frequence, z * frequence);
      norme += amplitude;
      amplitude *= persistance;
      frequence *= lacunarite;
    }
    return somme / norme;
  }

  /**
   * Bruit RIDGED 2D dans [0, 1] : crêtes acérées (1 - |2v-1|)² avec
   * pondération rétroactive de Musgrave — les vallées « creusent » les
   * octaves suivantes, ce qui donne des arêtes de montagnes crédibles.
   * (Attention : la pondération sature en plateaux — pour des lignes de
   * crête de silhouette, préférer ridgedUniforme2D.)
   */
  ridged2D(x: number, y: number, octaves = 5, lacunarite = 2.07): number {
    let amplitude = 1;
    let frequence = 1;
    let somme = 0;
    let norme = 0;
    let poids = 1;
    for (let o = 0; o < octaves; o++) {
      let v = 1 - Math.abs(2 * this.valeur2D(x * frequence, y * frequence) - 1);
      v *= v;
      v *= poids;
      poids = Math.min(1, v * 2);
      somme += v * amplitude;
      norme += amplitude;
      amplitude *= 0.5;
      frequence *= lacunarite;
    }
    return somme / norme;
  }

  /**
   * Bruit ridged 2D SANS pondération rétroactive : crêtes acérées mais
   * jamais de plateaux saturés — idéal pour les SILHOUETTES de montagnes
   * (lignes de crête), là où ridged2D produit des trapèzes à sommets plats.
   */
  ridgedUniforme2D(x: number, y: number, octaves = 5, lacunarite = 2.07): number {
    let amplitude = 1;
    let frequence = 1;
    let somme = 0;
    let norme = 0;
    for (let o = 0; o < octaves; o++) {
      let v = 1 - Math.abs(2 * this.valeur2D(x * frequence, y * frequence) - 1);
      v *= v;
      somme += v * amplitude;
      norme += amplitude;
      amplitude *= 0.55;
      frequence *= lacunarite;
    }
    return somme / norme;
  }

  /**
   * fbm 2D avec DOMAIN WARPING léger : les coordonnées sont déformées
   * par deux champs fbm basse fréquence (3 octaves) avant le fbm final.
   * `intensite` ≈ 0.3–0.6 donne des volutes organiques sans détruire la
   * structure. Utilisé pour les nuages (advection) et les textures d'eau.
   */
  fbmWarpe2D(x: number, y: number, intensite: number, octaves = 4): number {
    const wx = this.fbm2D(x + 5.2, y + 1.3, 3) - 0.5;
    const wy = this.fbm2D(x - 3.7, y + 8.1, 3) - 0.5;
    return this.fbm2D(x + intensite * 2 * wx, y + intensite * 2 * wy, octaves);
  }
}
