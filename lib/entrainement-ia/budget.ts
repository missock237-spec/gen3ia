import "server-only";

import { getPlanState } from "@/lib/billing/abonnements";
import type { PlanId } from "@/lib/billing/plans";

import { listDossiersIA } from "./dossier";

/* ------------------------------------------------------------------ */
/* BUDGET D'ENTRAÎNEMENT SELON L'ABONNEMENT ACTUEL DE L'UTILISATEUR       */
/*                                                                        */
/* Mandat : « gen3 vérifie l'abonnement actuel de l'utilisateur et selon   */
/* l'abonnement il doit entraîner l'IA de l'utilisateur ».                */
/*                                                                        */
/* CÔTÉ SERVEUR uniquement (règle 14 spec §17) — les quotas sont          */
/* configurables par environnement et respectent la grille existante      */
/* (gratuit / pro / entreprise). Aucun débit caché : chaque dépassement   */
/* est REFUSÉ avec la raison affichée à l'utilisateur.                    */
/* ------------------------------------------------------------------ */

function intEnv(name: string, fallback: number, min: number): number {
  const raw = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(raw) && raw >= min ? raw : fallback;
}

export interface BudgetEntrainement {
  /** Dossiers d'IA simultanés (actifs = non terminés) par utilisateur. */
  maxDossiers: number;
  /** Paires de datasets injectées au TOTAL par dossier (étape 1). */
  maxPairesInjectees: number;
  /** Paires supervisées par SÉANCE (étape 2). */
  maxPairesSuperviseesParSeance: number;
  /** Examens inédits par SÉANCE (étape 3). */
  maxExamensParSeance: number;
  /** Questions par examen. */
  questionsParExamen: number;
  /** La reprise d'historique (palier archivé) est incluse. */
  repriseHistorique: boolean;
}

const BUDGETS: Record<PlanId, BudgetEntrainement> = {
  gratuit: {
    maxDossiers: 1,
    maxPairesInjectees: intEnv("ENTRAINEMENT_IA_PAIRES_GRATUIT", 100_000, 1_000),
    maxPairesSuperviseesParSeance: intEnv("ENTRAINEMENT_IA_SUPERVISION_GRATUIT", 500, 50),
    maxExamensParSeance: 1,
    questionsParExamen: 12,
    repriseHistorique: true,
  },
  pro: {
    maxDossiers: 5,
    maxPairesInjectees: intEnv("ENTRAINEMENT_IA_PAIRES_PRO", 500_000, 1_000),
    maxPairesSuperviseesParSeance: intEnv("ENTRAINEMENT_IA_SUPERVISION_PRO", 5_000, 50),
    maxExamensParSeance: 3,
    questionsParExamen: 20,
    repriseHistorique: true,
  },
  entreprise: {
    maxDossiers: 25,
    maxPairesInjectees: intEnv("ENTRAINEMENT_IA_PAIRES_ENTREPRISE", 2_000_000, 1_000),
    maxPairesSuperviseesParSeance: intEnv("ENTRAINEMENT_IA_SUPERVISION_ENTREPRISE", 20_000, 50),
    maxExamensParSeance: 10,
    questionsParExamen: 30,
    repriseHistorique: true,
  },
};

/** Erreur d'entraînement (budget plan, dossier introuvable, verdict hors
 * état) — raison affichable à l'utilisateur. */
export class ErreurEntrainement extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurEntrainement";
  }
}

/** Budget autorisé pour le plan courant de l'utilisateur. */
export function budgetPourPlan(plan: PlanId): BudgetEntrainement {
  return BUDGETS[plan];
}

/** Vérifie l'abonnement ACTUEL (getPlanState replie vers gratuit dès que
 * la fenêtre d'accès expire) et le budget de dossiers actifs — lève
 * ErreurEntrainement si refus. */
export async function verifierBudget(userId: string): Promise<{ plan: PlanId; budget: BudgetEntrainement }> {
  const etat = await getPlanState(userId);
  // getPlanState retourne le plan EFFECTIF (un plan expiré devient gratuit).
  const plan = etat.planId;
  const budget = budgetPourPlan(plan);
  const dossiers = await listDossiersIA(userId);
  const actifs = dossiers.filter((d) => d.statut !== "termine").length;
  if (actifs >= budget.maxDossiers) {
    throw new ErreurEntrainement(
      `Budget du plan ${plan} atteint : ${actifs}/${budget.maxDossiers} IA en entraînement. Terminez une IA ou passez au plan supérieur.`,
    );
  }
  return { plan, budget };
}
