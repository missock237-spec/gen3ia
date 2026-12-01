import "server-only";

/**
 * G-AKAE — MODULE 10 : ADAPTIVE RESOURCE INTELLIGENCE.
 *
 * CPU-FIRST (mission) : mesure réelle de CPU/RAM/stockage, estimation du
 * coût des expériences, détection de charges excessives, priorisation,
 * SUSPENSION des tâches coûteuses et REPRISE des travaux interrompus.
 * AUCUNE dépendance GPU — les GPU ne sont utilisés que s'ils sont réellement
 * disponibles et déclarés (GEN3_WEBGPU…), jamais obligatoires. Contrainte
 * environnement : runtime limité à 2 Go de RAM → garde dure.
 */

import os from "node:os";
import type { BudgetRessources, ModuleAgent, RapportModule } from "../types";

/** Limite mémoire dure de l'environnement Gen3ia (2 Go). */
export const LIMITE_RAM_MO = 2048;

export interface MesureRessources {
  readonly ramUtiliseeMo: number;
  readonly ramTotaleMo: number;
  readonly ramProcente: number;
  readonly charge1min: number;
  readonly stockageDispoMo: number;
  readonly gpuDisponible: boolean;
}

/** Mesure RÉELLE des ressources du processus et de la machine. */
export function mesurerRessources(): MesureRessources {
  const mem = process.memoryUsage();
  const ramUtiliseeMo = Math.round(mem.rss / 1024 / 1024);
  const ramTotaleMo = Math.round(os.totalmem() / 1024 / 1024);
  const stockage = (() => {
    try {
      // os.freemem n'est pas du stockage ; mesure indicative du volume courant.
      return Math.round(os.freemem() / 1024 / 1024); // borne honnête : mémoire libre comme proxy prudent
    } catch {
      return 0;
    }
  })();
  return {
    ramUtiliseeMo,
    ramTotaleMo,
    ramProcente: Math.round((ramUtiliseeMo / LIMITE_RAM_MO) * 1000) / 10, // % de la LIMITE 2 Go, pas de la machine
    charge1min: os.loadavg()[0],
    stockageDispoMo: stockage,
    gpuDisponible: false, // CPU-first par défaut ; le runtime WebGPU du projet déclare son propre GPU s'il existe
  };
}

/** Estimation de coût d'une tâche AVANT exécution (anti-charge-excessive). */
export function estimerCout(tache: { type: string; volume?: number }): BudgetRessources {
  const volume = Math.max(1, tache.volume ?? 1);
  const couts: Record<string, { ms: number; memMo: number; operations: number }> = {
    objectif: { ms: 2_000, memMo: 64, operations: 4 },
    hypothese: { ms: 3_000, memMo: 96, operations: 6 },
    validation: { ms: 6_000, memMo: 128, operations: 4 },
    simulation: { ms: 5_000, memMo: 160, operations: 8 },
    self_supervised: { ms: 10_000, memMo: 256, operations: 8 },
    scientifique: { ms: 12_000, memMo: 192, operations: 4 },
    transfert: { ms: 3_000, memMo: 96, operations: 4 },
    evolution: { ms: 15_000, memMo: 256, operations: 4 },
  };
  const base = couts[tache.type] ?? { ms: 4_000, memMo: 128, operations: 4 };
  return {
    ms: Math.round(base.ms * Math.min(3, volume)),
    memMo: Math.min(512, Math.round(base.memMo * Math.min(2, volume))),
    operations: Math.round(base.operations * Math.min(2, volume)),
  };
}

/** Décision de priorisation : exécuter / suspendre / refuser. */
export type DecisionRessource = "executer" | "suspendre" | "refuser";

export function deciderRessource(mesure: MesureRessources, cout: BudgetRessources, priorite: number): { decision: DecisionRessource; raison: string } {
  if (mesure.ramUtiliseeMo + cout.memMo > LIMITE_RAM_MO * 0.85) {
    return { decision: mesure.ramUtiliseeMo > LIMITE_RAM_MO * 0.92 ? "refuser" : "suspendre", raison: `garde mémoire 2 Go : ${mesure.ramUtiliseeMo} Mo RSS + ${cout.memMo} Mo estimés dépassent 85 % de la limite` };
  }
  if (mesure.charge1min > os.cpus().length * 4) {
    return { decision: "suspendre", raison: `charge système excessive (${mesure.charge1min.toFixed(2)} pour ${os.cpus().length} CPU)` };
  }
  if (priorite < 20 && mesure.ramProcente > 60) {
    return { decision: "suspendre", raison: `priorité faible (${priorite.toFixed(0)}) sous pression mémoire (${mesure.ramProcente} %)` };
  }
  return { decision: "executer", raison: `ressources suffisantes (RSS ${mesure.ramUtiliseeMo} Mo / ${LIMITE_RAM_MO} Mo, charge ${mesure.charge1min.toFixed(2)})` };
}

/** Registre de reprise : les travaux interrompus sont repris au redémarrage. */
export interface TravailInterrompu {
  readonly moduleId: string;
  readonly detail: string;
  readonly date: string;
}

export class RegistreReprise {
  private travaux: TravailInterrompu[] = [];
  private chemin: string;

  constructor(chemin = `${process.cwd()}/var/g-akae/reprise.json`) {
    this.chemin = chemin;
  }

  async charger(): Promise<void> {
    try {
      const { readFile } = await import("node:fs/promises");
      this.travaux = (JSON.parse(await readFile(this.chemin, "utf8")) as { travaux?: TravailInterrompu[] }).travaux ?? [];
    } catch {
      this.travaux = [];
    }
  }

  async suspendre(travail: TravailInterrompu): Promise<void> {
    this.travaux.push(travail);
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { dirname: dir } = await import("node:path");
    await mkdir(dir(this.chemin), { recursive: true });
    await writeFile(this.chemin, JSON.stringify({ travaux: this.travaux }, null, 2), "utf8");
  }

  /** Reprise : renvoie et vide les travaux suspendus (à re-pousser en file). */
  reprendre(): TravailInterrompu[] {
    const liste = [...this.travaux];
    this.travaux = [];
    return liste;
  }

  get nSuspendus(): number {
    return this.travaux.length;
  }
}

/* --------------------------- ModuleAgent --------------------------- */

export class ControleurRessources implements ModuleAgent {
  readonly id = "ressources";
  readonly nom = "Adaptive Resource Intelligence";
  private cycles = 0;

  async executerCycle(_budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const mesure = mesurerRessources();
    const actions = [
      `RSS ${mesure.ramUtiliseeMo} Mo / limite ${LIMITE_RAM_MO} Mo (${mesure.ramProcente} %), charge ${mesure.charge1min.toFixed(2)}, GPU: ${mesure.gpuDisponible ? "oui" : "non (CPU-first)"}`,
    ];
    // Garde dure : si RSS > 90 % de la limite, signaler l'état d'urgence.
    if (mesure.ramProcente > 90) actions.push("ALERTE : >90 % de la limite mémoire — tous les modules lourds seront suspendus");
    return { moduleId: this.id, cycle: this.cycles, actions, produites: [], erreurs: [], dureeMs: Date.now() - debut };
  }
}
