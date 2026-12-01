import "server-only";

/**
 * G-AKAE — INDICATEURS D'OBSERVABILITÉ (mission §16).
 *
 * Les 14 indicateurs exigés, calculés UNIQUEMENT depuis les artefacts
 * réels (mémoire de connaissances, historique d'expériences, rapports de
 * cycles, mesures de ressources). AUCUNE statistique artificielle : une
 * donnée absente vaut 0 et la valeur -1 signale « non encore mesurable ».
 */

import type { MemoireConnaissances } from "../knowledge/memoire-connaissances";
import type { Experience } from "../types";
import { mesurerRessources, LIMITE_RAM_MO } from "../resources/controleur-ressources";
import { distributionStatuts } from "../discovery/validation/statuts";

export interface IndicateursGakae {
  /** 1. Questions générées (objectifs de curiosité poussés au planificateur). */
  readonly questionsGenerees: number;
  /** 2. Hypothèses produites (catégorie HYPOTHESIS en mémoire). */
  readonly hypothesesProduites: number;
  /** 3. Expériences exécutées (historique réel). */
  readonly experiencesExecutees: number;
  /** 4. Expériences réussies (conclusion confirmée). */
  readonly experiencesReussies: number;
  /** 5. Hypothèses réfutées (conclusion réfutée ou statut rejected). */
  readonly hypothesesRefutees: number;
  /** 6. Découvertes validées (CONFIRMED + MATHEMATICAL). */
  readonly decouvertesValidees: number;
  /** 7. Connaissances consolidées (avec historique de version). */
  readonly connaissancesConsolidees: number;
  /** 8. Contradictions détectées (traces DERIVED du comparateur). */
  readonly contradictionsDetectees: number;
  /** 9. Erreurs de prédiction (moyenne des écarts mesurés |écart|). */
  readonly erreursPrediction: number;
  /** 10. Taux de reproductibilité (expériences rejouées identiques). */
  readonly tauxReproductibilite: number;
  /** 11. Temps moyen de validation (rapports de cycles du module validation). */
  readonly tempsMoyenValidationMs: number;
  /** 12. RAM utilisée / limite (Mo). */
  readonly ramMo: number;
  readonly ramLimiteMo: number;
  /** 13. CPU consommé par les cycles (somme des durées réelles). */
  readonly cpuCyclesMs: number;
  /** 14. Tâches en attente / suspendues (file + registre de reprise). */
  readonly tachesEnAttente: number;
  readonly tachesSuspendues: number;
  /** Distribution des 7 statuts de validation (transparence). */
  readonly statuts: ReturnType<typeof distributionStatuts>;
}

export function calculerIndicateurs(params: {
  memoire: MemoireConnaissances;
  experiences: readonly Experience[];
  rapportsCycles: ReadonlyArray<{ modulesExecutes?: ReadonlyArray<{ moduleId: string; dureeMs: number }>; fileRestante?: number; ramMo?: number; dureeMs?: number }>;
  fileRestante: number;
  tachesSuspendues: number;
}): IndicateursGakae {
  const { memoire, experiences, rapportsCycles, fileRestante, tachesSuspendues } = params;
  const toutes = memoire.lister({ inclureRejetees: true });
  const terminees = experiences.filter((e) => e.statut === "terminee");
  const reproductibles = terminees.filter((e) => e.rapport?.reproductible === true);
  const validations = rapportsCycles.flatMap((r) => r.modulesExecutes ?? []).filter((m) => m.moduleId === "validation");
  const cpuCyclesMs = rapportsCycles.reduce((s, r) => s + (r.dureeMs ?? 0), 0);
  const mesure = mesurerRessources();
  return {
    questionsGenerees: countProduites(rapportsCycles, "curiosite"),
    hypothesesProduites: toutes.filter((c) => c.categorie === "HYPOTHESIS").length,
    experiencesExecutees: experiences.length,
    experiencesReussies: terminees.filter((e) => e.rapport?.conclusion === "confirmee").length,
    hypothesesRefutees: toutes.filter((c) => c.categorie === "REJECTED").length,
    decouvertesValidees: toutes.filter((c) => c.categorie === "CONFIRMED" || c.categorie === "MATHEMATICAL").length,
    connaissancesConsolidees: toutes.filter((c) => c.historiqueVersions.length > 0).length,
    contradictionsDetectees: toutes.filter((c) => c.methode === "comparateur-hypotheses").length,
    erreursPrediction: terminees.length > 0 ? Math.round((terminees.reduce((s, e) => s + Math.abs(e.rapport?.ecartMesure ?? 0), 0) / terminees.length) * 1000) / 1000 : 0,
    tauxReproductibilite: terminees.length > 0 ? Math.round((reproductibles.length / terminees.length) * 1000) / 1000 : 0,
    tempsMoyenValidationMs: validations.length > 0 ? Math.round(validations.reduce((s, m) => s + m.dureeMs, 0) / validations.length) : -1,
    ramMo: mesure.ramUtiliseeMo,
    ramLimiteMo: LIMITE_RAM_MO,
    cpuCyclesMs,
    tachesEnAttente: fileRestante,
    tachesSuspendues,
    statuts: distributionStatuts(toutes),
  };
}

/** Les rapports stockent produites en string[] (JSONL) — lit le champ réel. */
function countProduites(rapportsCycles: ReadonlyArray<Record<string, unknown>>, moduleId: string): number {
  return rapportsCycles
    .flatMap((r) => (r.modulesExecutes as ReadonlyArray<{ moduleId: string; produites?: readonly string[] }> | undefined) ?? [])
    .filter((m) => m.moduleId === moduleId)
    .reduce((s, m) => s + (m.produites?.length ?? 0), 0);
}
