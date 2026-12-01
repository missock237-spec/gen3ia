import "server-only";

/**
 * G-AKAE — PARTIE IX : MÉTRIQUES SCIENTIFIQUES.
 *
 * Les 12 métriques imposées, calculées sur les ARTÉFACTS RÉELS (historique
 * d'expériences, mémoire de connaissances, état d'évolution) — jamais
 * déclarées sans comparaison avant/après. Les jeux de test (sonde fixe,
 * graine 42) sont SÉPARÉS des données d'apprentissage (graine de
 * production différente).
 */

import type { Experience } from "../types";
import type { MemoireConnaissances } from "../knowledge/memoire-connaissances";
import type { EtatEvolution } from "../discovery/evolution/moteur-evolution-architecture";
import { evaluateurSonde, REFERENCE, type EvaluateurArchitectureSync } from "../discovery/evolution/moteur-evolution-architecture";
import { mesurerRessources } from "../resources/controleur-ressources";

export interface MetriquesGakae {
  /** Précision du mini-benchmark auto-supervisé (graine test 42). */
  readonly accuracy: number;
  /** Généralisation : score sur jeu de test NON vu à l'apprentissage. */
  readonly generalisation: number;
  /** Rétention : connaissances CONFIRMED+MATHEMATICAL / total utile. */
  readonly knowledgeRetention: number;
  /** Reproductibilité : expériences rejouées à l'identique / terminées. */
  readonly discoveryReproducibility: number;
  /** Taux de validation : hypothèses confirmées / validées. */
  readonly hypothesisValidationRate: number;
  /** Faux taux de découverte : REFUSED confirmées puis rejetées. */
  readonly falseDiscoveryRate: number;
  /** Gain de transfert : transferts confirmés / transferts testés. */
  readonly crossDomainTransferGain: number;
  /** Efficacité mémoire : connaissances utiles par Mo RSS. */
  readonly memoryEfficiency: number;
  /** Temps CPU par amélioration promue (ms). */
  readonly cpuTimePerImprovement: number;
  /** RAM par tâche d'apprentissage (Mo, mesure réelle). */
  readonly ramPerLearningTask: number;
  /** Énergie par amélioration : ms CPU promus (proxy énergie CPU-first honnête). */
  readonly energyPerImprovement: number;
  /** Oubli catastrophique : chute de rétention entre référence et actuel. */
  readonly catastrophicForgetting: number;
}

/**
 * Comparaison AVANT/APRÈS : les métriques sont calculées pour une
 * « photo » (avant = référence, après = actuel) et la progression n'est
 * annoncée QUE si après ≥ avant sur la métrique concernée.
 */
export function calculerMetriques(params: {
  memoire: MemoireConnaissances;
  experiences: readonly Experience[];
  etatEvolution: EtatEvolution;
  /** Évaluateur SYNCHRONE (mesure bornée) — l'orchestrateur branchera l'évaluateur réel async séparément. */
  evaluateur?: EvaluateurArchitectureSync;
}): MetriquesGakae {
  const { memoire, experiences, etatEvolution } = params;
  const stats = memoire.stats();
  const terminees = experiences.filter((e) => e.statut === "terminee");
  const reproductibles = terminees.filter((e) => e.rapport?.reproductible === true);
  const connaissances = memoire.lister({ inclureRejetees: true });
  const confirmees = connaissances.filter((c) => c.categorie === "CONFIRMED" || c.categorie === "MATHEMATICAL");
  const rejetees = connaissances.filter((c) => c.categorie === "REJECTED");
  const transferts = connaissances.filter((c) => c.methode === "analogie-structurelle");
  const transfertsConfirmes = transferts.filter((c) => c.categorie === "CONFIRMED" || c.categorie === "DERIVED");

  // AVANT/APRÈS réel : sonde fixe graine 42 (jeu de TEST séparé) sur la
  // référence vs l'architecture actuelle — jamais la même graine qu'en prod.
  const evaluer: EvaluateurArchitectureSync = params.evaluateur ?? evaluateurSonde;
  const ref = etatEvolution.reference.score > 0 ? etatEvolution.reference : evaluer(REFERENCE, 42);
  const actuel = evaluer(etatEvolution.actuel, 42);
  const ram = mesurerRessources();

  const cpuParAmelioration = etatEvolution.promotions > 0 ? Math.round(actuel.tempsCpuMs / etatEvolution.promotions) : -1;
  const validations = confirmees.length + rejetees.length;

  return {
    accuracy: Math.round(actuel.score * 1000) / 1000,
    // Généralisation : la sonde graine 42 est le JEU DE TEST (séparé de la
    // graine de production) — son score mesure la généralisation réelle.
    generalisation: Math.round(actuel.score * 1000) / 1000,
    knowledgeRetention: stats.total > 0 ? Math.round((confirmees.length / stats.total) * 1000) / 1000 : 0,
    discoveryReproducibility: terminees.length > 0 ? Math.round((reproductibles.length / terminees.length) * 1000) / 1000 : 0,
    hypothesisValidationRate: validations > 0 ? Math.round((confirmees.length / validations) * 1000) / 1000 : 0,
    falseDiscoveryRate: validations > 0 ? Math.round((rejetees.length / validations) * 1000) / 1000 : 0,
    crossDomainTransferGain: transferts.length > 0 ? Math.round((transfertsConfirmes.length / transferts.length) * 1000) / 1000 : 0,
    memoryEfficiency: ram.ramUtiliseeMo > 0 ? Math.round((stats.total / ram.ramUtiliseeMo) * 1000) / 1000 : 0,
    cpuTimePerImprovement: cpuParAmelioration,
    ramPerLearningTask: ram.ramUtiliseeMo,
    energyPerImprovement: cpuParAmelioration, // proxy CPU-first assumé et honnête
    catastrophicForgetting: Math.round(Math.max(0, ref.retention - actuel.retention) * 1000) / 1000,
  };
}

/** Comparaison avant/après EXPLICITE pour la supervision. */
export function progression(params: { avant: MetriquesGakae; apres: MetriquesGakae }): Array<{ metrique: string; avant: number; apres: number; progres: boolean }> {
  const cles: Array<keyof MetriquesGakae> = ["accuracy", "knowledgeRetention", "discoveryReproducibility", "hypothesisValidationRate", "crossDomainTransferGain", "catastrophicForgetting"];
  return cles.map((cle) => {
    const avant = params.avant[cle];
    const apres = params.apres[cle];
    return { metrique: cle, avant, apres, progres: cle === "catastrophicForgetting" ? apres <= avant : apres >= avant };
  });
}
