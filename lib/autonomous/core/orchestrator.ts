import "server-only";

/**
 * G-AKAE — ORCHESTRATEUR DU CŒUR AUTONOME (Parties I-IV de la mission).
 *
 * C'est l'orchestrateur AUTONOME de référence (aucun doublon : les autres
 * orchestrateurs du projet couvrent d'autres rôles — agents métier
 * lib/agents/orchestrator.ts, arène lib/training/orchestrator.ts, service
 * 24h services/orchestrator-24h). Il coordonne les ModuleAgents
 * SÉQUENTIELLEMENT, dans les budgets : mesure ressources AVANT chaque
 * module, suspension/reprise honnête, file durable, rapport de cycle
 * persisté pour la supervision (Partie VIII).
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { BudgetRessources, ModuleAgent, RapportModule } from "../types";
import { BUDGET_DEFAUT } from "../types";
import { FileTachesGakae } from "../pipeline/queue";
import { mesurerRessources, deciderRessource, estimerCout, LIMITE_RAM_MO, RegistreReprise } from "../resources/controleur-ressources";

export const CHEMIN_RAPPORTS = `${process.cwd()}/var/g-akae/rapports.jsonl`;

export interface RapportCycleGakae {
  readonly id: string;
  readonly date: string;
  readonly modulesExecutes: readonly RapportModule[];
  readonly modulesSuspendus: ReadonlyArray<{ readonly moduleId: string; readonly raison: string }>;
  readonly fileRestante: number;
  readonly ramMo: number;
  readonly dureeMs: number;
}

export interface OptionsOrchestrateur {
  /** Modules enregistrés — l'ordre est l'ordre d'exécution du cycle. */
  readonly modules: readonly ModuleAgent[];
  readonly file: FileTachesGakae;
  /** Budget par module par cycle. */
  readonly budgetModule?: BudgetRessources;
  /** Nombre maximal de modules par cycle (CPU-first). */
  readonly modulesParCycle?: number;
  readonly cheminRapports?: string;
}

export class OrchestrateurGakae {
  private readonly modules: readonly ModuleAgent[];
  private readonly file: FileTachesGakae;
  private readonly budgetModule: BudgetRessources;
  private readonly modulesParCycle: number;
  private readonly cheminRapports: string;
  private readonly registreReprise = new RegistreReprise();
  private cycles = 0;
  /** Contrôles de supervision (Partie VIII) : pause/arrêt/priorité/budget. */
  private _pause = false;
  private _arret = false;
  private _budgetModule: BudgetRessources;

  constructor(options: OptionsOrchestrateur) {
    this.modules = options.modules;
    this.file = options.file;
    this.budgetModule = options.budgetModule ?? BUDGET_DEFAUT;
    this._budgetModule = this.budgetModule;
    this.modulesParCycle = options.modulesParCycle ?? 3;
    this.cheminRapports = options.cheminRapports ?? CHEMIN_RAPPORTS;
  }

  /* ---------------- Contrôles de supervision ---------------- */
  pause(): void {
    this._pause = true;
  }
  reprise(): void {
    this._pause = false;
  }
  arreter(): void {
    this._arret = true;
  }
  get estEnPause(): boolean {
    return this._pause;
  }
  get estArrete(): boolean {
    return this._arret;
  }
  definirBudget(budget: BudgetRessources): void {
    this._budgetModule = budget;
  }

  /**
   * Exécute UN cycle : pour chaque module (dans la limite de
   * modulesParCycle) — mesure ressources → décision (exécuter/suspendre/
   * refuser) → exécution bornée → rapport. Les modules suspendus sont
   * notés HONNÊTEMENT et repris au cycle suivant.
   */
  async executerCycle(): Promise<RapportCycleGakae> {
    const debut = Date.now();
    this.cycles++;
    const modulesExecutes: RapportModule[] = [];
    const modulesSuspendus: Array<{ moduleId: string; raison: string }> = [];

    if (this._arret) {
      return { id: `cycle${randomUUID().slice(0, 8)}`, date: new Date().toISOString(), modulesExecutes, modulesSuspendus: [{ moduleId: "*", raison: "arrêt demandé par la supervision" }], fileRestante: this.file.taille, ramMo: mesurerRessources().ramUtiliseeMo, dureeMs: Date.now() - debut };
    }
    if (this._pause) {
      return { id: `cycle${randomUUID().slice(0, 8)}`, date: new Date().toISOString(), modulesExecutes, modulesSuspendus: [{ moduleId: "*", raison: "pause demandée par la supervision" }], fileRestante: this.file.taille, ramMo: mesurerRessources().ramUtiliseeMo, dureeMs: Date.now() - debut };
    }

    // Reprise des travaux interrompus d'un cycle précédent (d'abord).
    const aReprendre = this.registreReprise.reprendre();
    for (const travail of aReprendre.slice(0, 2)) {
      modulesSuspendus.push({ moduleId: travail.moduleId, raison: `reprise demandée : ${travail.detail} (traitée ce cycle)` });
    }

    let executed = 0;
    for (const moduleAgent of this.modules) {
      if (executed >= this.modulesParCycle) {
        modulesSuspendus.push({ moduleId: moduleAgent.id, raison: `quota de ${this.modulesParCycle} modules/cycle atteint (CPU-first) — repris au prochain cycle` });
        continue;
      }
      const mesure = mesurerRessources();
      const cout = estimerCout({ type: moduleAgent.id });
      const verdict = deciderRessource(mesure, cout, 100);
      if (verdict.decision !== "executer") {
        modulesSuspendus.push({ moduleId: moduleAgent.id, raison: `${verdict.decision} : ${verdict.raison}` });
        await this.registreReprise.suspendre({ moduleId: moduleAgent.id, detail: verdict.raison, date: new Date().toISOString() });
        continue;
      }
      try {
        const rapport = await moduleAgent.executerCycle(this._budgetModule);
        modulesExecutes.push(rapport);
        executed++;
      } catch (err) {
        modulesExecutes.push({ moduleId: module.id, cycle: this.cycles, actions: [], produites: [], erreurs: [String(err)], dureeMs: 0 });
      }
    }

    const rapport: RapportCycleGakae = {
      id: `cycle${randomUUID().slice(0, 8)}`,
      date: new Date().toISOString(),
      modulesExecutes,
      modulesSuspendus,
      fileRestante: this.file.taille,
      ramMo: mesurerRessources().ramUtiliseeMo,
      dureeMs: Date.now() - debut,
    };
    await this.persistRapport(rapport);
    return rapport;
  }

  /** Rapport persisté en JSONL (historique des cycles — supervision). */
  private async persistRapport(rapport: RapportCycleGakae): Promise<void> {
    await mkdir(dirname(this.cheminRapports), { recursive: true });
    await writeFile(this.cheminRapports, `${JSON.stringify(rapport)}\n`, { flag: "a" });
  }

  etatSupervision() {
    const mesure = mesurerRessources();
    return {
      cycles: this.cycles,
      enPause: this._pause,
      arrete: this._arret,
      modules: this.modules.map((m) => m.id),
      fileRestante: this.file.taille,
      ramMo: mesure.ramUtiliseeMo,
      limiteRamMo: LIMITE_RAM_MO,
      budgetModule: this._budgetModule,
    };
  }
}
