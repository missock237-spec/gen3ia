/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — SUCCÈS DE L'APPAREIL (session 10).               */
/* POST : l'appareil signale que le tour est TERMINÉ par la voie        */
/* normale (le message assistant est déjà dans le fil) : la tâche est   */
/* marquée livrée et la copie VPS est PURGÉE SANS EXÉCUTION — c'est le  */
/* bras « priorité appareil » du système hybride.                       */
/* ------------------------------------------------------------------ */
import { NextRequest, NextResponse } from "next/server";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus } from "@/lib/security/http-errors";

import { obtenirTache, transitionnerTache } from "@/lib/arriere-plan/entrepot";
import { purgerSiConfigure } from "@/lib/arriere-plan/purge-vps";
import { estIdentifiantTache } from "@/lib/arriere-plan/signature";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ conversationId: string; tacheId: string }> };

export async function POST(request: NextRequest, { params }: RouteContext) {
  try {
    const user = await requireUser(request);
    const { tacheId } = await params;
    if (!estIdentifiantTache(tacheId)) {
      return NextResponse.json({ error: "Identifiant de tâche invalide." }, { status: 400 });
    }
    const tache = await obtenirTache(user.uid, tacheId);
    if (!tache) {
      return NextResponse.json({ error: "Tâche introuvable." }, { status: 404 });
    }
    // L'appareil a réussi : le message normal est déjà dans le fil —
    // on clôt la tâche (terminee puis livree, sans second message) et on
    // purge le VPS AVANT que le scrutateur n'exécute (priorité appareil).
    const terminee = await transitionnerTache(user.uid, tacheId, {
      vers: "terminee",
      patch: { executeur: "appareil", resultat: null, dureeMs: null, erreur: null },
    });
    if (!terminee) {
      return NextResponse.json(
        { error: "Tâche déjà prise en charge autrement (repli VPS en cours)." },
        { status: 409 },
      );
    }
    const livree = await transitionnerTache(user.uid, tacheId, {
      vers: "livree",
      patch: { livreeA: new Date().toISOString() },
    });
    const purge = await purgerSiConfigure(tacheId);
    return NextResponse.json({ cloturee: livree !== null, purgeVps: purge });
  } catch (error) {
    return NextResponse.json(errorBody(error, "Clôture appareil impossible."), {
      status: errorStatus(error, 400),
    });
  }
}
