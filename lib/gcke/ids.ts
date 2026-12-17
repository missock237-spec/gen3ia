import { createHash } from "node:crypto";

/**
 * IDENTIFIANTS STABLES GCKE.
 *
 * Tout identifiant d'affirmation/concept/relation est dérivé du CONTENU
 * (SHA-256 tronqué) : ré-ingérer le même fait produit le même id →
 * idempotence naturelle du pipeline et déduplication par identité, sans
 * réserve centrale ni horloge. Les ids de documents/tâches/portes sont
 * préfixés par leur nature pour la lisibilité des collections r2fs.
 */

function sha256(texte: string): string {
  return createHash("sha256").update(texte, "utf8").digest("hex");
}

/** Identifiant d'affirmation : dérivé de sujet+prédicat+objet normalisés. */
export function idAffirmation(sujet: string, predicat: string, objet: string): string {
  const cle = `${normaliserTerme(sujet)}|${predicat.trim().toLowerCase()}|${normaliserTerme(objet)}`;
  return `af_${sha256(cle).slice(0, 24)}`;
}

/** Identifiant de concept : dérivé de la forme canonique. */
export function idConcept(canonique: string): string {
  return `co_${sha256(normaliserTerme(canonique)).slice(0, 20)}`;
}

/** Identifiant de relation : dérivé du triplet graphe. */
export function idRelation(sujetId: string, type: string, objetId: string): string {
  return `re_${sha256(`${sujetId}|${type}|${objetId}`).slice(0, 20)}`;
}

/** Identifiant de document : dérivé de l'URL canonique (1 URL = 1 doc). */
export function idDocument(urlCanonique: string): string {
  return `do_${sha256(urlCanonique).slice(0, 24)}`;
}

/** Empreinte de contenu (déduplication stricte, indépendante de l'URL). */
export function empreinteContenu(texte: string): string {
  return sha256(texte.replace(/\s+/g, " ").trim());
}

/** Identifiant aléatoire horodaté (tâches, événements, preuves). */
export function idAleatoire(prefixe: string): string {
  return `${prefixe}_${Date.now().toString(36)}${sha256(`${Math.random()}${Date.now()}`).slice(0, 10)}`;
}

/**
 * Normalisation d'un terme : casse, espaces, articles français courants
 * en tête, ponctuation terminale. Conserve les accents (recherche fr).
 */
export function normaliserTerme(terme: string): string {
  return terme
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^(le|la|les|l'|un|une|des|du|de)\s+/u, "")
    .replace(/[.!?;:,]+$/u, "");
}

/** Prédicat canonique (minuscules, tirets bas). */
export function normaliserPredicat(predicat: string): string {
  return predicat
    .trim()
    .toLowerCase()
    .replace(/[éèê]/g, "e")
    .replace(/[àâ]/g, "a")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}
