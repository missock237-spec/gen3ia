/**
 * CAPACITÉ DE RÉFLEXION GEN3 — analyse multi-étapes avec auto-critique
 * (demande propriétaire 2026-12-04 : « améliore ses capacités d'analyse,
 * de réflexion »). Sur un problème décrit par des FAITS (avec sources) et
 * des CONTRAINTES, gen3 :
 *  1. DÉCOMPOSE le problème en sous-questions traçables ;
 *  2. DÉDUIT avec le moteur symbolique (lib/cognitif/raisonnement/deduction) ;
 *  3. FORMULE des hypothèses pour ce qui reste incertain (avec le MOYEN de
 *     vérification proposé — jamais une conclusion déguisée) ;
 *  4. S'AUTO-CRITIQUE : angles morts, faits sans source, contradictions ;
 *  5. REND UN VERDICT pondéré (confiance globale = moyenne des conclusions
 *     × couverture des contraintes) avec les VÉRIFICATIONS À FAIRE ensuite.
 *
 * Frontières honnêtes : gen3 ne décide pas à la place du propriétaire quand
 * la confiance < 0.6 — il dit « à vérifier » et propose comment vérifier.
 */

import { MoteurDeduction, type Contradiction, type Fait, type Regle } from "./deduction";
import { evaluerSource } from "@/lib/outils/web/verification-sources";

export interface Probleme {
  readonly question: string;
  /** Faits mesurables ou cités (source = d'où vient l'information). */
  readonly faits: readonly Fait[];
  /** Règles du domaine (si… alors…, avec fiabilité). */
  readonly regles?: readonly Regle[];
  /** Contraintes à satisfaire (ex : « budget ≤ 100 € »). */
  readonly contraintes?: readonly string[];
}

export interface Hypothese {
  readonly enonce: string;
  readonly confiance: number;
  /** Comment vérifier — concrètement (test, mesure, source à consulter). */
  readonly verificationProposee: string;
}

export interface EtapeAnalyse {
  readonly titre: string;
  readonly detail: string;
}

export interface AnalyseReflexive {
  readonly sousQuestions: readonly string[];
  readonly conclusions: readonly string[];
  readonly hypotheses: readonly Hypothese[];
  readonly autoCritique: readonly string[];
  readonly contradictions: readonly Contradiction[];
  readonly confianceGlobale: number; // 0..1
  readonly verdict: "solide" | "à vérifier" | "incertain";
  readonly etapes: readonly EtapeAnalyse[];
}

const MOTS_DECOMPOSITION = ["comment", "pourquoi", "faut-il", "peut-on", "quel(le)?", "quand", "combien"];

export function analyserProbleme(probleme: Probleme): AnalyseReflexive {
  const etapes: EtapeAnalyse[] = [];
  const autoCritique: string[] = [];

  // 1. DÉCOMPOSITION — sous-questions dérivées de la question + contraintes.
  const base = probleme.question.toLowerCase();
  const sousQuestions: string[] = [];
  if (new RegExp(MOTS_DECOMPOSITION.join("|")).test(base)) {
    sousQuestions.push(`Quels faits mesurables répondent directement à : « ${probleme.question} » ?`);
  } else {
    sousQuestions.push(`Quel est le critère mesurable de réussite pour : « ${probleme.question} » ?`);
  }
  for (const contrainte of probleme.contraintes ?? []) sousQuestions.push(`La contrainte « ${contrainte} » est-elle respectée par les faits connus ?`);
  sousQuestions.push("Quels éléments restent incertains et comment les vérifier ?");
  etapes.push({ titre: "Décomposition", detail: `${sousQuestions.length} sous-questions générées (question + contraintes + incertitude).` });

  // 2. DÉDUCTION — chaînage avant sur les faits et règles fournis.
  const moteur = new MoteurDeduction();
  for (const f of probleme.faits) moteur.ajouterFait(f);
  for (const r of probleme.regles ?? []) moteur.ajouterRegle(r);
  const { conclusions, contradictions } = moteur.deriver();
  etapes.push({ titre: "Déduction", detail: `${conclusions.length} conclusion(s) dérivée(s) par chaînage avant ; ${contradictions.length} contradiction(s) détectée(s).` });

  // 3. VÉRIFICATION DES SOURCES des faits qui en portent une.
  const scoresSources: number[] = [];
  for (const fait of probleme.faits) {
    if (fait.source && /^https?:\/\//.test(fait.source)) {
      const verdictSource = evaluerSource({ url: fait.source });
      scoresSources.push(verdictSource.score);
      if (verdictSource.verdict === "douteuse" || verdictSource.verdict === "à vérifier") {
        autoCritique.push(`Le fait « ${fait.sujet} · ${fait.predicat} · ${fait.objet} » s'appuie sur une source ${verdictSource.verdict} (${verdictSource.motifs[0] ?? "motif non précisé"}).`);
      }
    }
  }
  etapes.push({
    titre: "Vérification des sources",
    detail: scoresSources.length ? `${scoresSources.length} source(s) évaluée(s), fiabilité moyenne ${(scoresSources.reduce((a, s) => a + s, 0) / scoresSources.length).toFixed(2)}.` : "Aucune source URL à vérifier (faits internes/mesurés).",
  });

  // 4. AUTO-CRITIQUE — angles morts réels, pas des mots d'étiquette.
  const sansSource = probleme.faits.filter((f) => !f.source);
  if (sansSource.length > 0) autoCritique.push(`${sansSource.length} fait(s) sans source citable : ils doivent venir d'une mesure ou être marqués « à confirmer ».`);
  for (const c of contradictions) {
    autoCritique.push(`Contradiction non résolue : « ${c.sujet} · ${c.predicat} » vaut à la fois « ${c.objetA} » (confiance ${c.confianceA}) et « ${c.objetB} » (confiance ${c.confianceB}).`);
  }
  const faibles = conclusions.filter((c) => c.fait.confiance < 0.5);
  if (faibles.length > 0) autoCritique.push(`${faibles.length} conclusion(s) sous le seuil de confiance 0.5 — traitées comme hypothèses, pas comme des vérités.`);

  // 5bis. CONTRAINTES VÉRIFIÉES NUMÉRIQUEMENT quand c'est possible : on extrait
  // (opérateur, borne, unité) de la contrainte et on cherche un fait portant
  // la MÊME unité — sinon la contrainte devient une hypothèse à traduire.
  const hypotheses: Hypothese[] = [];
  interface Borne { op: "<=" | ">=" | "<" | ">"; valeur: number; unite: string }
  const extraireBorne = (contrainte: string): Borne | null => {
    const m = contrainte.match(/(<=|>=|<|>|≤|≥)\s*(\d+(?:[.,]\d+)?)\s*(.{0,12})$/);
    if (!m) return null;
    const op = m[1] === "≤" ? "<=" : m[1] === "≥" ? ">=" : (m[1] as Borne["op"]);
    return { op, valeur: Number(m[2]!.replace(",", ".")), unite: m[3]!.trim().toLowerCase() };
  };
  let contraintesCouvertes = 0;
  let contraintesViolées = 0;
  const contraintesTotal = (probleme.contraintes ?? []).length;
  for (const contrainte of probleme.contraintes ?? []) {
    const borne = extraireBorne(contrainte);
    if (!borne) {
      hypotheses.push({
        enonce: `La contrainte « ${contrainte} » est satisfaisable avec les faits actuels`,
        confiance: 0.3,
        verificationProposee: `Traduire « ${contrainte} » en fait mesurable (nombre + unité) puis relancer l'analyse.`,
      });
      continue;
    }
    const faitNumerique = probleme.faits.map((f) => `${f.sujet} ${f.predicat} ${f.objet}`)
      .find((t) => t.toLowerCase().includes(borne.unite) && borne.unite.length > 0);
    if (!faitNumerique) {
      hypotheses.push({
        enonce: `La contrainte « ${contrainte} » est satisfaisable (aucun fait avec l'unité « ${borne.unite} »)`,
        confiance: 0.25,
        verificationProposee: `Ajouter un fait mesuré avec l'unité « ${borne.unite} » pour trancher.`,
      });
      continue;
    }
    const valeur = faitNumerique.match(/(\d+(?:[.,]\d+)?)/g)?.map(Number) ?? [];
    const mesure = valeur.length > 0 ? valeur[valeur.length - 1]! : null;
    if (mesure === null) {
      hypotheses.push({ enonce: `La contrainte « ${contrainte} » est satisfaisable`, confiance: 0.3, verificationProposee: "Aucun nombre mesuré trouvé dans les faits — mesurer d'abord." });
      continue;
    }
    contraintesCouvertes += 1;
    const satisfait = borne.op === "<=" ? mesure <= borne.valeur : borne.op === ">=" ? mesure >= borne.valeur : borne.op === "<" ? mesure < borne.valeur : mesure > borne.valeur;
    if (satisfait) {
      autoCritique.push(`Contrainte « ${contrainte} » VÉRIFIÉE numériquement : mesuré ${mesure} ${borne.unite} vs borne ${borne.valeur}.`);
    } else {
      contraintesViolées += 1;
      autoCritique.push(`⚠️ Contrainte « ${contrainte} » VIOLÉE : mesuré ${mesure} ${borne.unite} vs borne ${borne.op} ${borne.valeur}.`);
    }
  }

  // 5. HYPOTHÈSES — pour chaque conclusion faible (les contraintes non
  // tranchées ont déjà été converties en hypothèses au 5bis).
  for (const c of faibles) {
    hypotheses.push({
      enonce: `${c.fait.sujet} · ${c.fait.predicat} · ${c.fait.objet} (confiance dérivée ${c.fait.confiance})`,
      confiance: c.fait.confiance,
      verificationProposee: `Re-dériver après avoir ajouté un fait indépendant et sourcé sur « ${c.fait.sujet} · ${c.fait.predicat} ».`,
    });
  }

  // 6. VERDICT pondéré — confiance des conclusions × couverture, pénalités réelles.
  const confianceConclusions = conclusions.length
    ? conclusions.reduce((a, c) => a + c.fait.confiance, 0) / conclusions.length
    : 0.3;
  const fiabiliteSources = scoresSources.length ? scoresSources.reduce((a, s) => a + s, 0) / scoresSources.length : 0.5;
  const couverture = contraintesTotal === 0 ? 1 : contraintesCouvertes / contraintesTotal;
  let confianceGlobale = (confianceConclusions * 0.6 + fiabiliteSources * 0.4) * couverture;
  if (contradictions.length > 0) confianceGlobale *= 0.7;
  if (contraintesViolées > 0) confianceGlobale *= 0.5;
  if (sansSource.length === probleme.faits.length && probleme.faits.length > 0) confianceGlobale *= 0.85;
  confianceGlobale = Math.max(0, Math.min(1, Math.round(confianceGlobale * 100) / 100));
  const verdict: AnalyseReflexive["verdict"] = confianceGlobale >= 0.7 ? "solide" : confianceGlobale >= 0.45 ? "à vérifier" : "incertain";
  etapes.push({
    titre: "Verdict",
    detail: `Confiance globale ${confianceGlobale} (conclusions ${(confianceConclusions).toFixed(2)} × sources ${fiabiliteSources.toFixed(2)} × couverture ${couverture.toFixed(2)}) → ${verdict}.`,
  });

  return {
    sousQuestions,
    conclusions: conclusions.map((c) => `${c.fait.sujet} · ${c.fait.predicat} · ${c.fait.objet} — confiance ${c.fait.confiance} (via ${c.derivation.length} fait(s))`),
    hypotheses,
    autoCritique,
    contradictions,
    confianceGlobale,
    verdict,
    etapes,
  };
}
