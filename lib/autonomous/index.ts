import "server-only";

/**
 * G-AKAE — FAÇADE / ENREGISTREMENT DES MODULES (Partie IV).
 *
 * Un SEUL point d'entrée : `getGakae()` construit (singleton HMR) la
 * mémoire de connaissances, la file, les 10 modules et l'orchestrateur ;
 * `demarrerGakae()` est appelé au boot par instrumentation.ts (derrière
 * GAKAE=1 — opt-in explicite pour respecter la contrainte 2 Go).
 * `executerCycleGakae()` exécute un cycle complet à la demande (API).
 */

import { getMemoireConnaissances, MemoireConnaissances } from "./knowledge/memoire-connaissances";
import { FileTachesGakae, WorkerGakae, type TacheGakae } from "./pipeline/queue";
import { MoteurCuriosite } from "./discovery/curiosity/moteur-curiosite";
import { MoteurHypotheses } from "./discovery/hypotheses/moteur-hypotheses";
import { MoteurExperiments, RegistreProtocoles, HistoriqueExperiences, protocoleRelationLineaire, protocoleRelationNulle } from "./discovery/experiments/moteur-experiments";
import { MoteurSimulation } from "./discovery/simulation/moteur-simulation";
import { MoteurSelfSupervise } from "./discovery/self-supervised/moteur-self-supervise";
import { MoteurScientifique } from "./discovery/scientific/moteur-scientifique";
import { MoteurTransfert } from "./discovery/transfer/moteur-transfert";
import { MoteurEvolutionArchitecture, OrchestrateurEvolution } from "./discovery/evolution/moteur-evolution-architecture";
import { MoteurValidation } from "./discovery/validation/moteur-validation";
import { ControleurRessources } from "./resources/controleur-ressources";
import { OrchestrateurGakae } from "./core/orchestrator";
import { filtrerContenu } from "./privacy/pare-feu-vie-privee";
import type { BudgetRessources, ModuleAgent } from "./types";
import type { RapportCycleGakae } from "./core/orchestrator";

export interface Gakae {
  readonly memoire: MemoireConnaissances;
  readonly file: FileTachesGakae;
  readonly registreProtocoles: RegistreProtocoles;
  readonly historiqueExperiences: HistoriqueExperiences;
  readonly orchestrateur: OrchestrateurGakae;
  readonly worker: WorkerGakae;
  readonly modules: readonly ModuleAgent[];
}

const g = globalThis as typeof globalThis & { __gakae?: Gakae; __gakaeDemarrage?: Promise<void> };

/** Construit (ou récupère) l'instance unique du cœur autonome. */
export async function getGakae(): Promise<Gakae> {
  if (g.__gakae) return g.__gakae;
  const memoire = await getMemoireConnaissances();
  const file = new FileTachesGakae();
  await file.charger();
  const registreProtocoles = new RegistreProtocoles();
  registreProtocoles.enregistrer("relation-lineaire", protocoleRelationLineaire);
  registreProtocoles.enregistrer("relation-nulle", protocoleRelationNulle);
  const historiqueExperiences = new HistoriqueExperiences();
  await historiqueExperiences.charger();

  const controleur = new ControleurRessources();
  const curiosite = new MoteurCuriosite(memoire, file);
  const hypotheses = new MoteurHypotheses(memoire, file);
  const experiments = new MoteurExperiments(registreProtocoles, historiqueExperiences, file);
  const validation = new MoteurValidation(memoire);
  const simulation = new MoteurSimulation(memoire);
  const scientifique = new MoteurScientifique(memoire);
  const transfert = new MoteurTransfert(memoire, file);
  const selfSupervise = new MoteurSelfSupervise();
  const evolution = new MoteurEvolutionArchitecture(new OrchestrateurEvolution());

  const modules: ModuleAgent[] = [controleur, curiosite, hypotheses, experiments, validation, simulation, scientifique, transfert, selfSupervise, evolution];

  // Gestionnaires de la file : chaque type de tâche est exécuté par SON
  // module (séquentiel, budgeté) — aucune tâche n'est consommée à vide.
  const budgetTache: BudgetRessources = { ms: 6_000, memMo: 256, operations: 6 };
  const worker = new WorkerGakae({
    objectif: async () => (await curiosite.executerCycle(budgetTache)).produites,
    hypothese: async () => (await experiments.executerCycle(budgetTache)).produites,
    validation: async () => (await validation.executerCycle(budgetTache)).produites,
    simulation: async () => (await simulation.executerCycle(budgetTache)).produites,
    self_supervised: async () => (await selfSupervise.executerCycle(budgetTache, [])).produites,
    scientifique: async () => (await scientifique.executerCycle(budgetTache)).produites,
    transfert: async () => (await transfert.executerCycle(budgetTache)).produites,
    evolution: async () => (await evolution.executerCycle(budgetTache)).produites,
  });
  const orchestrateur = new OrchestrateurGakae({ modules, file, modulesParCycle: 3 });
  g.__gakae = { memoire, file, registreProtocoles, historiqueExperiences, orchestrateur, worker, modules };
  return g.__gakae;
}

/** Boot honnête : arme la boucle si GAKAE=1, sinon ne démarre rien. */
export async function demarrerGakae(): Promise<{ demarre: boolean; motif: string }> {
  if (process.env.GAKAE !== "1") {
    return { demarre: false, motif: "GAKAE!=1 — cœur autonome non armé (opt-in explicite, contrainte 2 Go)" };
  }
  await getGakae();
  return { demarre: true, motif: "cœur G-AKAE armé : 10 modules enregistrés, cycles à la demande via API" };
}

/** Un cycle complet : orchestrateur (modules) puis worker (file). */
export async function executerCycleGakae(): Promise<RapportCycleGakae> {
  const gakae = await getGakae();
  const rapport = await gakae.orchestrateur.executerCycle();
  // Traite jusqu'à 2 tâches de la file par cycle (budget séquentiel).
  await gakae.worker.traiter(gakae.file, 2);
  return rapport;
}

/** Acquisition d'une connaissance EXTERNE — passe par le pare-feu vie privée. */
export async function acquisitionFiltree(contenu: string, portee: Parameters<typeof filtrerContenu>[1]): Promise<{ acceptee: boolean; motif: string; id?: string }> {
  const verdict = filtrerContenu(contenu, portee);
  if (!verdict.autorise) return { acceptee: false, motif: verdict.motif };
  const gakae = await getGakae();
  const conn = await gakae.memoire.ajouter({
    domaine: "langage",
    contenu: verdict.contenuAssaini,
    categorie: "OBSERVATION",
    provenance: "utilisateur",
    methode: "acquisition-filtree",
    confiance: 0.3,
    limites: ["contenu utilisateur assaini, confiance initiale faible jusqu'à validation"],
  });
  return { acceptee: true, motif: verdict.motif, id: conn.id };
}

export type { TacheGakae };
export type { BudgetRessources };
