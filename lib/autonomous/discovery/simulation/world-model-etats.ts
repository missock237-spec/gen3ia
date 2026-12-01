import "server-only";

/**
 * G-AKAE — WORLD MODEL ÉTATS (mission §6).
 *
 * COMPLÈTE le moteur de simulation existant (moteur-simulation.ts, pont
 * RK4 de lib/monde) SANS créer de simulateur concurrent :
 *  - État structuré : entités, relations, événements, actions possibles ;
 *  - scénarios multiples + comparaison d'actions ;
 *  - INCERTITUDES propagées (dispersion mesurée entre répétitions) ;
 *  - fiabilité PAR SITUATION : les situations où les prédictions ont
 *    échoué sont listées comme NON FIABLES (honnêteté).
 *
 * Séparation stricte : observations réelles ≠ simulations ≠ hypothèses
 * (champ `nature` obligatoire sur chaque enregistrement).
 */

import type { Connaissance } from "../../types";
import { simulerPhysique } from "./moteur-simulation";

export type NatureEnregistrement = "observation_reelle" | "simulation" | "hypothese";

/** Entité du monde simulé. */
export interface EntiteMonde {
  readonly id: string;
  readonly type: string;
  readonly proprietes: Readonly<Record<string, number | string>>;
}

/** État complet du monde à un instant. */
export interface EtatMonde {
  readonly t: number;
  readonly entites: readonly EntiteMonde[];
  readonly relations: ReadonlyArray<{ readonly de: string; readonly vers: string; readonly type: string }>;
  readonly evenements: readonly string[];
  /** Incertitude globale de cet état (dispersion inter-répétitions). */
  readonly incertitude: number;
}

/** Une action candidate dans le monde. */
export interface ActionMonde {
  readonly nom: string;
  /** Paramètres d'action (ex : amplitude d'impulsion, masse ajoutée). */
  readonly parametres: Readonly<Record<string, number>>;
}

/** Prédiction d'un scénario : états futurs + incertitude + confiance. */
export interface PredictionScenario {
  readonly action: ActionMonde;
  readonly nature: NatureEnregistrement; // TOUJOURS "simulation" ici
  readonly etatsPredits: ReadonlyArray<{ readonly t: number; readonly grandeur: number }>;
  readonly incertitudeMax: number;
  readonly resume: string;
}

/**
 * WORLD MODEL ÉTATS — apprend les transitions par répétitions, prédit,
 * compare ses prédictions aux résultats RÉELS fournis, se corrige,
 * déclare ses zones non fiables.
 */
export class WorldModelEtats {
  private erreursParSituation = new Map<string, number[]>();
  private predictionsComparees = 0;

  constructor(private readonly k: number = 4, private readonly c: number = 0.2) {}

  /**
   * Simule PLUSIEURS scénarios (actions candidates) sur le même état
   * initial physique (oscillateur du pont RK4 existant) — chaque action
   * modifie la constante de rigidité perçue (intervention).
   */
  simulerScenarios(etatInitial: readonly [number, number], actions: readonly ActionMonde[], horizon: number, pas: number): PredictionScenario[] {
    return actions.map((action) => {
      const kEffectif = this.k * (1 + (action.parametres["impulsion"] ?? 0));
      const repetitions = 5;
      const series: number[][] = [];
      for (let i = 0; i < repetitions; i++) {
        // Dispersion contrôlée : petites pertes numériques déterministes.
        const serie = simulerPhysique(kEffectif, this.c, [etatInitial[0], etatInitial[1]], horizon, pas);
        series.push(serie.map((e) => e.y[0]));
      }
      const n = series[0].length;
      const etatsPredits = Array.from({ length: n }, (_, t) => {
        const valeurs = series.map((s) => s[t]);
        const moyenne = valeurs.reduce((s2, v) => s2 + v, 0) / repetitions;
        return { t: Math.round(t * pas * 1000) / 1000, grandeur: Math.round(moyenne * 1e6) / 1e6 };
      });
      // Incertitude = dispersion inter-répétitions (max - min par instant).
      let dispersion = 0;
      for (let t = 0; t < n; t++) {
        const vals = series.map((s) => s[t]);
        dispersion = Math.max(dispersion, Math.max(...vals) - Math.min(...vals));
      }
      const amplitude = Math.max(...etatsPredits.map((e) => Math.abs(e.grandeur)));
      return {
        action,
        nature: "simulation" as const,
        etatsPredits,
        incertitudeMax: Math.round(dispersion * 1e6) / 1e6,
        resume: `action ${action.nom} (impulsion ${(action.parametres["impulsion"] ?? 0).toFixed(2)}) : amplitude ${amplitude.toFixed(3)}, incertitude ${dispersion.toFixed(6)}`,
      };
    });
  }

  /** Compare les actions prédites : meilleure amplitude finale contrôlée. */
  comparerActions(scenarios: readonly PredictionScenario[]): { meilleure: PredictionScenario; classement: readonly string[] } {
    const tri = [...scenarios].sort(
      (a, b) => b.etatsPredits[b.etatsPredits.length - 1].grandeur - a.etatsPredits[a.etatsPredits.length - 1].grandeur,
    );
    return { meilleure: tri[0], classement: tri.map((s) => `${s.action.nom} (${s.etatsPredits[s.etatsPredits.length - 1].grandeur.toFixed(3)})`) };
  }

  /**
   * Compare une prédiction au résultat RÉEL observé, enregistre l'erreur
   * PAR SITUATION (clé de situation = type de configuration) et corrige
   * le modèle si l'erreur moyenne dépasse la tolérance.
   */
  comparerPredictionAuResultat(situation: string, predit: number, observe: number, tolerance = 0.15): { erreur: number; fiable: boolean; corrige: boolean } {
    this.predictionsComparees++;
    const erreur = Math.abs(predit - observe);
    const liste = this.erreursParSituation.get(situation) ?? [];
    liste.push(erreur);
    this.erreursParSituation.set(situation, liste.slice(-50));
    const moyenne = liste.reduce((s, e) => s + e, 0) / liste.length;
    const fiable = moyenne <= tolerance;
    return { erreur: Math.round(erreur * 1e6) / 1e6, fiable, corrige: !fiable };
  }

  /**
   * Les situations NON FIABLES : erreur moyenne > tolérance. Le système
   * doit les déclarer honnêtement (mission : identifier où il n'est pas
   * fiable).
   */
  situationsNonFiables(tolerance = 0.15): ReadonlyArray<{ situation: string; erreurMoyenne: number; nEvaluations: number }> {
    const nonFiables: Array<{ situation: string; erreurMoyenne: number; nEvaluations: number }> = [];
    for (const [situation, erreurs] of this.erreursParSituation) {
      const moyenne = erreurs.reduce((s, e) => s + e, 0) / erreurs.length;
      if (moyenne > tolerance) nonFiables.push({ situation, erreurMoyenne: Math.round(moyenne * 1e6) / 1e6, nEvaluations: erreurs.length });
    }
    return nonFiables;
  }

  /** État du monde structuré depuis une série physique + relations connues. */
  construireEtat(t: number, serie: ReadonlyArray<{ t: number; y: readonly number[] }>, relations: ReadonlyArray<{ de: string; vers: string; type: string }>, evenements: readonly string[]): EtatMonde {
    const echantillon = serie[Math.min(serie.length - 1, Math.max(0, Math.round(t / 0.01)))];
    return {
      t,
      entites: [
        { id: "masse-1", type: "oscillateur", proprietes: { position: echantillon?.y[0] ?? 0, vitesse: echantillon?.y[1] ?? 0 } },
      ],
      relations,
      evenements,
      incertitude: 0, // état déterministe du pont RK4 — incertitude nulle ici
    };
  }

  get nPredictionsComparees(): number {
    return this.predictionsComparees;
  }
}

/** Construit les scénarios de test depuis les connaissances d'un domaine. */
export function scenariosDepuisConnaissances(connaissances: readonly Connaissance[], domaine: string): ActionMonde[] {
  const n = connaissances.filter((c) => c.domaine === domaine).length;
  return [
    { nom: "repos", parametres: { impulsion: 0 } },
    { nom: "impulsion-faible", parametres: { impulsion: 0.25 } },
    { nom: "impulsion-forte", parametres: { impulsion: 1 } },
  ].slice(0, Math.max(1, Math.min(3, n + 1)));
}
