/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — BAIL DE L'APPAREIL (session 10).                 */
/* POST : heartbeat — l'appareil vivant renouvelle sa location toutes   */
/* les 15 s ; tant que le bail est vivant, l'ouvrier VPS n'exécute pas. */
/* Un appareil mort / hors ligne / onglet fermé cesse de heartbeater :  */
/* au délai de grâce (60 s), le balayage délègue au VPS.                */
/* ------------------------------------------------------------------ */
import { NextRequest, NextResponse } from "next/server";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus } from "@/lib/security/http-errors";
import { clientIp } from "@/lib/security/rate-limit";
import { rateLimitDistributed } from "@/lib/cache/redis";

import { ouvrirOuRenouvelerBail } from "@/lib/arriere-plan/entrepot";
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
    const limite = await rateLimitDistributed(`arriere-plan-pouls:${user.uid}:${clientIp(request)}`, {
      limit: 600,
      windowMs: 5 * 60 * 1000,
    });
    if (!limite.allowed) {
      return NextResponse.json({ error: "Trop de heartbeats." }, { status: 429 });
    }
    const tache = await ouvrirOuRenouvelerBail(user.uid, tacheId);
    if (!tache) {
      return NextResponse.json(
        { error: "Tâche introuvable ou dans un état non localisable." },
        { status: 404 },
      );
    }
    return NextResponse.json({
      bailJusqua: tache.locationJusqua,
      etat: tache.etat,
    });
  } catch (error) {
    return NextResponse.json(errorBody(error, "Heartbeat refusé."), {
      status: errorStatus(error, 400),
    });
  }
}
