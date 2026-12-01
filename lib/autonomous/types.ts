import "server-only";

/**
 * G-AKAE — TYPES FONDAMENTAUX (Partie V de la mission).
 *
 * Chaque connaissance conserve : ID, domaine, contenu, type, provenance,
 * méthode de découverte, preuves, confiance, relations, version, dates,
 * limites. Les 9 catégories imposées sont exhaustives ci-dessous.
 * RÈGLE : une HYPOTHESIS n'est JAMAIS fusionnée automatiquement avec une
 * connaissance CONFIRMED ; les rejets et les anciennes versions sont gardés.
 */

/** Catégories de connaissances imposées par la mission (Partie V). */
export const CATEGORIES_CONNAISSANCE = [
  "OBSERVATION",
  "SYNTHETIC",
  "HYPOTHESIS",
  "EXPERIMENTAL",
  "DERIVED",
  "MATHEMATICAL",
  "CONFIRMED",
  "REJECTED",
  "SUPERSEDED",
] as const;
export type CategorieConnaissance = (typeof CATEGORIES_CONNAISSANCE)[number];

/** Niveau de preuve — classifie TOUTE découverte (Module 6). */
export type NiveauPreuve =
  | "conjecture" // non démontrée — reste une conjecture
  | "verifie_exemple" // vérifiée sur des exemples seulement
  | "verifie_experiment" // validée par expérience reproductible
  | "demo_formelle"; // démonstration formelle (SymPy / preuve)

/** Une preuve attachée à une connaissance. */
export interface PreuveConnaissance {
  /** Nature : logique | mathematique | experimentale | causale | temporelle | contre_exemple | confirmation_independante. */
  readonly nature: string;
  /** Description humaine lisible. */
  readonly description: string;
  /** Référence machine : id d'expérience, appel SymPy, hash d'observation… */
  readonly reference: string;
  readonly date: string;
}

/** Enregistrement de connaissance complet (Partie V). */
export interface Connaissance {
  readonly id: string;
  readonly domaine: string;
  readonly contenu: string;
  readonly categorie: CategorieConnaissance;
  /** D'où vient cette connaissance (hf | kaggle | interne | utilisateur | simulation | experience | sympy | transfert). */
  readonly provenance: string;
  /** Méthode de découverte (ex : "masked_prediction", "experience-A/B", "sympy-simplify"). */
  readonly methode: string;
  readonly preuves: readonly PreuveConnaissance[];
  /** Confiance calibrée [0,1] — fournie par le validateur, jamais inventée. */
  readonly confiance: number;
  readonly relations: ReadonlyArray<{ readonly cible: string; readonly type: string }>;
  readonly version: number;
  readonly creeLe: string;
  readonly valideLe: string | null;
  readonly limites: readonly string[];
  /** Anciennes versions conservées (jamais écrasées). */
  readonly historiqueVersions: Array<{
    readonly version: number;
    readonly contenu: string;
    readonly date: string;
  }>;
}

/** Objectif d'apprentissage produit par le moteur de curiosité (Module 1). */
export interface ObjectifApprentissage {
  readonly id: string;
  readonly titre: string;
  readonly question: string;
  readonly domaine: string;
  /** Score adaptatif décomposé (tous dans [0,1], coût et risque inversés). */
  readonly score: {
    readonly incertitude: number;
    readonly nouveaute: number;
    readonly valeurInformative: number;
    readonly potentialGeneralisation: number;
    readonly coutCalcul: number; // 0 = gratuit, 1 = très cher
    readonly risque: number; // 0 = sûr, 1 = risqué
    readonly total: number;
  };
  readonly statut: "nouveau" | "planifie" | "en_cours" | "traite" | "abandonne";
  readonly creeLe: string;
}

/** Hypothèse produite par le moteur d'hypothèses (Module 2). */
export interface Hypothese {
  readonly id: string;
  readonly origine: string; // id de l'objectif / connaissance source
  readonly domaine: string;
  readonly formulation: string;
  /** Variables pertinentes identifiées. */
  readonly variables: readonly string[];
  /** Prédictions vérifiables (une prédiction = condition → résultat attendu). */
  readonly predictions: readonly string[];
  /** Conditions de réfutation explicites. */
  readonly criteresRefutation: readonly string[];
  /** Hypothèses concurrentes rattachées (même question, autre formulation). */
  readonly rivales: readonly string[];
  /** Connaissances nécessaires pour vérifier. */
  readonly connaissancesRequises: readonly string[];
  readonly statut: "proposee" | "en_test" | "confirmee" | "refutee" | "inconclusive";
  readonly creeLe: string;
}

/** Expérience conçue par le moteur d'expérimentation (Module 3). */
export interface Experience {
  readonly id: string;
  readonly hypotheseId: string;
  readonly protocole: string;
  /** Graine déterministe — même graine + mêmes paramètres = mêmes résultats. */
  readonly graine: number;
  readonly configurations: ReadonlyArray<Record<string, number | string>>;
  readonly variableIndep: string;
  readonly variableDep: string;
  readonly budgetMs: number;
  readonly statut: "concue" | "en_cours" | "terminee" | "echec" | "annulee";
  readonly essais: readonly EssaiExperience[];
  readonly rapport: RapportExperience | null;
  readonly creeLe: string;
}

/** Un essai exécuté d'une expérience. */
export interface EssaiExperience {
  readonly config: Readonly<Record<string, number | string>>;
  readonly resultat: number;
  readonly dureeMs: number;
  readonly trace: string;
}

/** Rapport reproductible d'une expérience terminée. */
export interface RapportExperience {
  readonly experienceId: string;
  readonly graine: number;
  readonly nEssais: number;
  readonly conclusion: "confirmee" | "refutee" | "inconclusive";
  readonly ecartMesure: number;
  readonly seuilDecision: number;
  readonly preuve: string;
  readonly reproductible: boolean;
}

/** Contrat ModuleAgent (Partie IV) — tout module G-AKAE l'implémente. */
export interface ModuleAgent {
  readonly id: string;
  readonly nom: string;
  /** Un cycle de travail du module — doit être bref et borné (CPU-first). */
  executerCycle(budget: BudgetRessources): Promise<RapportModule>;
}

/** Rapport honnête rendu après chaque cycle de module. */
export interface RapportModule {
  readonly moduleId: string;
  readonly cycle: number;
  readonly actions: readonly string[];
  readonly produites: readonly string[]; // ids d'objets créés (objectifs, hypothèses…)
  readonly erreurs: readonly string[];
  readonly dureeMs: number;
}

/** Budget de ressources alloué à un cycle (Module 10, CPU-first). */
export interface BudgetRessources {
  /** Temps CPU maximal du cycle en ms. */
  readonly ms: number;
  /** Mémoire maximale en Mo (l'environnement impose 2 Go au total). */
  readonly memMo: number;
  /** Nombre maximal d'opérations lourdes (essais, entraînements…). */
  readonly operations: number;
}

export const BUDGET_DEFAUT: BudgetRessources = { ms: 5_000, memMo: 256, operations: 32 };
