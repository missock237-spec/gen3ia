/**
 * CONSOLIDATION SPACÉE — axe Apprentissage de l'audit (5/10).
 *
 * UN SAVOIR APPRIS UNE FOIS S'EFFACE sous l'interférence ; un savoir
 * RAPPELÉ se renforce (effet de répétition espacée). Le cortex langagier
 * porte des poids d'usage par paire : chaque RAPPEL VOLONTAIRE renforce la
 * paire — la consolidation est donc un entraînement actif de rappel, PAS
 * une réécriture de données :
 *
 *   consolider(cortex, paires, {cycles}) — pour chaque cycle : rappeler
 *   chaque paire (question → réponse attendue), mesurer le rappel correct,
 *   compter le renforcement réel (poidsUsage avant/après via exporterEtat).
 *
 * HONNÊTETÉ : le module RAPPORE le taux de rappel et le renforcement
 * mesuré — il ne prétend rien modifier d'autre.
 */

import type { CortexLangagierGen3 } from "../generation/language";
/** Paire d'apprentissage (miroir de l'API cortex — import cycle interdit). */
interface PaireLangage { motif: string; reponse: string; theme?: string }

/** Résultat d'un cycle de consolidation (mesures réelles). */
export interface CycleConsolidation {
  /** Paires rappelées correctement à ce cycle. */
  rappelsCorrects: number;
  /** Paires testées. */
  total: number;
  /** Poids d'usage MOYEN des paires consolidées (mesuré via exporterEtat). */
  poidsMoyen: number;
}

/** Résultat complet de la consolidation. */
export interface ResultatConsolidation {
  cycles: CycleConsolidation[];
  /** Précision de rappel du dernier cycle (0..1). */
  precisionFinale: number;
  /** Renforcement total mesuré (poids final − poids initial, moyenne). */
  renforcement: number;
}

/** Poids d'usage moyen des clés des paires données (mesure via exporterEtat). */
function poidsMoyen(cortex: CortexLangagierGen3, paires: readonly PaireLangage[]): number {
  const etat = cortex.exporterEtat();
  const poids = paires.map((p) => etat.poidsUsage[cortex.cleDeMotif(p.motif)] ?? 1);
  if (poids.length === 0) return 1;
  return Math.round((poids.reduce((a, b) => a + b, 0) / poids.length) * 1000) / 1000;
}

/**
 * CONSOLIDE par rappel espacé : chaque cycle rappelle toutes les paires
 * (question → la réponse du cortex doit matcher la réponse enseignée) —
 * le rappel renforce les poids d'usage (mécanisme réel du cortex).
 */
export function consolider(
  cortex: CortexLangagierGen3,
  paires: readonly PaireLangage[],
  options?: { cycles?: number },
): ResultatConsolidation {
  const cycles = options?.cycles ?? 3;
  const avant = poidsMoyen(cortex, paires);
  const mesure: CycleConsolidation[] = [];
  for (let c = 0; c < cycles; c++) {
    let corrects = 0;
    for (const paire of paires) {
      const reponse = cortex.repondre(paire.motif);
      if (reponse && normaliser(reponse.texte) === normaliser(paire.reponse)) corrects += 1;
    }
    mesure.push({ rappelsCorrects: corrects, total: paires.length, poidsMoyen: poidsMoyen(cortex, paires) });
  }
  const apres = poidsMoyen(cortex, paires);
  return {
    cycles: mesure,
    precisionFinale: mesure.length > 0 ? mesure[mesure.length - 1].rappelsCorrects / Math.max(1, paires.length) : 0,
    renforcement: Math.round((apres - avant) * 1000) / 1000,
  };
}

/** Normalisation de comparaison (accents, casse, espaces). */
function normaliser(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}
