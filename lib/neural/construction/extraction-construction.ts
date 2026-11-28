/**
 * EXTRACTION POUR LA CONSTRUCTION — Gen3 sans prédiction (couche 0).
 *
 * La règle philosophique : Gen3 ne PRÉDIT jamais un mot — il CONSTRUIT
 * chaque phrase à partir de son vocabulaire FERMÉ V (mots connus du
 * corpus). Ce module extrait déterministement du corpus (paires
 * {motif, réponse}) les trois fondations :
 *  · V : vocabulaire fermé (racines + formes + fréquences + POS heuristique
 *    française DÉCLARÉE — jamais inventée).
 *  · GRAPHE : faits conceptuels (X est Y, X permet de Y…) = co-occurrences
 *    typées qui deviennent les arêtes du graphe de concepts.
 *  · PATRONS : moules syntaxiques appris ([NOM] est [NOM]…) avec slots
 *    typés — le proposeur ne peut remplir un slot qu'avec le bon type.
 *
 * Déterministe : même corpus → même extraction (octets identiques).
 */

import { racineLegere } from "../generation/language";

/** Une paire de corpus minimale (compatible PaireLangage). */
export interface PaireCorpus {
  motif: string;
  reponse: string;
  /** Thème source (traçabilité des faits — optionnel). */
  theme?: string;
}

/** Catégorie grammaticale heuristique (FR) — POS déclarée, testable. */
export type POS = "nom" | "verbe" | "adj" | "autre";

/** Entrée du vocabulaire fermé. */
export interface EntreeVocabulaire {
  /** Racine légère (clé du lexique fermé). */
  racine: string;
  /** Formes observées dans le corpus (la première sert de forme canonique). */
  formes: string[];
  /** Fréquence totale observée. */
  frequence: number;
  /** POS heuristique française. */
  pos: POS;
}

/** Vocabulaire fermé V. */
export interface VocabulaireFerme {
  /** racine → entrée. */
  mots: Map<string, EntreeVocabulaire>;
  /** Nombre de racines. */
  taille: number;
}

/** Un fait conceptuel extrait du corpus : (sujet, relation, cible). */
export interface FaitConceptuel {
  sujet: string;
  relation: string;
  cible: string;
  /** Nombre d'occurrences (poids de l'arête). */
  poids: number;
  /** Thème de la paire source (traçabilité). */
  theme: string;
}

/** Graphe de co-occurrences conceptuelles. */
export interface GrapheConcepts {
  /** racine sujet → arêtes sortantes. */
  adjacence: Map<string, FaitConceptuel[]>;
  /** Tous les faits (dédupliqués par triple). */
  faits: FaitConceptuel[];
}

/** Un patron syntaxique appris : slots typés + mots fonctionnels figés. */
export interface PatronSyntaxique {
  /** Séquence : mots figés ou slots typés. */
  jetons: Array<{ type: "mot" | "slot"; valeur: string; pos?: POS }>;
  /** Occurrences observées dans le corpus. */
  occurrences: number;
  /** Chaîne canonique (affichage/déduplication). */
  cle: string;
}

/** Résultat complet de l'extraction. */
export interface ExtractionConstruction {
  vocabulaire: VocabulaireFerme;
  graphe: GrapheConcepts;
  patrons: PatronSyntaxique[];
}

/* ===================== Mots outils (FR, figés) ===================== */

const MOTS_OUTILS = new Set([
  "le", "la", "les", "un", "une", "des", "de", "du", "d", "l", "au", "aux", "a", "à", "et", "ou", "en", "sur", "sous", "avec", "pour", "dans", "par", "qui", "que", "quoi", "ce", "cet", "cette", "ces", "son", "sa", "ses", "leur", "leurs", "mon", "ma", "mes", "ton", "ta", "tes", "notre", "nos", "votre", "vos", "est", "sont", "etre", "être", "plus", "moins", "tres", "très", "bien", "aussi", "donc", "alors", "comme", "mais", "car", "si", "ne", "pas", "il", "elle", "ils", "elles", "on", "nous", "vous", "je", "tu", "me", "te", "se", "y", "en",
  // Connectives de surface de Gen3 (mots fonctionnels de ses templates).
  "selon", "ailleurs", "ensuite", "effet", "precisement", "précisément", "memoire", "mémoire",
]);

/** Verbes français courants (détection POS — liste figée, déclarée). */
const VERBES_COMMUNS = new Set([
  "est", "sont", "etre", "être", "avoir", "permet", "designe", "désigne", "signifie", "compose", "utilise", "contient", "veut", "dire", "fait", "peut", "va", "sert", "produit", "genere", "génère", "fournit", "donne", "porte", "trouve", "pose", "prend", "met", "rend", "devenir", "fonctionne", "travaille", "apprend", "apprendre", "ecrit", "écrit", "lit", "protège", "protege", "transmet", "envoie", "recoit", "reçoit", "s'agit", "agit", "capter", "capte", "absorbe", "répond", "repond", "choisit", "avance", "fabriquent", "transforment", "identifie", "supporte", "route", "router", "roule", "lance", "dépend", "depend", "réfléchi", "reflechi",
]);

/** Connectives de surface de Gen3 — VOCABULAIRE FERMÉ DÉCLARÉ : elles font
 *  partie de V par construction (Gen3 connaît ses connectives, comme ses
 *  mots outils) — testé par la garantie de vocabulaire fermé. */
export const CONNECTIVES_SURFACE = ["", "en effet", "selon la mémoire", "précisément", "de plus", "par ailleurs", "ensuite"] as const;

/** Acronymes FR courants — sans article (« DNS est le système… ») — liste
 *  figée, déclarée (les formes du corpus sont normalisées en minuscules). */
export const ACRONYMES_SANS_ARTICLE = new Set(["dns", "http", "ip", "html", "url", "css", "adn", "wifi", "cpu", "gpu", "js", "ts", "api"]);

/** Noms propres FR du corpus — sans article, surface CAPITALISÉE (« Paris
 *  est la capitale… ») — liste figée, déclarée, RACINISÉE au chargement
 *  (racineLegere("paris") = "pari"). */
const NOMS_PROPRES_BRUTS = ["paris", "france", "seine", "europe", "londres", "lyon", "marseille", "afrique", "asie", "amerique", "oceanie"];
export const NOMS_PROPRES = new Set(NOMS_PROPRES_BRUTS.map((n) => racineLegere(n)));

/** Tokenisation de SURFACE : minuscule mais ACCENTS CONSERVÉS (les formes
 *  canoniques de V doivent lire « lumière », pas « lumiere »). */
export function tokeniserSurface(texte: string): string[] {
  return texte
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-zà-ÿ0-9\s'-]/gu, " ")
    .split(/[\s'-]+/)
    .filter((t) => t.length > 0);
}

/** Suffixes adjectivaux (FR, heuristique déclarée). */
const SUFFIXES_ADJ = ["euse", "eux", "if", "ive", "al", "el", "able", "ible", "aire", "ique", "ale"];

/** Tokenisation FR déterministe : minuscule, sans accents, lettres/chiffres. */
export function tokeniser(texte: string): string[] {
  return texte
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/[^a-zà-ÿ0-9\s'-]/gu, " ")
    .split(/[\s'-]+/)
    .filter((t) => t.length > 0);
}

/** True si le token est un mot fonctionnel (jamais dans les slots). */
export function estMotOutil(token: string): boolean {
  return MOTS_OUTILS.has(token);
}

/** POS heuristique française (déterministe, déclarée) — les infinitifs en
 *  -re sont DÉTECTÉS PAR TERMINAISON VERBALE NARROW (-endre/-ondre/-oudre/
 *  -aître) : la règle naïve « -re » captait les noms (lumière, chapitre). */
export function devinerPOS(token: string): POS {
  if (VERBES_COMMUNS.has(token)) return "verbe";
  if (token.length > 3) {
    if (token.endsWith("er") || token.endsWith("ir")) return "verbe";
    if (/(?:endre|ondre|oudre|aitre|aître)$/u.test(token)) return "verbe";
  }
  if (token.length > 5 && SUFFIXES_ADJ.some((s) => token.endsWith(s))) return "adj";
  if (estMotOutil(token)) return "autre";
  return "nom";
}

/** Vocabulaire fermé V : racines + formes (ACCENTUÉES — surface lisible)
 *  + fréquences + POS. */
export function extraireVocabulaire(paires: readonly PaireCorpus[]): VocabulaireFerme {
  const mots = new Map<string, EntreeVocabulaire>();
  const ajouter = (formeSurface: string) => {
    if (formeSurface.length < 2 || /^\d+$/.test(formeSurface)) return;
    const normalise = tokeniser(formeSurface)[0] ?? formeSurface;
    const racine = racineLegere(normalise);
    if (!racine || racine.length < 2) return;
    const existante = mots.get(racine);
    if (existante) {
      existante.frequence += 1;
      if (!existante.formes.includes(formeSurface)) existante.formes.push(formeSurface);
      return;
    }
    mots.set(racine, { racine, formes: [formeSurface], frequence: 1, pos: devinerPOS(normalise) });
  };
  for (const paire of paires) {
    for (const t of tokeniserSurface(paire.motif)) ajouter(t);
    for (const t of tokeniserSurface(paire.reponse)) ajouter(t);
  }
  // Les connectives de surface font partie du vocabulaire fermé DÉCLARÉ.
  for (const connective of CONNECTIVES_SURFACE) {
    for (const t of tokeniserSurface(connective)) ajouter(t);
  }
  return { mots, taille: mots.size };
}

/** Élisions françaises à UNE lettre (l'eau, d'abord, j'ai…) — VOCABULAIRE
 *  DE SURFACE DÉCLARÉ : elles font partie du fermé par construction. */
export const ELISIONS_UNE_LETTRE = new Set(["l", "d", "j", "n", "s", "t", "c", "m", "p"]);

/** Un token est-il dans V ? (la GARANTIE de vocabulaire fermé) — les formes
 *  accentuées sont normalisées (même chemin que tokeniser) et les élisions
 *  à une lettre sont acceptées (vocabulaire de surface déclaré). */
export function dansVocabulaire(vocab: VocabulaireFerme, token: string): boolean {
  const normalise = token
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/[^a-zà-ÿ0-9]/gu, "");
  if (!normalise) return false;
  if (ELISIONS_UNE_LETTRE.has(normalise)) return true;
  return vocab.mots.has(racineLegere(normalise) || normalise);
}

/* ===================== Faits conceptuels ===================== */

/** Première forme informative d'un fragment (tête du groupe nominal). */
function teteDuFragment(fragment: string): string | null {
  for (const t of tokeniser(fragment)) {
    if (!estMotOutil(t) && t.length >= 3 && !/^\d+$/.test(t)) return racineLegere(t) || t;
  }
  return null;
}

/** Termes informatifs d'un fragment (max n) — en mode « concepts », les
 *  VERBES sont exclus et la TÊTE NOMINALE est préférée : le premier NOM du
 *  fragment (« de nombreux monuments » → monuments), avec repli sur le
 *  premier informatif non-verbe si aucun nom (« la capitale » — nom dérivé
 *  d'adjectif). Les verbes ne sont jamais des têtes. */
function termesDuFragment(fragment: string, max: number, mode: "tous" | "concepts" = "tous"): string[] {
  const informatifs: string[] = [];
  for (const t of tokeniser(fragment)) {
    if (!estMotOutil(t) && t.length >= 3 && !/^\d+$/.test(t)) informatifs.push(t);
  }
  if (mode === "tous") return informatifs.slice(0, max).map((t) => racineLegere(t) || t);
  const nonVerbes = informatifs.filter((t) => devinerPOS(t) !== "verbe");
  const noms = nonVerbes.filter((t) => devinerPOS(t) === "nom");
  const tetes = noms.length > 0 ? noms : nonVerbes;
  return tetes.slice(0, max).map((t) => racineLegere(t) || t);
}

/** Découpe une réponse en phrases (déterministe). */
export function decouperPhrases(texte: string): string[] {
  return texte
    .split(/[.!?]+\s|[.!?]+$/u)
    .map((p) => p.trim())
    .filter((p) => p.length >= 8 && p.length <= 220);
}

/** Enregistre un triple (sujet, relation, cible) dans le graphe. */
function enregistrerFait(
  faits: Map<string, FaitConceptuel>,
  sujet: string,
  relation: string,
  cible: string,
  theme: string,
): void {
  if (!sujet || !cible || sujet === cible) return;
  const cle = `${sujet}|${relation}|${cible}`;
  const existant = faits.get(cle);
  if (existant) {
    existant.poids += 1;
    return;
  }
  faits.set(cle, { sujet, relation, cible, poids: 1, theme });
}

/** Extraie les faits conceptuels (X est Y, X permet de Y, X contient Y…). */
export function extraireFaits(paires: readonly PaireCorpus[]): GrapheConcepts {
  const faits = new Map<string, FaitConceptuel>();
  const RELATIONS_PATTERNS: Array<[RegExp, string]> = [
    [/\b(?:est|sont|désigne|designé|signifie|veut\s+dire|c'est)\b/i, "est"],
    [/\bpermet\s+(?:de|d')/i, "permet"],
    [/\b(?:se\s+compose\s+de|contient|comprend)\b/i, "contient"],
    [/\b(?:utilise|emploie|s'appuie\s+sur)\b/i, "utilise"],
    [/\b(?:sert\s+à|sert\s+a|servait\s+à)\b/i, "sert"],
    [/\b(?:produit|génère|crée|fournit|donne)\b/i, "produit"],
  ];
  for (const paire of paires) {
    for (const phrase of decouperPhrases(paire.reponse)) {
      for (const [motif, relation] of RELATIONS_PATTERNS) {
        const m = motif.exec(phrase);
        if (!m) continue;
        const avant = phrase.slice(0, m.index).trim();
        const apres = phrase.slice(m.index + m[0].length).trim();
        const sujets = termesDuFragment(avant, 1, "concepts");
        // UNE SEULE cible : le complément DIRECT du verbe (le 2e terme est
        // souvent l'objet d'une préposition suivante — « la capitale DE LA
        // France » → cible = capitale, pas france).
        const cibles = termesDuFragment(apres, 1, "concepts");
        if (sujets.length === 0 || cibles.length === 0) continue;
        for (const cible of cibles) enregistrerFait(faits, sujets[0], relation, cible, paire.theme ?? "corpus");
      }
      // Co-occurrence simple : paires de têtes CONCEPTUELLES consécutives
      // d'une même phrase (verbes et adjectifs exclus — seuls les NOMS sont
      // des nœuds du graphe de concepts).
      const tetes = termesDuFragment(phrase, 4, "concepts");
      if (tetes.length >= 2) {
        for (let k = 0; k + 1 < tetes.length; k++) enregistrerFait(faits, tetes[k], "cooccur", tetes[k + 1], paire.theme ?? "corpus");
      }
    }
  }
  const adjacence = new Map<string, FaitConceptuel[]>();
  for (const fait of faits.values()) {
    let liste = adjacence.get(fait.sujet);
    if (!liste) {
      liste = [];
      adjacence.set(fait.sujet, liste);
    }
    liste.push(fait);
  }
  return { adjacence, faits: [...faits.values()] };
}

/* ===================== Patrons syntaxiques ===================== */

/** Construit le patron d'une phrase : slots typés + mots outils figés. */
function patronDePhrase(phrase: string): PatronSyntaxique | null {
  const tokens = tokeniser(phrase);
  if (tokens.length < 4 || tokens.length > 12) return null;
  const jetons: PatronSyntaxique["jetons"] = [];
  for (const t of tokens) {
    if (estMotOutil(t) || /^\d+$/.test(t)) {
      jetons.push({ type: "mot", valeur: t });
      continue;
    }
    const pos = devinerPOS(t);
    if (pos === "autre") {
      jetons.push({ type: "mot", valeur: t });
      continue;
    }
    // Collapser les slots consécutifs de même type (groupes nominaux).
    const dernier = jetons[jetons.length - 1];
    if (dernier && dernier.type === "slot" && dernier.pos === pos) continue;
    jetons.push({ type: "slot", valeur: `[${pos.toUpperCase()}]`, pos });
  }
  const slots = jetons.filter((j) => j.type === "slot");
  // Patron SIMPLE uniquement : ≤ 2 slots nominaux/adjectivaux + ≤ 1 slot
  // verbe ; le SUJET doit précéder le verbe (« le [VERBE] la [NOM] » —
  // inversion non remplissable proprement — est rejeté). Les longues
  // phrases produisent des moules imbriqués infillables → rejet.
  const nominaux = slots.filter((j) => j.pos === "nom" || j.pos === "adj");
  const verbaux = slots.filter((j) => j.pos === "verbe");
  if (slots.length === 0 || nominaux.length === 0 || nominaux.length > 2 || verbaux.length > 1) return null;
  const premierNominal = jetons.findIndex((j) => j.type === "slot" && (j.pos === "nom" || j.pos === "adj"));
  const premierVerbal = jetons.findIndex((j) => j.type === "slot" && j.pos === "verbe");
  if (verbaux.length > 0 && premierVerbal < premierNominal) return null;
  const cle = jetons.map((j) => j.valeur).join(" ");
  return { jetons, occurrences: 1, cle };
}

/** Extraie les patrons syntaxiques récurrents (top par occurrences). */
export function extrairePatrons(paires: readonly PaireCorpus[], maxPatrons = 60): PatronSyntaxique[] {
  const compteur = new Map<string, PatronSyntaxique>();
  for (const paire of paires) {
    for (const phrase of decouperPhrases(paire.reponse)) {
      const patron = patronDePhrase(phrase);
      if (!patron) continue;
      const existant = compteur.get(patron.cle);
      if (existant) existant.occurrences += 1;
      else compteur.set(patron.cle, patron);
    }
  }
  return [...compteur.values()].sort((a, b) => b.occurrences - a.occurrences).slice(0, maxPatrons);
}

/** Extraction complète : V + graphe + patrons (déterministe). */
export function extraireConstruction(paires: readonly PaireCorpus[], maxPatrons = 60): ExtractionConstruction {
  return {
    vocabulaire: extraireVocabulaire(paires),
    graphe: extraireFaits(paires),
    patrons: extrairePatrons(paires, maxPatrons),
  };
}
