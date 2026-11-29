/**
 * INTÉGRATION AU MOTEUR — le générateur par construction branché dans la
 * cascade de composition du NeuralEngine (P0-1 de l'audit).
 *
 * Position dans la cascade du moteur (generate / generateStream / flux éco) :
 * APRÈS les organes de RAPPEL (pilotage, connaissances, mémoire utilisateur,
 * compartiments, corpus prioritaire, mémoire dev-web) et AVANT le pont
 * vocation / le repli décodeur :
 *   rappel verbatim d'abord, CONSTRUCTION ensuite, repli générique enfin.
 *
 * CONTRAT :
 *  · la construction ne répond QUE si le graphe de concepts (extrait du
 *    corpus vivant du cortex) couvre la requête — sinon null et la cascade
 *    continue exactement comme avant ;
 *  · chaque réponse porte sa JUSTIFICATION complète (nœuds du graphe, faits,
 *    sous-buts du tableau noir, décomposition d'énergie, corrections de
 *    surface, garantie de vocabulaire fermé) — télémétrie honnête ;
 *  · CACHE : l'appelant (moteur) réutilise LA MÊME référence de tableau de
 *    paires tant que la version du corpus ne change pas — la façade met en
 *    cache son extraction par référence (WeakMap) : enseigner une paire
 *    recharge le graphe, rien d'autre.
 *
 * AUCUNE dépendance vers lib/neural/engine.ts (le moteur importe l'adaptateur
 * — jamais l'inverse).
 */

import type { PaireCorpus } from "./extraction-construction";
import { construireReponse, type ConfigConstruction, type JustificationConstruction } from "./facade-construction";

/** Résultat de composition par construction (avant mappage moteur). */
export interface CompositionConstruction {
  texte: string;
  /** Justification complète — télémétrie du moteur (raw.construction). */
  justification: JustificationConstruction;
  /** Nombre de candidates évaluées (dont VSA après raffinement). */
  candidats: number;
  /** Latence réelle de la construction (ms). */
  latenceMs: number;
  /** La boucle de créativité VSA a-t-elle été activée ? */
  raffinageVSA: { activee: boolean; propositions: number };
  /** L'entité du graphe identifiée (traçabilité). */
  entite: string;
  /** AXE ÉNERGIE — comptes réels de l'évaluation adaptative. */
  energieEvaluees?: number;
  energieEvitees?: number;
  sortieAnticipee?: boolean;
}

/**
 * TENTE une composition par construction pour le message du tour.
 * Retourne null si la mémoire ne couvre pas (la cascade du moteur poursuit).
 */
export function composerDepuisConstruction(entree: {
  message: string;
  paires: readonly PaireCorpus[];
  contexte?: readonly string[];
  /** P0-2 — faits RÉCUPÉRÉS de la mémoire hiérarchisée (statuts conservés),
   *  injectés dans le graphe du planificateur : une connaissance enregistrée
   *  mais jamais récupérée n'est pas une mémoire intégrée. */
  faitsMemorises?: ReadonlyArray<{ sujet: string; relation: string; cible: string; statut?: string }>;
  config?: ConfigConstruction;
}): CompositionConstruction | null {
  if (entree.paires.length === 0) return null;
  const resultat = construireReponse(entree.message, entree.paires, {
    config: entree.config,
    contexte: entree.contexte,
    faitsMemorises: entree.faitsMemorises,
  });
  if (!resultat) return null; // rejeté par le vérificateur de sortie (ÉTAPE F) — cascade continue
  if (!resultat.construite || !resultat.justification) return null;
  return {
    texte: resultat.texte,
    justification: resultat.justification,
    candidats: resultat.candidats,
    latenceMs: resultat.latenceMs,
    raffinageVSA: resultat.raffinageVSA,
    entite: resultat.plan.entite ?? "",
    energieEvaluees: resultat.energieEvaluees,
    energieEvitees: resultat.energieEvitees,
    sortieAnticipee: resultat.sortieAnticipee,
  };
}
