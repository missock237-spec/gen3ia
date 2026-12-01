/**
 * CONNEXION COGNITIVE — PRNG DÉTERMINISTE (Phase 2, mission).
 *
 * Mulberry32 : rapide, reproductible, sans dépendance — isomorphe
 * (identique navigateur/serveur). Une même graine produit EXACTEMENT
 * les mêmes scènes (trajectoires, vitesses, positions relatives) sur
 * mobile comme sur ordinateur : le serveur rejoue le même calcul que
 * le rendu client (résolution miroir, sans rendu graphique).
 *
 * La graine est fournie par le serveur (16 octets CSPRNG) à CHAQUE
 * tentative — aucune scène n'est jamais réutilisable.
 */

/** État du générateur (uint32). */
export type EtatMulberry32 = number;

/**
 * Initialise Mulberry32 depuis une graine uint32.
 * Implémentation de référence (B. Mulberry, domaine public) —
 * déterminisme bit-à-bit sur toutes les plateformes IEEE-754.
 */
export function mulberry32(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Convertit une graine hexadécimale (serveur) en uint32 déterministe. */
export function graineDepuisHex(hex: string): number {
  // FNV-1a sur la chaîne complète pour utiliser toute l'entropie.
  let h = 0x811c9dc5;
  for (let i = 0; i < hex.length; i++) {
    h ^= hex.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Générateur typé : flottants, entiers, tirages discrets. */
export interface Generateur {
  readonly graine: number;
  flottant(): number;
  /** Flottant dans [min, max). */
  plage(min: number, max: number): number;
  /** Entier dans [min, max] inclus. */
  entier(min: number, max: number): number;
  /** Choix discret d'un élément d'un tableau non vide. */
  choix<T>(elements: readonly T[]): T;
  /** Booléen avec probabilité p. */
  probabilite(p: number): boolean;
  /** Nombres dérivés : un sous-espace indépendant par usage. */
  derive(salon: string): Generateur;
}

/** Construit un générateur typé depuis une graine uint32. */
export function creerGenerateur(graine: number): Generateur {
  const base = mulberry32(graine);
  const entier = (min: number, max: number): number =>
    Math.min(max, Math.floor(min + base() * (max - min + 1)));
  const gen: Generateur = {
    graine,
    flottant: () => base(),
    plage: (min, max) => min + base() * (max - min),
    entier,
    choix: (elements) => elements[Math.floor(base() * elements.length) % elements.length],
    probabilite: (p) => base() < p,
    derive: (salon) => {
      // FNV-1a du salon mélangé à la graine → sous-flux indépendant.
      let h = 0x811c9dc5;
      const cle = `${salon}|${graine}`;
      for (let i = 0; i < cle.length; i++) {
        h ^= cle.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
      return creerGenerateur(h >>> 0);
    },
  };
  return gen;
}

/** Générateur depuis une graine hexadécimale serveur. */
export function generateurDepuisHex(hex: string): Generateur {
  return creerGenerateur(graineDepuisHex(hex));
}
