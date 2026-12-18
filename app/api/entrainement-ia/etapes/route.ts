import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus, HttpError } from "@/lib/security/http-errors";
import { rateLimitDistributed } from "@/lib/cache/redis";

import { ErreurEntrainement, verifierBudget } from "@/lib/entrainement-ia/budget";
import { etape1Injection, etape2Supervision, etape3Examen } from "@/lib/entrainement-ia/pipeline";
import { lireDossier } from "@/lib/entrainement-ia/dossier";

/* ------------------------------------------------------------------ */
/* ENTRAÎNEMENT IA — POST /api/entrainement-ia/etapes                     */
/*                                                                        */
/* Exécute UNE étape du pipeline du mandat (1 injection, 2 supervision,   */
/* 3 examen) — chaque étape vérifie le budget du plan ABONNEMENT ACTUEL   */
/* et mesure réellement (paires apprises, restitution avant/après, score  */
/* d'examen). GET ?dossierId → état complet du dossier (historique).      */
/* ------------------------------------------------------------------ */

const DemandeEtape = z.object({
  dossierId: z.string().min(6).max(40),
  etape: z.enum(["injection", "supervision", "examen"]),
});

export async function POST(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  try {
    const user = await requireUser(request);

    const quota = await rateLimitDistributed(`entrainement-ia:etapes:${user.uid}`, { limit: 30, windowMs: 60_000 });
    if (!quota.allowed) {
      throw new HttpError(429, "Trop d'exécutions d'étapes — patientez une minute.");
    }

    const parse = DemandeEtape.safeParse(await request.json());
    if (!parse.success) {
      throw new HttpError(400, "Étape invalide (dossierId + etape ∈ {injection, supervision, examen}).", "INVALID_REQUEST");
    }
    const { dossierId, etape } = parse.data;
    const dossier = await lireDossier(user.uid, dossierId);
    if (!dossier) throw new HttpError(404, "Dossier d'entraînement introuvable.", "NOT_FOUND");

    const { budget } = await verifierBudget(user.uid);
    const resultat =
      etape === "injection"
        ? await etape1Injection(user.uid, dossierId, budget)
        : etape === "supervision"
          ? await etape2Supervision(user.uid, dossierId, budget)
          : await etape3Examen(user.uid, dossierId, budget);
    const maj = await lireDossier(user.uid, dossierId);
    return NextResponse.json({ ok: true, resultat, dossier: maj }, { headers: { "x-request-id": requestId } });
  } catch (erreur) {
    if (erreur instanceof ErreurEntrainement) {
      return NextResponse.json(
        { error: erreur.message, code: "ENTRAINEMENT_IA_REFUS", requestId },
        { status: 403, headers: { "x-request-id": requestId } },
      );
    }
    return NextResponse.json(
      { ...errorBody(erreur, "Exécution de l'étape impossible"), requestId },
      { status: errorStatus(erreur, 500), headers: { "x-request-id": requestId } },
    );
  }
}

export async function GET(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  try {
    const user = await requireUser(request);
    const dossierId = new URL(request.url).searchParams.get("dossierId")?.trim() ?? "";
    if (!dossierId) throw new HttpError(400, "dossierId attendu en query.", "INVALID_REQUEST");
    const dossier = await lireDossier(user.uid, dossierId);
    if (!dossier) throw new HttpError(404, "Dossier d'entraînement introuvable.", "NOT_FOUND");
    return NextResponse.json({ ok: true, dossier }, { headers: { "x-request-id": requestId } });
  } catch (erreur) {
    return NextResponse.json(
      { ...errorBody(erreur, "Lecture du dossier impossible"), requestId },
      { status: errorStatus(erreur, 500), headers: { "x-request-id": requestId } },
    );
  }
}
