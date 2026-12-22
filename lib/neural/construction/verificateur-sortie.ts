/**
 * VÉRIFICATEUR DE SORTIE — ÉTAPE F (Phase 6) + Phase 10.
 *
 * Dernière barrière AVANT transmission : une phrase grammaticalement
 * correcte mais FACTUELLEMENT fausse doit être rejetée. Vérifications :
 *
 *  V1. GRAMMATICAL : majuscule initiale, point final, pas de connective
 *      doublé (« de plus, de plus »), pas de trou de slot (« le simplement »,
 *      « une  »), pas de répétition immédiate de mot.
 *  V2. CONTRADICTION INTERNE : deux faits de la réponse portant le MÊME
 *      sujet+relation avec des cibles en conflit directionnel (via
 *      conflitRepresentations) → la réponse ment à elle-même → REJET.
 *  V3. TRAÇABILITÉ : la réponse construite DOIT porter sa justification
 *      (faits + statuts épistémiques) — sans traçabilité, pas de sortie.
 *
 * Le vérificateur est PUR (aucune dépendance moteur) : il reçoit le texte
 * et les faits, il retourne un verdict avec les raisons — testable unitairement.
 */

import { conflitRepresentations } from "../fusion/mathematique-ondes";

/** Fait minimal à vérifier (format commun sujet-relation-cible). */
export interface FaitVerifie {
  sujet: string;
  relation: string;
  cible: string;
}

export interface VerdictSortie {
  accepte: boolean;
  raisons: string[];
}

/** Seuil de conflit directionnel (même que la mémoire hiérarchisée). */
const SEUIL_CONFLIT = 0.5;

/** V1 — vérifications grammaticales de surface. */
export function verifierGrammatical(texte: string): string[] {
  const problemes: string[] = [];
  const t = texte.trim();
  if (t.length === 0) return ["texte vide"];
  if (!/^[A-ZÀ-Ÿ]/.test(t)) problemes.push("majuscule initiale manquante");
  if (!/[.!?]$/.test(t)) problemes.push("ponctuation finale manquante");
  if (/\b(?:de plus|ainsi|ensuite|de cette façon),\s*(?:de plus|ainsi|ensuite|de cette façon),?/i.test(t)) problemes.push("connective doublée");
  if (/\b(?:le|la|les|un|une|des)\s+(?:le|la|les|un|une|des)\b/i.test(t)) problemes.push("articles consécutifs");
  if (/\b[aà]?\s*(?:le|la)\s+(?:simplement|exactement|vraisemblablement|nécessairement)\b/i.test(t)) problemes.push("adverbe en position nominale");
  if (/\s{2,}/.test(t)) problemes.push("espaces doublés");
  // ACCORDS NOMBRE (constat 2026-12-21 : « Les neurones est des calmes »
  // livré tel quel). Sens pluriel→singulier : déterminant pluriel + nom
  // COMMUN en minuscule + « est » — les noms propres singuliers traités
  // comme des entités (« Les États-Unis est un pays fédéral ») sont
  // exclus par la casse du nom. Sens singulier→pluriel avec exceptions
  // collectives (la plupart sont, la majorité sont…). Sensible à la
  // casse volontairement : la règle ne vise que les noms communs.
  if (/\b(?:Les|Des|Ces|Mes|Tes|Ses|Nos|Vos|Leurs|les|des|ces|mes|tes|ses|nos|vos|leurs)\s+[a-zà-ÿ][a-zà-ÿ-]*\s+est\b/.test(t)) {
    problemes.push("accord nombre : sujet pluriel + verbe singulier « est »");
  }
  if (/\b(?:Le|La|le|la)\s+(?!plupart\b|majorité\b|moitié\b|série\b|partie\b|équipe\b|foule\b|multitude\b|ensemble\b|demi\b|communauté\b)[a-zà-ÿ][a-zà-ÿ-]*\s+sont\b/.test(t)) {
    problemes.push("accord nombre : sujet singulier + verbe pluriel « sont »");
  }
  const mots = t.toLowerCase().replace(/[^a-zà-ÿ\s'-]/gi, " ").split(/\s+/).filter(Boolean);
  for (let i = 1; i < mots.length; i++) {
    if (mots[i] === mots[i - 1] && mots[i].length > 2) {
      problemes.push(`mot répété immédiatement : « ${mots[i]} »`);
      break;
    }
  }
  return problemes;
}

/** V2 — contradiction interne entre les faits portés par la réponse.
 *  RÈGLE FORMELLE HONNÊTE (recalibrée à l'échelle réelle — banc 18 paires) :
 *  · un sujet peut appartenir à PLUSIEURS catégories à granularités
 *    différentes (« glucose est substance » ⊃ « glucose est sucre ») — ce
 *    n'est PAS une contradiction (la règle « deux catégories » produisait
 *    des faux positifs en cascade sur corpus hétérogène) ;
 *  · une CONTRADICTION est une OPPOSITION DIRECTIONNELLE entre faits
 *    complets (sujet+relation+cible) : conflit ≥ 0,5 — c'est la seule
 *    forme détectable sans lexique sémantique externe (déclaré).
 */
export function verifierContradictions(faits: readonly FaitVerifie[]): string[] {
  const problemes: string[] = [];
  const representation = (f: FaitVerifie): number[] => {
    // Le fait COMPLET (sujet + relation + cible) — la cible est le lieu de
    // l'opposition (bug historique corrigé : sans elle, tout fait identique
    // donnait la même direction et le conflit était indétectable).
    const v = new Array<number>(32).fill(0);
    const norm = `${f.sujet} ${f.relation} ${f.cible}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    for (let i = 0; i + 3 <= norm.length; i++) {
      const tri = norm.slice(i, i + 3);
      let h = 0;
      for (let j = 0; j < tri.length; j++) h = (h * 31 + tri.charCodeAt(j)) | 0;
      v[Math.abs(h) % 32] += 1;
    }
    const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
    return v.map((x) => x / n);
  };
  for (let i = 0; i < faits.length; i++) {
    for (let j = i + 1; j < faits.length; j++) {
      const a = faits[i];
      const b = faits[j];
      if (a.sujet !== b.sujet || a.relation !== b.relation || a.cible === b.cible) continue;
      const conflit = conflitRepresentations(representation(a), representation(b));
      if (conflit >= SEUIL_CONFLIT) {
        problemes.push(`contradiction interne : ${a.sujet} ${a.relation} ${a.cible} ⊕ ${b.sujet} ${b.relation} ${b.cible} (conflit ${Math.round(conflit * 100) / 100})`);
      }
    }
  }
  return problemes;
}

/**
 * VÉRIFIE UNE SORTIE CONSTRUITE : verdict d'acceptation avec raisons.
 * `justificationPresente` = la réponse porte-t-elle ses faits/statuts (V3).
 */
/**
 * P1-5 — VÉRIFICATION COMMUNE AVANT LIVRAISON (tous organes).
 *
 * PORTÉE HONNÊTE (ne pas inventer ce que le système ne peut pas faire) :
 *  · GRAMMATICAL — vérifié pour TOUT organe (surface, règles V1) ;
 *  · CONTRADICTIONS INTERNES — vérifiées UNIQUEMENT quand les faits sont
 *    STRUCTURÉS (construction : faits du plan + statuts) — pour les organes
 *    de rappel verbatim (cortex, corpus, vocation), le texte n'est pas
 *    analysable en faits fiables : on ne PRÉTEND PAS le vérifier ;
 *  · TRAÇABILITÉ — réelle : la construction exige sa justification (faits +
 *    statuts) ; les organes de rappel exigent une SOURCE déclarée (le fait
 *    enseigné est sa traçabilité) — la vérification « justification présent »
 *    artificielle (toujours true) est corrigée ici ;
 *  · CONTRADICTION AVEC LES CONNAISSANCES — si la mémoire hiérarchisée est
 *    fournie et que le sujet porté par la réponse est en statut
 *    CONTRADICTOIRE, la réponse est signalée (le consommateur voit l'alerte).
 */
export interface EntreeVerificationComplete {
  texte: string;
  /** Faits structurés (construction) — sinon undefined (rappel verbatim). */
  faits?: readonly FaitVerifie[];
  /** La justification existe-t-elle RÉELLEMENT (pas un true par défaut) ? */
  justificationPresente: boolean;
  /** Source déclarée de l'organe (traçabilité de rappel). */
  source?: string;
  /** Sujets connus CONTRADICTOIREs de la mémoire hiérarchisée (optionnel). */
  sujetsContradictoires?: readonly string[];
}

export interface VerdictComplet extends VerdictSortie {
  verifications: { grammatical: boolean; contradictions: boolean; tracabilite: boolean; contradictionMemoire: boolean };
}

export function verifierSortieComplete(entree: EntreeVerificationComplete): VerdictComplet {
  const raisons: string[] = [];
  // 1. GRAMMATICAL — tous organes :
  const problemesGrammaire = verifierGrammatical(entree.texte);
  raisons.push(...problemesGrammaire);
  // 2. CONTRADICTIONS internes — uniquement faits structurés :
  const problemesConflit = entree.faits ? verifierContradictions(entree.faits) : [];
  raisons.push(...problemesConflit);
  // 3. TRAÇABILITÉ — réelle selon l'organe :
  let tracabiliteOk = true;
  if (entree.faits?.length && !entree.justificationPresente) {
    tracabiliteOk = false;
    raisons.push("traçabilité absente (construction sans justification)");
  }
  if (!entree.faits && !entree.source) {
    tracabiliteOk = false;
    raisons.push("traçabilité absente (rappel sans source déclarée)");
  }
  // 4. CONTRADICTION AVEC LA MÉMOIRE (statut CONTRADICTOIRE connu) :
  let contradictionMemoire = false;
  const texteMin = entree.texte.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  for (const sujet of entree.sujetsContradictoires ?? []) {
    if (sujet && texteMin.includes(sujet.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().slice(0, 8))) {
      contradictionMemoire = true;
      raisons.push(`sujet contradictoire connu présent dans la réponse : ${sujet}`);
      break;
    }
  }
  return {
    accepte: raisons.length === 0,
    raisons,
    verifications: {
      grammatical: problemesGrammaire.length === 0,
      contradictions: problemesConflit.length === 0,
      tracabilite: tracabiliteOk,
      contradictionMemoire,
    },
  };
}

/** Dernier verdict émis (diagnostic : pourquoi une construction a été
 *  rejetée par la barrière de la façade — lisible par les bancs/tests). */
export const dernierVerdict: VerdictSortie = { accepte: true, raisons: [] };

export function verifierSortie(
  texte: string,
  faits: readonly FaitVerifie[],
  justificationPresente: boolean,
): VerdictSortie {
  const raisons: string[] = [];
  raisons.push(...verifierGrammatical(texte));
  raisons.push(...verifierContradictions(faits));
  if (faits.length > 0 && !justificationPresente) raisons.push("traçabilité absente (justification requis)");
  const verdict = { accepte: raisons.length === 0, raisons };
  dernierVerdict.accepte = verdict.accepte;
  dernierVerdict.raisons = verdict.raisons;
  return verdict;
}
