import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus, HttpError } from "@/lib/security/http-errors";
import { rateLimitDistributed } from "@/lib/cache/redis";

import { ErreurEntrainement } from "@/lib/entrainement-ia/budget";
import { enregistrerVerdict } from "@/lib/entrainement-ia/pipeline";

/* ------------------------------------------------------------------ */
/* ENTRAÎNEMENT IA — POST /api/entrainement-ia/verdict                    */
/*                                                                        */
/* ÉTAPE 4 — le verdict appartient à l'utilisateur : après avoir TESTÉ    */
/* le résultat de son IA, il décide si l'entraînement continue (reboucle  */
/* supervisée — option retourInjection pour de nouveaux datasets) ou      */
/* s'arrête (palier final ARCHIVÉ : la même IA reviendra à ce niveau,     */
/* jamais à zéro).                                                        */
/* ------------------------------------------------------------------ */

const DemandeVerdict = z.object({
  dossierId: z.string().min(6).max(40),
  decision: z.enum(["continuer", "arreter"]),
  notes: z.string().max(2000).optional(),
  retourInjection: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  try {
    const user = await requireUser(request);

    const quota = await rateLimitDistributed(`entrainement-ia:verdict:${user.uid}`, { limit: 20, windowMs: 60_000 });
    if (!quota.allowed) {
      throw new HttpError(429, "Trop de verdicts — patientez une minute.");
    }

    const parse = DemandeVerdict.safeParse(await request.json());
    if (!parse.success) {
      throw new HttpError(400, "Verdict invalide (dossierId + decision ∈ {continuer, arreter}).", "INVALID_REQUEST");
    }
    const resultat = await enregistrerVerdict(user.uid, parse.data.dossierId, parse.data.decision, {
      notes: parse.data.notes,
      retourInjection: parse.data.retourInjection,
    });
    return NextResponse.json({ ok: true, ...resultat }, { headers: { "x-request-id": requestId } });
  } catch (erreur) {
    if (erreur instanceof ErreurEntrainement) {
      return NextResponse.json(
        { error: erreur.message, code: "ENTRAINEMENT_IA_REFUS", requestId },
        { status: 403, headers: { "x-request-id": requestId } },
      );
    }
    return NextResponse.json(
      { ...errorBody(erreur, "Enregistrement du verdict impossible"), requestId },
      { status: errorStatus(erreur, 500), headers: { "x-request-id": requestId } },
    );
  }
}
