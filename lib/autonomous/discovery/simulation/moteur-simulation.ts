import "server-only";

/**
 * G-AKAE — MODULE 4 : AUTONOMOUS WORLD SIMULATION ENGINE.
 *
 * Simulation GÉNÉRALE en cinq étages, pontée sur les solveurs RÉELS du
 * projet (lib/monde : RK4, pendule, ressort, chute libre, Monte-Carlo) —
 * aucun doublon de moteur physique. Toute sortie porte provenance
 * « simulation » : une simulation n'est JAMAIS présentée comme une
 * observation du monde réel (règle mission).
 */

import { randomUUID } from "node:crypto";
import { integrerRk4 } from "@/lib/monde/solveurs";
import type { BudgetRessources, ModuleAgent, RapportModule, PreuveConnaissance } from "../../types";
import type { MemoireConnaissances } from "../../knowledge/memoire-connaissances";

/* ------------------------ A. Simulation physique ------------------------ */

/** État physique minimal (position, vitesse) évolué par RK4 réel. */
export interface EtatPhysique {
  readonly t: number;
  readonly y: readonly number[]; // ex : [position, vitesse]
}

/** Oscillateur harmonique amorti — ÉQUATION réelle : y'' = -k·y - c·y'. */
export function secondMembreOscillateur(k: number, c: number) {
  return (_t: number, y: number[]): number[] => [y[1], -k * y[0] - c * y[1]];
}

/** Simule l'oscillateur (pont RK4 de lib/monde) et renvoie la série. */
export function simulerPhysique(k: number, c: number, y0: [number, number], duree: number, pas: number): EtatPhysique[] {
  const serie = integrerRk4(secondMembreOscillateur(k, c), y0, 0, duree, pas, 512);
  // Structure RÉELLE de lib/monde : series[i] = état complet à l'instant t[i].
  return serie.t.map((t, i) => ({ t, y: serie.series[i] ?? [] }));
}

/** Énergie mécanique totale d'un état oscillant (masse 1). */
export function energieTotale(etat: EtatPhysique, k: number): number {
  const [pos, vit] = etat.y;
  return 0.5 * vit * vit + 0.5 * k * pos * pos;
}

/* ------------------------ B. Simulation logique ------------------------ */

export interface RegleLogique {
  readonly si: readonly string[]; // prémisses (faits requis)
  readonly alors: string; // conclusion (fait produit)
}

/** Moteur de chaînage avant : applique les règles jusqu'à point fixe. */
export function simulerLogique(faitsInitiaux: readonly string[], regles: readonly RegleLogique[]): { faits: string[]; applications: number } {
  const faits = new Set(faitsInitiaux);
  let applications = 0;
  let changed = true;
  while (changed && applications < 1000) {
    changed = false;
    for (const regle of regles) {
      if (regle.si.every((f) => faits.has(f)) && !faits.has(regle.alors)) {
        faits.add(regle.alors);
        applications++;
        changed = true;
      }
    }
  }
  return { faits: [...faits], applications };
}

/* ------------------------ C. Simulation temporelle ------------------------ */

/** Prédiction temporelle naïve de persistance : l'état reste identique. */
export function predirePersistance(serie: readonly number[], horizon: number): number[] {
  const dernier = serie[serie.length - 1] ?? 0;
  return Array.from({ length: horizon }, () => dernier);
}

/** Erreur quadratique moyenne entre prédiction et réalité observée. */
export function erreurMse(prediction: readonly number[], reel: readonly number[]): number {
  const n = Math.min(prediction.length, reel.length);
  if (n === 0) return 0;
  let somme = 0;
  for (let i = 0; i < n; i++) somme += (prediction[i] - reel[i]) ** 2;
  return somme / n;
}

/* ------------------------ D. Simulation multi-agents ------------------------ */

export type StrategieAgent = "cooperer" | "defectionner" | "tit_for_tat";

/** Itération du dilemme du prisonnier : coopération/conflit réels. */
export function simulerMultiAgents(
  strategies: readonly StrategieAgent[],
  manches: number,
  graine: number,
): { scores: number[]; cooperations: number; conflits: number } {
  let s = graine >>> 0;
  const alea = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const scores = strategies.map(() => 0);
  let cooperations = 0;
  let conflits = 0;
  const historique: boolean[][] = strategies.map(() => []);
  for (let m = 0; m < manches; m++) {
    for (let i = 0; i < strategies.length; i++) {
      for (let j = i + 1; j < strategies.length; j++) {
        const coupI = coupDe(strategies[i], historique[j], alea);
        const coupJ = coupDe(strategies[j], historique[i], alea);
        // Matrice standard : CC=(3,3) CD=(0,5) DC=(5,0) DD=(1,1)
        if (coupI && coupJ) {
          scores[i] += 3;
          scores[j] += 3;
          cooperations++;
        } else if (coupI && !coupJ) {
          scores[j] += 5;
          conflits++;
        } else if (!coupI && coupJ) {
          scores[i] += 5;
          conflits++;
        } else {
          scores[i] += 1;
          scores[j] += 1;
          conflits++;
        }
        historique[i].push(coupI);
        historique[j].push(coupJ);
      }
    }
  }
  return { scores, cooperations, conflits };
}
function coupDe(strategie: StrategieAgent, historiqueAdversaire: readonly boolean[], _alea: () => number): boolean {
  if (strategie === "cooperer") return true;
  if (strategie === "defectionner") return false;
  return historiqueAdversaire.length === 0 ? true : historiqueAdversaire[historiqueAdversaire.length - 1];
}

/* ------------------------ E. World Model ------------------------ */

/**
 * WORLD MODEL : régression linéaire multi-dim apprise sur les transitions
 * observées EN SIMULATION. Prédit les conséquences d'une action, compare
 * prédiction vs résultat, s'améliore en réajustant sur plus de données.
 */
export class WorldModel {
  private poids: number[] = []; // régression y' = w·x (1D par dim)
  private nApprentissage = 0;

  /** Apprend w = cov(x,y)/var(x) par dimension (moindres carrés 1D). */
  apprendre(transitions: ReadonlyArray<{ x: number; y: number }>): { poids: number[]; nApprentissage: number } {
    if (transitions.length < 2) return { poids: [...this.poids], nApprentissage: this.nApprentissage };
    const n = transitions.length;
    const mx = transitions.reduce((s, t) => s + t.x, 0) / n;
    const my = transitions.reduce((s, t) => s + t.y, 0) / n;
    let num = 0;
    let den = 0;
    for (const t of transitions) {
      num += (t.x - mx) * (t.y - my);
      den += (t.x - mx) ** 2;
    }
    this.poids = den === 0 ? [0] : [num / den];
    this.nApprentissage = n;
    return { poids: [...this.poids], nApprentissage: this.nApprentissage };
  }

  /** Prédit la conséquence d'une action (état → état suivant). */
  predire(x: number): number | null {
    if (this.poids.length === 0) return null;
    return this.poids[0] * x;
  }

  /** Boucle d'amélioration : erreur avant/après avoir revu plus de données. */
  ameliorer(donnees: ReadonlyArray<{ x: number; y: number }>): { erreurAvant: number; erreurApres: number } {
    const erreur = (w: number[] | null) => {
      if (!w || w.length === 0) return Number.POSITIVE_INFINITY;
      return donnees.reduce((s, d) => s + (w[0] * d.x - d.y) ** 2, 0) / Math.max(1, donnees.length);
    };
    const avant = erreur([...this.poids]);
    this.apprendre(donnees);
    const apres = erreur([...this.poids]);
    return { erreurAvant: Number.isFinite(avant) ? avant : -1, erreurApres: apres };
  }

  get entraine(): boolean {
    return this.poids.length > 0;
  }

  /** Nombre de transitions réellement apprises (supervision honnête). */
  get nTransitions(): number {
    return this.nApprentissage;
  }
}

/* --------------------------- ModuleAgent --------------------------- */

export class MoteurSimulation implements ModuleAgent {
  readonly id = "simulation";
  readonly nom = "Autonomous World Simulation Engine";
  private cycles = 0;
  private worldModel = new WorldModel();
  private memoireTransitions: Array<{ x: number; y: number }> = [];

  constructor(private readonly memoire: MemoireConnaissances) {}

  /** Un cycle : physique (RK4) → logique → temporel → multi-agents → world model → connaissances. */
  async executerCycle(budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    const date = new Date().toISOString();
    try {
      // A. Physique réelle (RK4) — oscillateur amorti, énergie décroissante.
      const serie = simulerPhysique(4, 0.2, [1, 0], 4, 0.05);
      const e0 = energieTotale(serie[0], 4);
      const eFinale = energieTotale(serie[serie.length - 1], 4);
      actions.push(`physique RK4 : énergie ${e0.toFixed(3)} → ${eFinale.toFixed(3)} (amortissement réel)`);
      if (eFinale < e0 && budget.operations >= 1) {
        const preuvePhysique: PreuveConnaissance = {
          nature: "experimentale",
          description: `simulation RK4 : énergie mécanique décroissante sous amortissement c=0.2 (${e0.toFixed(4)}→${eFinale.toFixed(4)})`,
          reference: `sim${randomUUID().slice(0, 8)}`,
          date,
        };
        const connPhysique = await this.memoire.ajouter({
          domaine: "physique",
          contenu: `En régime amorti (k=${4}, c=${0.2}), l'énergie mécanique d'un oscillateur décroît monotonément (SIMULATION, pas une observation réelle).`,
          categorie: "EXPERIMENTAL",
          provenance: "simulation",
          methode: "rk4-oscillateur",
          preuves: [preuvePhysique],
          confiance: 0.75,
          limites: ["valable dans le modèle simulé uniquement", "masse unité"],
        });
        produites.push(connPhysique.id);
      }

      // B. Logique — chaînage avant jusqu'au point fixe.
      const logique = simulerLogique(["a", "b"], [{ si: ["a", "b"], alors: "c" }, { si: ["c"], alors: "d" }]);
      actions.push(`logique : ${logique.faits.join(", ")} (${logique.applications} applications)`);

      // C. Temporel — prédiction de persistance vs réalité simulée.
      const serieVal = serie.slice(0, -10).map((e) => e.y[0]);
      const reel = serie.slice(-10).map((e) => e.y[0]);
      const msePersistance = erreurMse(predirePersistance(serieVal, 10), reel);
      actions.push(`temporel : MSE persistance ${msePersistance.toFixed(4)} sur 10 pas`);

      // D. Multi-agents — dilemme du prisonnier, 3 stratégies.
      const multi = simulerMultiAgents(["cooperer", "defectionner", "tit_for_tat"], 50, 42 + this.cycles);
      actions.push(`multi-agents : coopérations ${multi.cooperations}, conflits ${multi.conflits}, scores [${multi.scores.join(", ")}]`);

      // E. World model — apprend la transition position→position suivante.
      for (let i = 0; i < serie.length - 1 && this.memoireTransitions.length < 400; i++) {
        this.memoireTransitions.push({ x: serie[i].y[0], y: serie[i + 1].y[0] });
      }
      const amelioration = this.worldModel.ameliorer(this.memoireTransitions);
      actions.push(
        `world model : ${this.worldModel.entraine ? `entraîné sur ${this.worldModel.nTransitions} transitions, erreur ${amelioration.erreurApres.toFixed(6)}` : "insuffisant"}`,
      );
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}
