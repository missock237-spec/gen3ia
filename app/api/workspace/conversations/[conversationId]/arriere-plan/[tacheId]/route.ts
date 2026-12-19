/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — TÂCHE UNITAIRE (session 10).                     */
/*   GET    : état détaillé d'une tâche.                                */
/*   DELETE : annulation + purge VPS (l'utilisateur garde la main).     */
/* ------------------------------------------------------------------ */
import { NextRequest, NextResponse } from "next/server";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus } from "@/lib/security/http-errors";

import { obtenirTache, transitionnerTache } from "@/lib/arriere-plan/entrepot";
import { purgerSiConfigure } from "@/lib/arriere-plan/purge-vps";
import { estIdentifiantTache } from "@/lib/arriere-plan/signature";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ conversationId: string; tacheId: string }> };

/** GET — état d'une tâche (ownership par uid : une tâche étrangère est
 *  indiscernable d'une absente). */
export async function GET(request: NextRequest, { params }: RouteContext) {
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
    return NextResponse.json({
      tache: {
        id: tache.id,
        conversationId: tache.conversationId,
        etat: tache.etat,
        executeur: tache.executeur,
        createdAt: tache.createdAt,
        locationJusqua: tache.locationJusqua,
        erreur: tache.erreur,
        livreeA: tache.livreeA,
      },
    });
  } catch (error) {
    return NextResponse.json(errorBody(error, "Lecture de la tâche impossible."), {
      status: errorStatus(error, 400),
    });
  }
}

/** DELETE — annulation par l'utilisateur : la tâche est annulée côté app
 *  ET purgée du VPS (les données traitées n'y résident jamais). */
export async function DELETE(request: NextRequest, { params }: RouteContext) {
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
    const annulee = await transitionnerTache(user.uid, tacheId, {
      vers: "annulee",
      patch: { erreur: "annulée par l'utilisateur" },
    });
    if (!annulee) {
      return NextResponse.json(
        { error: "Cette tâche est déjà dans un état terminal." },
        { status: 409 },
      );
    }
    // MANDAT : purge VPS immédiate à l'annulation (best-effort, TTL secours).
    const purge = await purgerSiConfigure(tacheId);
    return NextResponse.json({ annulee: true, purgeVps: purge });
  } catch (error) {
    return NextResponse.json(errorBody(error, "Annulation impossible."), {
      status: errorStatus(error, 400),
    });
  }
}
