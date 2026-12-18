import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus, HttpError } from "@/lib/security/http-errors";
import { rateLimitDistributed } from "@/lib/cache/redis";

import { ErreurEntrainement } from "@/lib/entrainement-ia/budget";
import { testerIA } from "@/lib/entrainement-ia/pipeline";

/* ------------------------------------------------------------------ */
/* ENTRAÎNEMENT IA — POST /api/entrainement-ia/test                       */
/*                                                                        */
/* ÉTAPE 4 — le test utilisateur : l'utilisateur pose une question RÉELLE */
/* à son IA entraînée et voit la réponse (ou l'aveu honnête « ne sait     */
/* pas encore ») avant de donner son verdict.                             */
/* ------------------------------------------------------------------ */

const DemandeTest = z.object({
  dossierId: z.string().min(6).max(40),
  question: z.string().min(2).max(500),
});

export async function POST(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  try {
    const user = await requireUser(request);

    const quota = await rateLimitDistributed(`entrainement-ia:test:${user.uid}`, { limit: 60, windowMs: 60_000 });
    if (!quota.allowed) {
      throw new HttpError(429, "Trop de tests — patientez une minute.");
    }

    const parse = DemandeTest.safeParse(await request.json());
    if (!parse.success) {
      throw new HttpError(400, "Test invalide (dossierId + question 2-500 caractères).", "INVALID_REQUEST");
    }
    const resultat = await testerIA(user.uid, parse.data.dossierId, parse.data.question);
    return NextResponse.json({ ok: true, ...resultat }, { headers: { "x-request-id": requestId } });
  } catch (erreur) {
    if (erreur instanceof ErreurEntrainement) {
      return NextResponse.json(
        { error: erreur.message, code: "ENTRAINEMENT_IA_REFUS", requestId },
        { status: 403, headers: { "x-request-id": requestId } },
      );
    }
    return NextResponse.json(
      { ...errorBody(erreur, "Test de l'IA impossible"), requestId },
      { status: errorStatus(erreur, 500), headers: { "x-request-id": requestId } },
    );
  }
}
