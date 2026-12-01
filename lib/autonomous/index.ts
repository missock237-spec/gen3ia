import "server-only";

/**
 * G-AKAE — FAÇADE / ENREGISTREMENT DES MODULES (Partie IV).
 *
 * Un SEUL point d'entrée : `getGakae()` construit (singleton HMR) la
 * mémoire de connaissances, la file, les 12 modules et l'orchestrateur ;
 * `demarrerGakae()` est appelé au boot par instrumentation.ts (derrière
 * GAKAE=1 — opt-in explicite pour respecter la contrainte 2 Go).
 * `executerCycleGakae()` exécute un cycle complet à la demande (API) ;
 * `executerBoucleGakae()` exécute le CYCLE DE DÉCOUVERTE COMPLET relié
 * (curiosité→hypothèse→expérience→observation→validation→consolidation
 * cortex réel→évaluation).
 */

import { getMemoireConnaissances, MemoireConnaissances } from "./knowledge/memoire-connaissances";
import { FileTachesGakae, WorkerGakae, type TacheGakae } from "./pipeline/queue";
import { MoteurCuriosite } from "./discovery/curiosity/moteur-curiosite";
import { MoteurHypotheses } from "./discovery/hypotheses/moteur-hypotheses";
import { ComparateurHypotheses } from "./discovery/hypotheses/comparateur-hypotheses";
import { MoteurExperiments, RegistreProtocoles, HistoriqueExperiences, protocoleRelationLineaire, protocoleRelationNulle } from "./discovery/experiments/moteur-experiments";
import { MoteurCausal, protocoleCausalSimple, protocoleCausalControle } from "./discovery/causal/moteur-causal";
import { MoteurSimulation } from "./discovery/simulation/moteur-simulation";
import { MoteurSelfSupervise } from "./discovery/self-supervised/moteur-self-supervise";
import { MoteurScientifique } from "./discovery/scientific/moteur-scientifique";
import { MoteurTransfert } from "./discovery/transfer/moteur-transfert";
import { MoteurEvolutionArchitecture, OrchestrateurEvolution } from "./discovery/evolution/moteur-evolution-architecture";
import { MoteurValidation } from "./discovery/validation/moteur-validation";
import { ControleurRessources } from "./resources/controleur-ressources";
import { OrchestrateurGakae } from "./core/orchestrator";
import { BoucleDecouverte } from "./core/boucle-decouverte";
import { filtrerContenu } from "./privacy/pare-feu-vie-privee";
import type { BudgetRessources, ModuleAgent } from "./types";
import type { RapportCycleGakae } from "./core/orchestrator";
import type { TraceBoucle } from "./core/boucle-decouverte";

export interface Gakae {
  readonly memoire: MemoireConnaissances;
  readonly file: FileTachesGakae;
  readonly registreProtocoles: RegistreProtocoles;
  readonly historiqueExperiences: HistoriqueExperiences;
  readonly orchestrateur: OrchestrateurGakae;
  readonly worker: WorkerGakae;
  readonly boucle: BoucleDecouverte;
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
  registreProtocoles.enregistrer("causal-simple", protocoleCausalSimple);
  registreProtocoles.enregistrer("causal-controle", protocoleCausalControle);
  const historiqueExperiences = new HistoriqueExperiences();
  await historiqueExperiences.charger();

  const controleur = new ControleurRessources();
  const curiosite = new MoteurCuriosite(memoire, file);
  const hypotheses = new MoteurHypotheses(memoire, file);
  const experiments = new MoteurExperiments(registreProtocoles, historiqueExperiences, file);
  const validation = new MoteurValidation(memoire);
  const simulation = new MoteurSimulation(memoire);
  const scientifique = new MoteurScientifique(memoire);
  const causal = new MoteurCausal(memoire, registreProtocoles);
  const transfert = new MoteurTransfert(memoire, file);
  const selfSupervise = new MoteurSelfSupervise();
  const evolution = new MoteurEvolutionArchitecture(new OrchestrateurEvolution());
  const comparateur = new ComparateurHypotheses(memoire, historiqueExperiences.lister());

  const modules: ModuleAgent[] = [controleur, curiosite, hypotheses, experiments, validation, simulation, scientifique, causal, transfert, selfSupervise, evolution, comparateur];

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
  // La boucle de découverte — moteur d'évolution RÉEL du cerveau injecté
  // (consolidation cortex via MoteurEvolutionGen3 du runtime) quand dispo.
  const boucle = new BoucleDecouverte({ evolution: null, chemin: `${process.cwd()}/var/g-akae/boucle.json` });
  g.__gakae = { memoire, file, registreProtocoles, historiqueExperiences, orchestrateur, worker, boucle, modules };
  return g.__gakae;
}

/** Branche le MoteurEvolutionGen3 RÉEL du runtime neuronal dans la boucle
 * (consolidation des découvertes validées dans le cortex, garde qualité
 * inchangé). Ne casse rien si le runtime n'est pas chargé (tests). */
export async function brancherEvolutionReelle(): Promise<boolean> {
  try {
    const { getNeuralRuntime } = await import("@/lib/neural/runtime");
    const runtime = getNeuralRuntime();
    const gakae = await getGakae();
    // Construction directe d'un moteur lié au cortex réel (même contrat
    // que lib/neural/runtime : le moteur d'évolution du runtime est un
    // singleton séparé — on en crée un dédié branché sur le MÊME cortex).
    const { MoteurEvolutionGen3 } = await import("@/lib/neural/evolution");
    const moteur = new MoteurEvolutionGen3(runtime.cortex);
    const nouvelleBoucle = new BoucleDecouverte({ evolution: moteur, chemin: `${process.cwd()}/var/g-akae/boucle.json` });
    await nouvelleBoucle.charger();
    (gakae as { boucle: BoucleDecouverte }).boucle = nouvelleBoucle;
    return true;
  } catch {
    return false;
  }
}

/** Boot honnête : arme la boucle si GAKAE=1, sinon ne démarre rien. */
export async function demarrerGakae(): Promise<{ demarre: boolean; motif: string }> {
  if (process.env.GAKAE !== "1") {
    return { demarre: false, motif: "GAKAE!=1 — cœur autonome non armé (opt-in explicite, contrainte 2 Go)" };
  }
  const gakae = await getGakae();
  await gakae.boucle.charger();
  const evolutionBranchee = await brancherEvolutionReelle();
  return {
    demarre: true,
    motif: `cœur G-AKAE armé : 12 modules enregistrés${evolutionBranchee ? ", consolidation cortex RÉELLE branchée" : ", consolidation cortex non branchée (runtime absent)"}`,
  };
}

/** Un cycle complet : orchestrateur (modules) puis worker (file). */
export async function executerCycleGakae(): Promise<RapportCycleGakae> {
  const gakae = await getGakae();
  const rapport = await gakae.orchestrateur.executerCycle();
  // Traite jusqu'à 2 tâches de la file par cycle (budget séquentiel).
  await gakae.worker.traiter(gakae.file, 2);
  return rapport;
}

/** La BOUCLE DE DÉCOUVERTE complète (cycle §12 réellement relié). */
export async function executerBoucleGakae(): Promise<TraceBoucle> {
  const gakae = await getGakae();
  await gakae.boucle.charger();
  return gakae.boucle.executerBoucle();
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
