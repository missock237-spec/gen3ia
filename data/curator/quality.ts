/**
 * FILTRE QUALITÉ (data/curator/quality.ts) — heuristiques locales :
 * longueur utile, absence de balises HTML/marqueurs techniques, ratio de
 * mots rares (vocabulaire enrichi), langue (heuristique de bigrammes
 * fréquentes par langue cible). Rend un verdict + raisons tracées.
 */

export interface VerdictQualite {
  readonly id: string;
  readonly accepte: boolean;
  readonly raisons: readonly string[];
  readonly score: number;
}

const BALISES = /<\/?(html|body|script|style|div|span|table|br|p)\b|<!--|\{|\}\s*=|function\s+\w+\(|import\s+[\w"']/i;
const MOTS_COURTSM = new Set(["the", "and", "of", "to", "in", "a", "is", "that", "it", "for", "le", "la", "de", "et", "les", "des", "un", "une", "du", "en", "que", "qui", "dans", "pour", "sur"]);

/** Évalue un document. Options : longueur minimale (mots), ratio de mots
 *  rares minimal (hors mots-outils), langue cible. */
export function evaluerQualite(id: string, texte: string, opts: { minMots?: number; ratioRareMin?: number; langue?: "fr" | "en" } = {}): VerdictQualite {
  const minMots = opts.minMots ?? 40;
  const ratioRareMin = opts.ratioRareMin ?? 0.25;
  const raisons: string[] = [];
  const mots = texte.split(/\s+/).filter(Boolean);
  if (mots.length < minMots) raisons.push(`trop-court (${mots.length} < ${minMots})`);
  if (BALISES.test(texte)) raisons.push("marqueurs-techniques (HTML/code)");
  const uniques = new Set(mots.map((m) => m.toLowerCase().replace(/[^\p{L}'-]/gu, "")).filter((m) => m.length > 3));
  const rares = [...uniques].filter((m) => !MOTS_COURTSM.has(m)).length;
  const ratioRare = uniques.size === 0 ? 0 : rares / uniques.size;
  if (uniques.size > 20 && ratioRare < ratioRareMin) raisons.push(`vocabulaire-pauvre (ratio rares ${ratioRare.toFixed(2)})`);
  // Langue : proportion de mots-outils de la langue cible (heuristique).
  if (opts.langue) {
    const outilsLangue = opts.langue === "fr" ? ["le", "la", "les", "des", "une", "que", "dans", "pour"] : ["the", "and", "of", "to", "in", "that", "for", "with"];
    const proportion = mots.filter((m) => outilsLangue.includes(m.toLowerCase())).length / Math.max(1, mots.length);
    if (proportion < 0.05) raisons.push(`langue-douteuse (outils ${opts.langue}: ${(proportion * 100).toFixed(1)} %)`);
  }
  const score = raisons.length === 0 ? 1 : Math.max(0, 1 - raisons.length * 0.34);
  return { id, accepte: raisons.length === 0, raisons, score };
}
