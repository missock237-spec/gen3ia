import { idAffirmation, idConcept, normaliserPredicat, normaliserTerme } from "./ids";
import { classifierDomaines } from "./understanding";
import type { Affirmation } from "./types";

/**
 * MOTEUR 3 — KNOWLEDGE EXTRACTION.
 *
 * Transforme des phrases en AFFIRMATIONS structurées sujet-prédicat-objet
 * (SPO), par règles syntaxiques FR/EN explicites :
 *   « X est un/une Y », « X permet Y », « X causes Y », « X consiste à Y »,
 *   copule simple, possessif…
 *
 * HONNÊTETÉ ET GARDE-FOUS :
 *  - extraction LEXICALE (règles) : précise, traçable, pas un LLM — les
 *    phrases hors gabarits ne produisent RIEN (pas d'invention) ;
 *  - chaque affirmation sortante est bornée en longueur (anti-garbage) ;
 *  - identifiants stables (idAffirmation) → idempotence.
 *
 * Évolution prévue (docs/gcke/limitations.md) : extraction assistée LLM
 * optionnelle derrière la même interface, avec vérification renforcée.
 */

export interface AffirmationBrute {
  sujet: string;
  predicat: string;
  objet: string;
  contexte: string;
}

const MAX_TERME = 90;
const MIN_TERME = 2;

function termeValide(t: string): boolean {
  const n = normaliserTerme(t);
  return n.length >= MIN_TERME && n.length <= MAX_TERME && /[a-zà-ÿ0-9]/iu.test(n);
}

/** Règles d'extraction FR — ordre = priorité (première correspondance gagne). */
const REGLES_FR: ReadonlyArray<{ predicat: RegExp; pred: string }> = [
  // X est un/une Y (copule classifiante)
  { predicat: /\b(?:est|sont)\s+(?:un|une|des|l[ae]|le|la|les)\s+/iu, pred: "est_un" },
  { predicat: /\b(?:est|sont)\s+/iu, pred: "est" },
  { predicat: /\bpermet(?:tent)?\s+de?\s+/iu, pred: "permet" },
  { predicat: /\bpermet(?:tent)?\s+/iu, pred: "permet" },
  { predicat: /\bconsiste\s+(?:en|à|dans)\s+/iu, pred: "consiste_en" },
  { predicat: /\bse\s+compose\s+de\s+/iu, pred: "contient" },
  { predicat: /\bprovoque(?:nt)?\s+/iu, pred: "cause" },
  { predicat: /\b(?:entra[îi]ne|engendre)(?:nt)?\s+/iu, pred: "cause" },
  { predicat: /\butilise(?:nt)?\s+/iu, pred: "utilise" },
  { predicat: /\bappartient(?:nent)?\s+(?:à|au|à la|aux)\s+/iu, pred: "appartient_a" },
  { predicat: /\bsignifie\s+/iu, pred: "signifie" },
  { predicat: /\bfait\s+partie\s+de\s+/iu, pred: "partie_de" },
  { predicat: /\bcontient(?:nent)?\s+/iu, pred: "contient" },
  { predicat: /\bfonctionne\s+(?:sur|avec|grâce\s+à)\s+/iu, pred: "fonctionne_sur" },
];

const REGLES_EN: ReadonlyArray<{ predicat: RegExp; pred: string }> = [
  { predicat: /\b(?:is|are)\s+(?:a|an|the)\s+/iu, pred: "est_un" },
  { predicat: /\b(?:is|are)\s+/iu, pred: "est" },
  { predicat: /\b(?:allows?|enables?|makes it possible to)\s+/iu, pred: "permet" },
  { predicat: /\bcauses?\s+/iu, pred: "cause" },
  { predicat: /\buses?\s+/iu, pred: "utilise" },
  { predicat: /\bconsists?\s+(?:of|in)\s+/iu, pred: "consiste_en" },
  { predicat: /\bbelongs?\s+to\s+/iu, pred: "appartient_a" },
  { predicat: /\bmeans\s+/iu, pred: "signifie" },
  { predicat: /\bis\s+part\s+of\s+/iu, pred: "partie_de" },
  { predicat: /\bcontains?\s+/iu, pred: "contient" },
];

function découpePhrase(phrase: string): { sujet: string; reste: string } | null {
  // Sujet = texte avant le prédicat ; borné : pas de subordonnée excessive.
  const borne = phrase.indexOf(",");
  const tête = (borne > 0 ? phrase.slice(0, borne) : phrase).trim();
  if (!termeValide(tête)) return null;
  return { sujet: normaliserTerme(tête), reste: phrase };
}

/** Extrait les affirmations brutes d'UNE phrase (règles FR puis EN). */
export function extraireDePhrase(phrase: string, langue: "fr" | "en"): AffirmationBrute[] {
  const résultats: AffirmationBrute[] = [];
  const regles = langue === "fr" ? REGLES_FR : REGLES_EN;
  for (const regle of regles) {
    const m = regle.predicat.exec(phrase);
    if (!m) continue;
    const découpe = découpePhrase(phrase.slice(0, m.index));
    if (!découpe) continue;
    let objet = phrase.slice(m.index + m[0].length).split(/[.!?;]/u)[0].trim();
    // Troncature aux propositions subordonnées : l'objet est le terme lié,
    // pas la clause entière (qui/que/dont/that/which ouvriraient un garbage).
    objet = objet.split(/\b(?:qui|que|dont|où|that|which|permettant|dans le|in the)\b/iu)[0].trim();
    if (!termeValide(objet)) continue;
    objet = normaliserTerme(objet.replace(/^(?:un|une|des|le|la|les|au|aux|a|an|the|du|de la|of)\s+/iu, ""));
    if (!termeValide(objet) || objet === découpe.sujet) continue;
    const pred = regle.pred;
    résultats.push({ sujet: découpe.sujet, predicat: pred, objet, contexte: phrase.trim().slice(0, 300) });
    break; // première règle satisfaite = interprétation retenue (pas de doublons de prédicats)
  }
  return résultats;
}

/** Découpe un texte en phrases (FR/EN naïf mais suffisant pour les gabarits). */
export function découperPhrases(texte: string): string[] {
  return texte
    .replace(/\b(?:ex|p\.\s*\w|art)\./giu, "$1<POINT>")
    .split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý0-9«"'])/u)
    .map((p) => p.replace(/<POINT>/g, ".").trim())
    .filter((p) => p.length > 20 && p.length < 400);
}

/** Extrait TOUTES les affirmations brutes d'un document. */
export function extraireAffirmations(texte: string, langue: "fr" | "en", maxPhrases = 400): AffirmationBrute[] {
  const sorties: AffirmationBrute[] = [];
  for (const phrase of découperPhrases(texte).slice(0, maxPhrases)) {
    sorties.push(...extraireDePhrase(phrase, langue));
  }
  return sorties;
}

/** Déduplique les affirmations brutes par triplet normalisé. */
export function dédupliquerBrutes(brutes: AffirmationBrute[]): AffirmationBrute[] {
  const vues = new Set<string>();
  const sorties: AffirmationBrute[] = [];
  for (const b of brutes) {
    const cle = `${normaliserTerme(b.sujet)}|${normaliserPredicat(b.predicat)}|${normaliserTerme(b.objet)}`;
    if (vues.has(cle)) continue;
    vues.add(cle);
    sorties.push(b);
  }
  return sorties;
}

/** Transforme une affirmation brute en Affirmation persistable (statut candidate). */
export function matérialiser(brute: AffirmationBrute, documentId: string, sourceId: string, langue: "fr" | "en", maintenant = new Date().toISOString()): Affirmation {
  const id = idAffirmation(brute.sujet, brute.predicat, brute.objet);
  const domaines = classifierDomaines(`${brute.sujet} ${brute.objet} ${brute.contexte}`, 3);
  return {
    id,
    sujet: normaliserTerme(brute.sujet),
    predCat: normaliserPredicat(brute.predicat),
    objet: normaliserTerme(brute.objet),
    contexte: brute.contexte,
    domaine: domaines[0] ?? (langue === "en" ? "general-en" : "general"),
    sources: [sourceId],
    preuves: [documentId],
    scoreConfiance: 0.25,
    statut: "candidate",
    fraicheur: 1,
    creeLe: maintenant,
    valideJusquA: null,
    version: 1,
    obsolete: false,
  };
}

/** Identifiant du concept pour un terme (création du concept dans le graphe). */
export { idConcept };
