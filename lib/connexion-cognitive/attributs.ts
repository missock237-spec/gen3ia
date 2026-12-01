/**
 * CONNEXION COGNITIVE — CATALOGUE D'ATTRIBUTS ORTHOGONAUX (Phase 1).
 *
 * Chaque élément affiché à l'écran est décrit par 10 propriétés
 * INDÉPENDANTES et MESURABLES (orthogonalité : les valeurs d'un attribut
 * ne prédisent pas celles d'un autre — garanti par génération à flux
 * PRNG séparés par attribut).
 *
 * Format discret à niveaux : mesurable sans ambiguïté par le serveur
 * (résolution miroir) et discriminable par un humain (perception).
 */

/** Niveaux mesurables par attribut (orthogonaux, discrets). */
export const CATALOGUE_ATTRIBUTS = {
  /** Forme géométrique (angularité croissante). */
  forme: ["cercle", "ellipse", "carre", "triangle", "etoile"] as const,
  /** Couleur / luminance (teintes espacées, luminance croissante). */
  luminance: ["sombre", "moyen", "clair"] as const,
  /** Taille apparente (rayon en unités normalisées de l'écran). */
  taille: ["petit", "moyen", "grand"] as const,
  /** Vitesse de déplacement (mesurée en unités normalisées / seconde). */
  vitesse: ["lent", "moyen", "rapide"] as const,
  /** Courbure de trajectoire (droite → courbe légère → courbe forte). */
  courbure: ["droite", "legere", "forte"] as const,
  /** Sens de rotation propre de l'objet. */
  rotation: ["nulle", "horaire", "anti_horaire"] as const,
  /** Opacité (0-1, trois niveaux distincts). */
  opacite: ["transparent", "semi", "opaque"] as const,
  /** Texture de surface. */
  texture: ["lisse", "rayures", "points"] as const,
  /** Pulsation d'intensité (utilisée aussi par le signal LPN §Phase 3). */
  pulsation: ["aucune", "lente", "rapide"] as const,
  /** Plan de profondeur (ordre de dessin, affecte la lisibilité). */
  profondeur: ["arriere", "milieu", "avant"] as const,
} as const;

export type CleAttribut = keyof typeof CATALOGUE_ATTRIBUTS;
export type Niveaux<A extends CleAttribut> = (typeof CATALOGUE_ATTRIBUTS)[A][number];

/** Nombre d'attributs affichés par objet (mission : 8 à 10). */
export const NOMBRE_ATTRIBUTS: ReadonlyArray<CleAttribut> = [
  "forme",
  "luminance",
  "taille",
  "vitesse",
  "courbure",
  "rotation",
  "opacite",
  "texture",
  "pulsation",
  "profondeur",
];

/** Valeurs physiques correspondantes (rendu + mesure serveur identiques). */
export const PHYSIQUE_ATTRIBUTS = {
  taille: { petit: 0.045, moyen: 0.075, grand: 0.11 },
  vitesse: { lent: 0.05, moyen: 0.13, rapide: 0.24 },
  opacite: { transparent: 0.4, semi: 0.7, opaque: 1.0 },
  luminance: { sombre: 22, moyen: 128, clair: 225 },
} as const;

/** Angularité d'une forme (critère secondaire « la plus anguleuse »). */
export const ANGULARITE_FORME: Record<Niveaux<"forme">, number> = {
  cercle: 0,
  ellipse: 1,
  carre: 2,
  triangle: 3,
  etoile: 4,
};

/** Liste ordonnée des niveaux d'un attribut (pour opposé / voisin). */
export function niveauxOrdonnes<A extends CleAttribut>(attribut: A): readonly Niveaux<A>[] {
  return CATALOGUE_ATTRIBUTS[attribut] as unknown as readonly Niveaux<A>[];
}

/** Niveau opposé (sens inversé — rotation périodique / règle à état). */
export function niveauOppose<A extends CleAttribut>(attribut: A, niveau: Niveaux<A>): Niveaux<A> {
  const niveaux = niveauxOrdonnes(attribut);
  const i = niveaux.indexOf(niveau);
  return niveaux[Math.max(0, niveaux.length - 1 - i)];
}

/** Décalage d'un cran vers un sens (+1 = plus haut dans l'ordre). */
export function niveauDecale<A extends CleAttribut>(attribut: A, niveau: Niveaux<A>, delta: number): Niveaux<A> {
  const niveaux = niveauxOrdonnes(attribut);
  const i = niveaux.indexOf(niveau);
  return niveaux[Math.min(niveaux.length - 1, Math.max(0, i + delta))];
}
