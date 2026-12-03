/**
 * LINEARISEUR GRAMMATICAL — Gen3 sans prédiction (couche 4 : la « surface »).
 *
 * La phrase gagnante est DÉJÀ composée de mots connus ; la surface ne fait
 * AUCUNE prédiction — elle applique des contraintes d'accord et d'ordre
 * DÉTERMINISTES :
 *  · accord article↔nom : le/la/l'/les, un/une/des selon le genre/nombre
 *    HEURISTIQUES du nom (suffixes français : -tion/-té/-e → féminin,
 *    -s final → pluriel) — règles figées, pas un modèle neuronal ;
 *  · majuscule initiale, espaces propres, ponctuation finale ;
 *  · pas de double article (un le X → le X).
 *
 * Chaque correction est journalisée (traçabilité) — rien n'est silencieux.
 */

import { racineLegere } from "../generation/language";
import type { VocabulaireFerme } from "./extraction-construction";

/** Noms masculins fréquents terminés par -e (liste figée, déclarée) —
 *  « le sucre », « le glucose », « le texte » : la règle du -e final seule
 *  les rangerait à tort au féminin. */
const MASCULINS_EN_E = new Set(["sucre", "glucose", "fructose", "texte", "titre", "style", "livre", "chapitre", "probleme", "problème", "theatre", "théâtre", "centre", "metre", "mètre", "systeme", "système", "gene", "gène", "paragraphe", "theme", "thème", "programme", "phoneme", "phonème", "symptome", "symptôme", "contexte", "prelude", "prélude", "monologue", "dialogue", "prologue", "epilogue", "épilogue", "catalogue", "diplome", "diplôme", "anagramme", "diagramme", "spectacle", "article", "cercle", "litre", "temple", "bouteille", "motcle", "squelette", "genre", "peuple", "univers", "mystere", "mystère", "outil", "arbre"]);

/** (TEST 1 AUDIT — T1.6a) Les féminins en -ose FRÉQUENTS : la règle
 *  « -ose → masculin » donnait « le chose / le dose » ; les masculins
 *  réels (glucose, fructose…) sont dans MASCULINS_EN_E. */
const FEMININS_OSE = new Set(["chose", "dose", "pose", "rose", "cause", "pause", "phrase"]);

function estFemininOse(n: string): boolean {
  return FEMININS_OSE.has(n) || /(?:chose|dose|pose|rose|cause|pause)$/.test(n);
}

/** Genre/nombre heuristique d'un nom (déterministe, déclarée) — les
 *  exceptions masculines FR fréquentes (-age, -isme, -eau, -ose, -scope,
 *  -phone, -acle + liste ci-dessus) sont traitées : « le glucose ». */
export function genreNombre(nom: string): { genre: "m" | "f"; nombre: "s" | "p" } {
  const n = nom.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/gu, "");
  const pluriel = n.length > 3 && n.endsWith("s") && !n.endsWith("us") && !n.endsWith("is");
  if (MASCULINS_EN_E.has(n)) return { genre: "m", nombre: pluriel ? "p" : "s" };
  const masculinException =
    !estFemininOse(n) &&
    /(?:age|isme|eau|acle|ose|scope|phone|metre|theque)$/.test(n);
  const feminin = !masculinException && (/(?:tion|sion|té|te|ure|ance|ence|esse|ette|ise|ale|ole)$/.test(n) || (n.length > 3 && n.endsWith("e")));
  return { genre: feminin ? "f" : "m", nombre: pluriel ? "p" : "s" };
}

/** Choix de l'article défini selon genre/nombre. */
export function articleDefini(nom: string): string {
  const { genre, nombre } = genreNombre(nom);
  if (nombre === "p") return "les";
  if (genre === "f") return "la";
  return /^[aeiouéèêàhy]/.test(nom.toLowerCase()) ? "l'" : "le";
}

/** Choix de l'article indéfini selon genre/nombre.
 *  TEST 1 AUDIT (T1.6a) : « une paragraphe » était livré au chat — l'ancienne
 *  heuristique locale divergeait de genreNombre (finales accentuées « allée »
 *  non reconnues féminines → « un allée »). DÉLÉGATION : articleIndefini
 *  réutilise genreNombre — UNE SEULE source de vérité grammaticale. */
export function articleIndefini(mot: string): string {
  const { genre, nombre } = genreNombre(mot);
  if (nombre === "p") return "des";
  return genre === "f" ? "une" : "un";
}


/** Correction d'un article figé du patron pour qu'il s'accorde au nom inséré. */
function accorderArticle(mot: string, nomSuivant: string): string {
  const bas = mot.toLowerCase();
  if (["le", "la", "les", "l", "un", "une", "des", "du"].includes(bas)) {
    const { genre, nombre } = genreNombre(nomSuivant);
    if (["le", "la", "les", "l"].includes(bas)) {
      if (nombre === "p") return "les";
      if (genre === "f") return /^[aeiouéèêàhy]/.test(nomSuivant.toLowerCase()) ? "l'" : "la";
      return /^[aeiouéèêàhy]/.test(nomSuivant.toLowerCase()) ? "l'" : "le";
    }
    if (["un", "une", "des"].includes(bas)) return nombre === "p" ? "des" : genre === "f" ? "une" : "un";
    if (bas === "du") return nombre === "p" ? "des" : "du";
  }
  return mot;
}

/** Jeton linéarisé : forme + corrections appliquées (traçabilité). */
export interface JetonLineaire {
  forme: string;
  corrections: string[];
}

/**
 * Linéarise la séquence de jetons : accords d'articles, majuscule,
 * ponctuation — DÉTERMINISTE, journalisé. Les formes des concepts utilisent
 * la forme canonique de V (jamais une forme inventée).
 */
export function lineariser(
  jetons: Array<{ forme: string; pos: string; origine: "patron" | "concept" }>,
  vocab: VocabulaireFerme,
): { texte: string; jetons: JetonLineaire[] } {
  const trace: JetonLineaire[] = [];
  const sortie: string[] = [];
  for (let k = 0; k < jetons.length; k++) {
    let forme = jetons[k].forme;
    const corrections: string[] = [];
    const suivant = jetons[k + 1];
    const precedent = sortie[sortie.length - 1];
    // Accord d'article : le token actuel est un article figé ET le suivant
    // est un nom inséré par le plan.
    if (jetons[k].origine === "patron" && suivant && suivant.origine === "concept" && suivant.pos === "nom") {
      const accorde = accorderArticle(forme, suivant.forme);
      if (accorde !== forme) {
        corrections.push(`article ${forme}→${accorde}`);
        forme = accorde;
      }
    }
    // Insertion d'article : un nom concept SANS article après un verbe
    // attributif (« est/sont processus » → « est le processus ») — règle
    // figée de surface, journalisée.
    if (
      jetons[k].origine === "concept" &&
      jetons[k].pos === "nom" &&
      precedent &&
      ["est", "sont"].includes(precedent.toLowerCase()) &&
      !["le", "la", "les", "l'", "un", "une", "des"].includes((jetons[k - 1]?.forme ?? "").toLowerCase())
    ) {
      const article = articleDefini(forme);
      corrections.push(`article inséré ${article}`);
      sortie.push(article);
    }
    // Forme canonique pour les concepts (V garantit la forme observée).
    if (jetons[k].origine === "concept") {
      const racine = racineLegere(forme) || forme;
      const canonique = vocab.mots.get(racine)?.formes[0];
      if (canonique && canonique !== forme) {
        corrections.push(`forme ${forme}→${canonique}`);
        forme = canonique;
      }
    }
    trace.push({ forme, corrections });
    sortie.push(forme);
  }
  // Assemblage : espaces simples, pas d'espace avant ponctuation, majuscule.
  let texte = sortie.join(" ").replace(/\s+([,.!?;:])/gu, "$1").replace(/\s{2,}/gu, " ").trim();
  if (texte.length > 0) texte = texte.charAt(0).toUpperCase() + texte.slice(1);
  const fin = texte.charAt(texte.length - 1);
  if (fin && !".!?".includes(fin)) texte += ".";
  return { texte, jetons: trace };
}
