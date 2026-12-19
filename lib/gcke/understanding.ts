/**
 * MOTEUR 2 — KNOWLEDGE UNDERSTANDING.
 *
 * Analyse contextuelle DÉTERMINISTE d'un document acquis :
 *  - détection de langue (FR/EN par stopwords + diacritiques) ;
 *  - classification en domaines scientifiques (registre de règles
 *     lexicales pondérées — transparent, testable, extensible) ;
 *  - extraction de mots-clés (fréquences BM25-like internes au document).
 *
 * HONNÊTETÉ : la classification est LEXICALE, pas un classifieur
 * entraîné — précise sur les domaines à vocabulaire marqué, faible sur
 * les textes ambigus (les ambiguïtés multi-domaines sont conservées
 * comme tableau, jamais forcées).
 */

import { tokeniser } from "./bm25";

export interface CompréhensionDocument {
  langue: "fr" | "en" | "autre";
  domaines: string[];
  motsCles: string[];
  /** Indices temporels détectés (années, « en 2023 », « depuis »…) pour la fraîcheur. */
  signauxTemporels: string[];
}

const REGISTRE_DOMAINES: ReadonlyArray<{ nom: string; marqueurs: Record<string, number> }> = [
  { nom: "medecine-sante", marqueurs: { patient: 3, clinique: 3, maladie: 3, diagnostic: 3, "traitement": 2, médicamenteux: 3, symptôme: 3, vaccine: 2, healthcare: 2, disease: 2, therapy: 2 } },
  { nom: "informatique-ia", marqueurs: { logiciel: 3, algorithme: 3, "réseau de neurones": 4, "machine learning": 4, programmation: 3, compilateur: 3, "base de données": 3, api: 1, software: 3, algorithm: 3, neural: 3, compiler: 3, dataset: 2 } },
  { nom: "physique", marqueurs: { "quantique": 4, particule: 3, relativité: 4, gravité: 3, thermodynamique: 4, photon: 3, "mécanique": 2, quantum: 4, particle: 3, relativity: 3 } },
  { nom: "chimie", marqueurs: { molécule: 4, réaction: 2, catalyseur: 4, "acide": 2, composé: 2, polymère: 3, molecule: 4, catalyst: 4, polymer: 3 } },
  { nom: "biologie", marqueurs: { "cellule": 4, "adn": 4, "protéine": 4, gène: 4, organisme: 3, "évolution": 2, enzyme: 3, protein: 3, gene: 3, cell: 2, dna: 4 } },
  { nom: "mathematiques", marqueurs: { théorème: 4, démonstration: 3, équation: 3, intégrale: 3, polynôme: 3, conjecture: 3, theorem: 4, proof: 3, equation: 2 } },
  { nom: "economie", marqueurs: { inflation: 4, marché: 2, monnaie: 3, pib: 4, fiscalité: 3, commerce: 2, economy: 3, market: 2, currency: 3, gdp: 4 } },
  { nom: "droit", marqueurs: { loi: 3, juridique: 4, contrat: 3, tribunal: 4, règlement: 3, statute: 4, legal: 3, court: 1, lawsuit: 4 } },
  { nom: "histoire", marqueurs: { siècle: 3, guerre: 2, révolution: 2, dynastie: 4, empire: 2, archaeology: 4, "bataille": 3, medieval: 3, antiquité: 4 } },
  { nom: "astronomie", marqueurs: { planète: 4, étoile: 3, galaxie: 4, orbite: 3, télescope: 3, exoplanète: 4, planet: 4, galaxy: 4, telescope: 3, orbit: 2 } },
];

const FR_STOP = new Set(["le", "la", "les", "une", "des", "est", "dans", "pour", "avec", "cette", "qu'il", "n'est", "c'est"]);
const EN_STOP = new Set(["the", "is", "are", "and", "of", "to", "in", "that", "it", "with", "for", "was", "this"]);

export function détecterLangue(texte: string): "fr" | "en" | "autre" {
  const tokens = texte.toLowerCase().split(/[^a-zà-ÿ']+/u);
  let fr = 0, en = 0;
  for (const t of tokens) {
    if (FR_STOP.has(t)) fr += 1;
    if (EN_STOP.has(t)) en += 1;
  }
  if (fr >= 2 && fr > en) return "fr";
  if (en >= 2 && en > fr) return "en";
  return "autre";
}

/** Classifie en domaines — renvoie les domaines dont le score dépasse le seuil. */
export function classifierDomaines(texte: string, seuil = 4): string[] {
  const bas = texte.toLowerCase();
  const scores = new Map<string, number>();
  for (const { nom, marqueurs } of REGISTRE_DOMAINES) {
    let score = 0;
    for (const [marqueur, poids] of Object.entries(marqueurs)) {
      if (marqueur.includes(" ")) {
        if (bas.includes(marqueur)) score += poids;
      } else if (new RegExp(`\\b${marqueur.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b`, "iu").test(bas)) {
        score += poids;
      }
    }
    if (score >= seuil) scores.set(nom, score);
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([nom]) => nom);
}

/** Mots-clés du document (fréquence × rareté interne simplifiée). */
export function motsClés(texte: string, limite = 12): string[] {
  const freq = new Map<string, number>();
  for (const t of tokeniser(texte)) freq.set(t, (freq.get(t) ?? 0) + 1);
  return [...freq.entries()]
    .filter(([t, f]) => f > 1 && t.length > 3)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limite)
    .map(([t]) => t);
}

export function signauxTemporels(texte: string): string[] {
  const signaux = new Set<string>();
  for (const m of texte.matchAll(/\b(19|20)\d{2}\b/g)) signaux.add(m[0]);
  for (const m of texte.matchAll(/\b(depuis|actuellement|à ce jour|récemment|obsolète|remplacé|as of|currently|recently|deprecated|superseded)\b/giu)) signaux.add(m[1].toLowerCase());
  return [...signaux].slice(0, 20);
}

/** Analyse complète d'un document (fonction pure — testable sans I/O). */
export function comprendre(texte: string): CompréhensionDocument {
  return {
    langue: détecterLangue(texte),
    domaines: classifierDomaines(texte),
    motsCles: motsClés(texte),
    signauxTemporels: signauxTemporels(texte),
  };
}
