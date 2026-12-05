import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { requireAdmin } from "@/lib/security/admin-access";
import { errorStatus } from "@/lib/security/http-errors";

// AUTONOMIE (audit) — supervision de la boucle d'auto-apprentissage continue :
// lecture (tous comptes authentifiés) et contrôle admin (pause / reprise /
// annulation COOPÉRATIVES — l'état vit sur globalThis, voir controle.ts).
import {
  demanderAnnulation,
  demanderPause,
  reprendre,
  statut as statutControle,
} from "@/lib/entrainement-auto/controle";
import { cycleEnCours } from "@/lib/entrainement-auto/boucle";
import { lireEtatAuto } from "@/lib/entrainement-auto/etat";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

/**
 * SUPERVISION DE LA BOUCLE AUTO — /api/neural/boucle
 *
 * GET (authentifié) : l'état vivant de la boucle — régime de vie, cycles
 * exécutés, cycle en cours, contrôle courant (pause/annulation), progression
 * de maîtrise (domaines maîtrisés / total, évaluations réelles) et la
 * DERNIÈRE évaluation de maîtrise (accuracy mesurée sur la réserve de
 * validation, jamais entraînée).
 *
 * POST (admin) : { action: "pause" | "reprise" | "annulation" } — le même
 * garde admin que la route d'entraînement (app/api/neural/train) :
 *  - pause      : plus AUCUN nouveau cycle ; le cycle en cours s'arrête
 *                 proprement au prochain point de contrôle ;
 *  - annulation : le cycle EN COURS s'arrête proprement entre deux étapes
 *                 (aucun commit cerveau) — sans armer la pause ;
 *  - reprise    : lève pause ET annulation.
 */

const ActionSchema = z.object({
  action: z.enum(["pause", "reprise", "annulation"]),
});

const MESSAGE_ACTION = {
  pause:
    "Pause demandée — plus aucun cycle ne démarre ; le cycle en cours s'arrête proprement au prochain point de contrôle.",
  reprise: "Reprise demandée — les cycles d'auto-apprentissage reprennent.",
  annulation:
    "Annulation demandée — le cycle en cours s'arrête proprement entre deux étapes (aucun commit cerveau).",
} as const;

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);

    const etat = await lireEtatAuto();
    const domaines = Object.entries(etat.maitrise.domaines);
    const maitrises = domaines.filter(([, d]) => d.maitriseA !== null).length;
    // Dernière évaluation RÉELLE : celle du dernier rapport de cycle
    // (mesurée sur la réserve de validation du domaine — jamais entraînée).
    const evaluation = etat.dernierRapport?.maitrise?.evaluation ?? null;

    return NextResponse.json({
      regime: etat.regime,
      cyclesExecutes: etat.cyclesExecutes,
      cycleEnCours: cycleEnCours(),
      enCoursPersiste: etat.enCours,
      controle: statutControle(),
      maitrise: {
        complete: etat.maitrise.atteinteA !== null,
        atteinteA: etat.maitrise.atteinteA,
        domainesMaitrises: maitrises,
        domainesTotal: domaines.length,
        evaluationsTotales: etat.maitrise.evaluationsTotales,
        cyclesSansProgres: etat.maitrise.cyclesSansProgres,
      },
      derniereEvaluation: evaluation
        ? {
            accuracy: evaluation.accuracy,
            unites: evaluation.unites,
            valide: evaluation.valide,
            seuil: evaluation.seuil,
            domaine: etat.dernierRapport?.maitrise?.domaineCible ?? "",
            mesureA: etat.dernierRapport?.demarreA ?? null,
          }
        : null,
      dernierRapport: etat.dernierRapport
        ? {
            id: etat.dernierRapport.id,
            statut: etat.dernierRapport.statut,
            message: etat.dernierRapport.message,
            demarreA: etat.dernierRapport.demarreA,
            dureeMs: etat.dernierRapport.dureeMs,
          }
        : null,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erreur inconnue." },
      { status: errorStatus(error, 500) },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    // GARDE ADMIN — copié de la route d'entraînement (app/api/neural/train,
    // POST l.57-59) : seuls les administrateurs pilotent la boucle.
    await requireAdmin(request);

    const { action } = ActionSchema.parse(await request.json().catch(() => ({})));
    const controle =
      action === "pause"
        ? demanderPause()
        : action === "reprise"
          ? reprendre()
          : demanderAnnulation();

    return NextResponse.json(
      { action, controle, message: MESSAGE_ACTION[action] },
      { status: 202 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erreur inconnue." },
      { status: errorStatus(error, 500) },
    );
  }
}
