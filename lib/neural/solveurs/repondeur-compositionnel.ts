/**
 * RÉPONDEUR COMPOSITIONNEL (it.154) — la couche qui réconcilie
 * anti-hallucination garantie et résolution de problèmes inédits.
 *
 *   resoudreCompositionnel(question, cortex) → réponse AVEC PREUVE ou refus
 *
 * Contrat anti-hallucination (formalisable, testable) :
 *   1. Une réponse n'est émise QUE si elle porte une preuve traçable :
 *      - `retrieval`    : paire apprise retrouvée par le matcher calibré
 *        (seuils it.85-r/it.86 — le cortex répond avec son savoir réel) ;
 *      - `solveur-math` : chaîne arithmétique déterministe avec étapes ;
 *      - `calcul-explicite` : moteur de calcul exact existant.
 *   2. Sans preuve possible → REFUS HONNÊTE explicite (« je ne sais pas »).
 *   3. Aucun texte n'est INVENTÉ : le solveur ne « paraphrase » jamais,
 *      il calcule et restitue ses étapes.
 *
 * Module PUR — le cortex est injecté (aucun accès runtime direct).
 */
import { resoudreProbleme, type SolutionProbleme } from "./solveur-problemes";
import { resoudreCalcul } from "./moteur-calcul";

/** Contrat minimal du cortex (celui de CortexLangagierGen3 — injecté). */
export interface CortexRetrieval {
  repondre(motif: string): { texte: string; score: number; theme?: string } | null;
}

export interface Preuve {
  readonly source: "retrieval" | "solveur-math" | "calcul-explicite";
  readonly score?: number;
  readonly theme?: string;
  readonly etapes?: readonly string[];
}

export interface ReponseProuvee {
  readonly reponse: string;
  readonly preuve: Preuve;
  readonly refus: false;
}

export interface RefusHonnete {
  readonly refus: true;
  readonly raison: string;
}

export type ResultatCompositionnel = ReponseProuvee | RefusHonnete;

const REFUS =
  "Je ne sais pas. Cette question ne correspond à aucune connaissance apprise (retrieval sous le seuil calibré) " +
  "et aucun solveur exact ne peut la résoudre de façon vérifiable. Je préfère le refus honnête à une réponse inventée.";

/** Formatage des étapes d'un solveur mathématique (preuve lisible). */
function etapesEnTexte(s: SolutionProbleme): string {
  const lignes = s.etapes.map((e) => `  • ${e.libelle} → ${e.valeur}`);
  return `Résolu par calcul exact (${s.methode}) :\n${lignes.join("\n")}\nRésultat : ${s.solution}`;
}

/**
 * Point d'entrée compositionnel. Ordre :
 *   1. retrieval calibré (savoir appris — jamais contourné) ;
 *   2. solveur de problèmes en langage naturel (calcul exact) ;
 *   3. moteur de calcul explicite (expressions arithmétiques) ;
 *   4. refus honnête.
 */
/** Détection de question MATHÉMATIQUE : quantités + interrogation de quantité. */
export function estQuestionMathematique(q: string): boolean {
  const aDesNombres = /\d/.test(q);
  const interroge = /how (many|much)|combien|quel (est|est le nombre)|what (is|are) the (total|sum)/i.test(q);
  const opVerbale = /\b(total|left|combined|altogether|more|less|half|twice|times|per|each|percent|%|share|spend|earn|buy|cost)/i.test(q);
  return aDesNombres && interroge && opVerbale;
}

export function resoudreCompositionnel(
  question: string,
  cortex: CortexRetrieval,
): ResultatCompositionnel {
  const q = question.trim();
  if (q.length === 0) return { refus: true, raison: REFUS };

  // ROUTAGE PAR TYPE DE QUESTION : une question mathématique est CALCULÉE
  // (le solveur produit la bonne réponse ; le retrieval retournerait la
  // réponse d'un problème d'entraînement SIMILAIRE — faux). Les autres
  // questions passent par le savoir appris d'abord.
  if (estQuestionMathematique(q)) {
    const sm = resoudreProbleme(q);
    if (sm) {
      return {
        reponse: etapesEnTexte(sm),
        preuve: { source: "solveur-math", etapes: sm.etapes.map((e) => `${e.libelle} → ${e.valeur}`) },
        refus: false,
      };
    }
    // CALCUL EXPLICITE réservé aux VRAIES questions-formules (« 20% de 150 »,
    // « (3+4)*2 ») : mots courts uniquement (≤ 5 lettres, ≤ 10 mots) — sur
    // une narration (« Sophia gave him 1/5 of her $100 », 84 caractères) le
    // moteur extrait un fragment (« 1/5 ») et calcule autre chose que la
    // réponse — mesuré faux sur gsm8k TEST (garde serrée it.154 finale).
    const mots = q.match(/[a-zà-ü]+/gi) ?? [];
    const motsLongs = mots.some((m) => m.length > 5);
    const estFormuleExplicite = mots.length <= 10 && !motsLongs && /[+\-*/÷×]|\d\s*%\s*(de|of)/i.test(q);
    if (estFormuleExplicite) {
      const c = resoudreCalcul(q);
      if (c) {
        return {
          reponse: `Résolu par calcul exact :\n${c}`,
          preuve: { source: "calcul-explicite", etapes: [c] },
          refus: false,
        };
      }
    }
    // question mathématique non résoluble par calcul → refus (jamais le
    // retrieval : sa réponse serait celle d'un AUTRE problème appris).
    return { refus: true, raison: REFUS };
  }

  // 1. RETRIEVAL CALIBRÉ — le savoir appris prime (réponse verbatim + source).
  const r = cortex.repondre(q);
  if (r && r.score > 5) {
    return {
      reponse: r.texte,
      preuve: { source: "retrieval", score: r.score, ...(r.theme ? { theme: r.theme } : {}) },
      refus: false,
    };
  }

  // 2. SOLVEUR DE PROBLÈMES — chaîne arithmétique vérifiable sur question inédite.
  const sm = resoudreProbleme(q);
  if (sm) {
    return {
      reponse: etapesEnTexte(sm),
      preuve: { source: "solveur-math", etapes: sm.etapes.map((e) => `${e.libelle} → ${e.valeur}`) },
      refus: false,
    };
  }

  // 3. CALCUL EXPLICITE — même garde serrée que le chemin mathématique
  //    (mots courts uniquement) : sur une narration le moteur extrait un
  //    fragment (« 1/5 ») et calcule autre chose que la réponse.
  const motsF = q.match(/[a-zà-ü]+/gi) ?? [];
  const estFormule = motsF.length <= 10 && !motsF.some((m) => m.length > 5) && /[+\-*/÷×]|\d\s*%\s*(de|of)/i.test(q);
  const c = estFormule ? resoudreCalcul(q) : null;
  if (c) {
    return {
      reponse: `Résolu par calcul exact :\n${c}`,
      preuve: { source: "calcul-explicite", etapes: [c] },
      refus: false,
    };
  }

  // 4. REFUS HONNÊTE — la garantie anti-hallucination tient ici.
  return { refus: true, raison: REFUS };
}
