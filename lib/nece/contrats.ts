/**
 * NECE — Gen3ia NEuro-efficient Computing Engine — CONTRATS (v1).
 *
 * NECE est une couche TRANSVERSALE d'optimisation : elle pilote l'exécution
 * des capacités cognitives de GUNCA (qui reste l'unique cerveau) — quelles
 * unités activer, quels modules solliciter, quel niveau de calcul, quelles
 * opérations éviter, quand paralléliser, quand approfondir.
 * AUCUN doublon : les interfaces réutilisent les contrats GUNCA existants.
 *
 * Principes mesurables (transposition fonctionnelle du cerveau, jamais une
 * prétention d'équivalence biologique) : activité parcimonieuse, calcul
 * événementiel, prédiction vérifiable, inhibition réversible, allocation
 * dynamique, plasticité contrôlée.
 */

/** Niveau de traitement — toujours commencer par le moins coûteux compatible. */
export type NiveauTraitement = "LIGHT" | "STANDARD" | "DEEP";

/** Profil de ressources (Ultra Low → High Performance). */
export type ProfilRessources = "ultra-low" | "low" | "balanced" | "high-performance";

/** Types de tâches pilotées par NECE (mapping direct sur GUNCA). */
export type TacheCognitif =
  | "perception"
  | "encodage"
  | "fusion"
  | "recuperation"
  | "raisonnement"
  | "generation";

/** Résultat d'une tâche exécutée par NECE (qualité PRÉSERVÉE obligatoire). */
export interface ResultatNECE<T> {
  readonly valeur: T;
  readonly niveau: NiveauTraitement;
  readonly niveauInitial: NiveauTraitement;
  readonly monteesNiveau: number;
  readonly dureeMs: number;
  readonly operationsEvitees: number;
  readonly cacheUtilise: boolean;
  readonly predictionsVerifiees: number;
  readonly traçabilité: ReadonlyArray<string>;
}

/** Métriques d'exécution (indicateurs INDIRECTS : temps CPU, ops, RAM —
 *  jamais de joules prétendus sans instrument énergétique). */
export interface MesuresNECE {
  cpuUs: number;
  ramMB: number;
  operations: number;
  operationsEvitees: number;
  activationsInutileEvitees: number;
  communicationsEvenements: number;
  evenementsDedupliques: number;
  cacheTentatives: number;
  cacheHits: number;
  predictionsEmises: number;
  predictionsVerifieesCorrectes: number;
  predictionsRejettees: number;
  inhibitionsAppliquees: number;
  calculsConcurrentsFusionnes: number;
  erreurs: number;
  p50Ms: number;
  p95Ms: number;
}

export function mesuresVides(): MesuresNECE {
  return {
    cpuUs: 0, ramMB: 0, operations: 0, operationsEvitees: 0,
    activationsInutileEvitees: 0, communicationsEvenements: 0, evenementsDedupliques: 0,
    cacheTentatives: 0, cacheHits: 0, predictionsEmises: 0, predictionsVerifieesCorrectes: 0,
    predictionsRejettees: 0, inhibitionsAppliquees: 0, calculsConcurrentsFusionnes: 0,
    erreurs: 0, p50Ms: 0, p95Ms: 0,
  };
}

/** Centile simple (utilisé pour P50/P95 réels). */
export function centile(valeurs: ReadonlyArray<number>, p: number): number {
  if (valeurs.length === 0) return 0;
  const trie = [...valeurs].sort((a, b) => a - b);
  return trie[Math.min(trie.length - 1, Math.floor((trie.length * p) / 100))] ?? 0;
}
