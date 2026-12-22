/**
 * PROPOSEUR DE CANDIDATS — Gen3 sans prédiction (couche 2 : le « brouillon »).
 *
 * Génère N phrases candidates à partir du plan, en n'utilisant QUE des mots
 * du vocabulaire fermé V :
 *  · chaque patron syntaxique appris du corpus est un moule à slots typés
 *    ([NOM], [VERBE], [ADJ]) ;
 *  · les slots sont remplis avec les concepts du plan (tête du fait pour le
 *    sujet, cible pour la propriété), en respectant le type du slot ;
 *  · les mots figés des patrons viennent du corpus — donc de V ;
 *  · la VARIÉTÉ vient de l'ordre : plusieurs patrons × plusieurs faits ×
 *    connectives — déterministe (tri stable, jamais d'aléatoire).
 *
 * GARANTIE TESTÉE : tout jeton informatif de toute candidate ∈ V.
 */

import type { ExtractionConstruction, FaitConceptuel, PatronSyntaxique, POS, VocabulaireFerme } from "./extraction-construction";
import { ACRONYMES_SANS_ARTICLE, CONNECTIVES_SURFACE, NOMS_PROPRES, formeCanoniqueDe } from "./extraction-construction";
import { racineLegere } from "../generation/language";
import { articleDefini, articleIndefini, genreNombre } from "./lineariseur-grammatical";
import type { PlanConceptuel } from "./planificateur-concepts";

/** Une phrase candidate (avant évaluation). */
export interface CandidatPhrase {
  /** Phrase composée (jetons joints). */
  texte: string;
  /** Jetons : forme + provenance (mot de patron ou concept du plan). */
  jetons: Array<{ forme: string; pos: POS | "fonction"; origine: "patron" | "concept"; racine: string }>;
  /** Le(s) fait(s) du plan utilisés. */
  faits: Array<{ sujet: string; relation: string; cible: string }>;
  /** Le patron utilisé. */
  patron: string;
}

/** Connectives = le VOCABULAIRE DE SURFACE DÉCLARÉ de l'extraction (source
 *  unique — elles sont dans V par construction, garantie testée). */
const CONNECTIVES = CONNECTIVES_SURFACE;

/**
 * Forme de surface d'une racine : la forme canonique observée dans le
 * corpus (première forme de l'entrée de V) — jamais une forme inventée.
 * P2-r2 2026-12-22 — la PREMIÈRE forme observée dépend de l'ORDRE du
 * corpus : pour la racine « fabriqu », « fabriqué » (participe, libellés
 * mémoire-domaines) écrasait le nom « fabrique » → composition
 * « une fabriqué » (banc adversarial : réponse rejetée). Pour un nom,
 * préférer une forme NON participe ; les autres POS gardent la première
 * forme observée.
 */
function formeCanonique(vocab: VocabulaireFerme, racine: string, posAttendu?: POS): string {
  return formeCanoniqueDe(vocab, racine, posAttendu);
}

/** P1-3 — ACCORD VERBAL PLURIEL (vocabulaire fermé) : sujet pluriel → forme
 *  verbale plurielle SI ET SEULE SI le corpus la contient (elle est dans V).
 *  Aucune forme n'est jamais fabriquée hors corpus. */
const FORMES_PLURIELLES: Record<string, string> = {
  produit: "produisent",
  fournit: "fournissent",
  permet: "permettent",
  contient: "contiennent",
  utilise: "utilisent",
  donne: "donnent",
  sert: "servent",
  capte: "captent",
  // P2-r2 2026-12-22 — « est » pluriel (attesté 20× dans le corpus boot) :
  // le patron pluriel « les [sujet] est [cible] » produisait « les ribosomes
  // est une fabrique » → rejet par la garde d'accord (banc adversarial).
  est: "sont",
};

/** Forme verbale accordée au nombre du sujet (V fermé — repli canonique).
 *  P2-r2 2026-12-22 — la forme plurielle est retenue UNIQUEMENT si elle est
 *  EXACTEMENT attestée dans V : l'ancien contrôle par RACINE acceptait
 *  n'importe quelle flexion du même groupe (« permettez », légende
 *  LibriSpeech it.137, écrasait « permettent » → « Les ribosomes
 *  permettez »). Non attestée → repli canonique (jamais de forme inventée). */
function formeVerbeAccordee(vocab: VocabulaireFerme, racine: string, sujetForme: string): string {
  const entree = vocab.mots.get(racine);
  if (!entree) return racine;
  if (genreNombre(sujetForme).nombre === "p") {
    const plurielle = FORMES_PLURIELLES[entree.formes[0]];
    const racinePlurielle = racineLegere(plurielle) || plurielle;
    if (plurielle && vocab.mots.get(racinePlurielle)?.formes.includes(plurielle)) {
      return plurielle;
    }
  }
  return entree.formes[0];
}

/** Le fait convient-il au patron ? (le sujet doit être un nœud du plan). */
function faitsDuPlan(plan: PlanConceptuel): FaitConceptuel[] {
  return plan.faits.map((f) => ({ sujet: f.sujet, relation: f.relation, cible: f.cible, poids: f.poids, theme: f.source }));
}

/**
 * Remplit un patron avec UN fait : sujet → slots NOM de tête, cible → slots
 * NOM restants ; les slots VERBE reçoivent la relation si elle ∈ V ; les
 * slots ADJ restent non remplis si aucun adjectif du plan (le patron passe
 * en mots figés uniquement).
 */
function remplirPatron(
  patron: PatronSyntaxique,
  fait: FaitConceptuel,
  vocab: VocabulaireFerme,
  connective: string,
): CandidatPhrase | null {
  const jetons: CandidatPhrase["jetons"] = [];
  const faitsUtilises: CandidatPhrase["faits"] = [];
  let ciblePlace = false; // la cible est placée UNE SEULE fois (jamais dupliquée)
  let sujetPlace = false;

  // Ajoute la connective (mots du corpus) en tête.
  for (const t of tokeniserConnective(connective)) jetons.push(t);

  for (const j of patron.jetons) {
    if (j.type === "mot") {
      jetons.push({ forme: j.valeur, pos: "fonction", origine: "patron", racine: racineLegere(j.valeur) || j.valeur });
      continue;
    }
    const pos = j.pos as POS;
    if (pos === "nom" || pos === "adj") {
      if (!sujetPlace) {
        const forme = formeCanonique(vocab, fait.sujet, "nom");
        jetons.push({ forme, pos: "nom", origine: "concept", racine: fait.sujet });
        faitsUtilises.push({ sujet: fait.sujet, relation: fait.relation, cible: fait.cible });
        sujetPlace = true;
      } else if (!ciblePlace) {
        jetons.push({ forme: formeCanonique(vocab, fait.cible, "nom"), pos: "nom", origine: "concept", racine: fait.cible });
        ciblePlace = true;
      } else {
        return null; // un patron exigeant PLUS que sujet+cible est rejeté (pas de remplissage bidon)
      }
      continue;
    }
    if (pos === "verbe") {
      const racineVerbe = racineLegere(fait.relation) || fait.relation;
      if (vocab.mots.has(racineVerbe)) {
        jetons.push({ forme: formeVerbeAccordee(vocab, racineVerbe, formeCanonique(vocab, fait.sujet)), pos: "verbe", origine: "concept", racine: racineVerbe });
        continue;
      }
      // La relation n'est pas un verbe de V : le slot reste non rempli → rejet.
      return null;
    }
    return null;
  }
  if (!sujetPlace) return null;
  // Une candidate doit porter un PRÉDICAT : sujet + cible OU sujet + verbe
  // — un sujet seul (« Précisément la chlorophylle. ») est rejeté.
  if (!ciblePlace && !jetons.some((j) => j.pos === "verbe")) return null;
  return { texte: jetons.map((j) => j.forme).join(" "), jetons, faits: faitsUtilises, patron: patron.cle };
}

/** Tokenise une connective (mots figés du corpus — ACCENTS CONSERVÉS pour
 *  la surface « Précisément », la vérification de V normalise elle-même). */
function tokeniserConnective(connective: string): CandidatPhrase["jetons"] {
  if (!connective) return [];
  return connective
    .toLowerCase()
    .replace(/[^a-zà-ÿ0-9\s'-]/gu, "")
    .split(/[\s'-]+/)
    .filter((t) => t.length > 0)
    .map((t) => ({ forme: t, pos: "fonction" as const, origine: "patron" as const, racine: racineLegere(t) || t }));
}

/**
 * Candidate CANONIQUE depuis la structure du fait : « sujet relation-verbale
 * article cible » (ex. « la pomme est un fruit ») — composition DIRECTE du
 * fait, aucun moule nécessaire. La relation doit être un verbe de V.
 */
function candidatCanonique(fait: FaitConceptuel, vocab: VocabulaireFerme): CandidatPhrase | null {
  const racineRelation = racineLegere(fait.relation) || fait.relation;
  if (!vocab.mots.has(racineRelation)) return null;
  const entreeRelation = vocab.mots.get(racineRelation)!;
  if (entreeRelation.pos !== "verbe") return null;
  const formeSujet = formeCanonique(vocab, fait.sujet, "nom");
  const formeCible = formeCanonique(vocab, fait.cible, "nom");
  // Sujet : article défini selon genre/nombre — SAUF acronymes ET noms
  // propres (listes déclarées) : « DNS est le système… », « Paris est… ».
  const acronyme = ACRONYMES_SANS_ARTICLE.has(fait.sujet);
  const propre = NOMS_PROPRES.has(fait.sujet);
  const sansArticle = acronyme || propre;
  const articleSujet = sansArticle ? "" : `${articleDefini(formeSujet)} `;
  const surfaceSujet = acronyme ? formeSujet.toUpperCase() : propre ? formeSujet.charAt(0).toUpperCase() + formeSujet.slice(1) : formeSujet;
  const article = articleIndefini(formeCible);
  const jetons: CandidatPhrase["jetons"] = [
    { forme: surfaceSujet, pos: "nom", origine: "concept", racine: fait.sujet },
    { forme: formeVerbeAccordee(vocab, racineRelation, formeSujet), pos: "verbe", origine: "concept", racine: racineRelation },
    { forme: article, pos: "fonction", origine: "patron", racine: racineLegere(article) || article },
    { forme: formeCible, pos: "nom", origine: "concept", racine: fait.cible },
  ];
  return {
    texte: `${articleSujet}${jetons.map((j) => j.forme).join(" ")}`,
    jetons: sansArticle ? jetons : [{ forme: articleSujet.trim(), pos: "fonction", origine: "patron", racine: racineLegere(articleSujet.trim()) || articleSujet.trim() }, ...jetons],
    faits: [{ sujet: fait.sujet, relation: fait.relation, cible: fait.cible }],
    patron: "canonique:sujet-verbe-cible",
  };
}

/**
 * Propose N candidats déterministes : d'abord les candidates CANONIQUES
 * (structure du fait), puis les patrons appris × connectives — tronqué à N
 * par tri stable. Tous les mots ∈ V ; dédupliqués.
 */
export function proposerCandidats(
  plan: PlanConceptuel,
  extraction: ExtractionConstruction,
  options: { nombre?: number } = {},
): CandidatPhrase[] {
  const nombre = Math.max(1, Math.min(50, options.nombre ?? 20));
  const faits = faitsDuPlan(plan);
  if (faits.length === 0) return [];
  const candidates: Array<CandidatPhrase & { rang: number }> = [];
  let rang = 0;
  // 1) Canoniques (une par fait typé — la composition la plus fidèle).
  for (const fait of faits) {
    if (fait.relation === "cooccur") continue;
    const canonique = candidatCanonique(fait, extraction.vocabulaire);
    if (canonique) candidates.push({ ...canonique, rang: rang++ });
  }
  // 2) Patrons appris × connectives (variété de surface).
  for (const fait of faits) {
    for (const patron of extraction.patrons) {
      for (let c = 0; c < CONNECTIVES.length; c++) {
        const candidat = remplirPatron(patron, fait, extraction.vocabulaire, CONNECTIVES[c]);
        if (!candidat) continue;
        candidates.push({ ...candidat, rang: rang++ });
        if (candidates.length >= nombre * 3) break;
      }
      if (candidates.length >= nombre * 3) break;
    }
  }
  // Tri stable : poids du fait (via ordre du plan) puis ordre d'émission ;
  // DÉDUPLICATION : une même phrase candidate n'est évaluée qu'une fois.
  const uniques = new Map<string, CandidatPhrase>();
  for (const { rang: _r, ...c } of candidates.slice(0, nombre * 2)) {
    if (!uniques.has(c.texte)) uniques.set(c.texte, c);
  }
  return [...uniques.values()];
}

/** Vérifie la GARANTIE : tout jeton informatif ∈ V (retourne les hors-V). */
export function jetonsHorsVocabulaire(candidat: CandidatPhrase, vocab: VocabulaireFerme): string[] {
  const hors: string[] = [];
  for (const j of candidat.jetons) {
    if (j.pos === "fonction") continue; // mots fonctionnels figés des patrons (corpus)
    if (!vocab.mots.has(j.racine)) hors.push(j.forme);
  }
  return hors;
}
