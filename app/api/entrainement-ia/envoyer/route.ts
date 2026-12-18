import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus, HttpError } from "@/lib/security/http-errors";
import { rateLimitDistributed } from "@/lib/cache/redis";

import { ErreurEntrainement, verifierBudget } from "@/lib/entrainement-ia/budget";
import { envoyerIA } from "@/lib/entrainement-ia/pipeline";

/* ------------------------------------------------------------------ */
/* ENTRAÎNEMENT IA UTILISATEUR — POST /api/entrainement-ia/envoyer        */
/*                                                                        */
/* L'utilisateur AMÈNE SON IA dans l'environnement gen3 : gen3 vérifie    */
/* l'abonnement ACTUEL (verifierBudget), ouvre le dossier (ou REPREND     */
/* celui de la même IA par empreinte) et — si l'IA a déjà été entraînée   */
/* ailleurs — MESURE son niveau initial pour fixer le palier de départ.   */
/* ------------------------------------------------------------------ */

const DemandeEnvoi = z.object({
  nom: z.string().min(3).max(60),
  codeSource: z.string().min(20).max(512 * 1024),
  mode: z.literal("code-source").default("code-source"),
  entrainementExterne: z.boolean().default(false),
});

export async function POST(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  try {
    const user = await requireUser(request);

    const quota = await rateLimitDistributed(`entrainement-ia:envoyer:${user.uid}`, { limit: 10, windowMs: 60_000 });
    if (!quota.allowed) {
      throw new HttpError(429, "Trop d'envois d'IA — patientez une minute.");
    }

    const parse = DemandeEnvoi.safeParse(await request.json());
    if (!parse.success) {
      throw new HttpError(400, "Requête d'envoi invalide (nom 3-60, code source 20-524288 caractères).", "INVALID_REQUEST");
    }

    const { plan, budget } = await verifierBudget(user.uid);
    const resultat = await envoyerIA(user.uid, { ...parse.data, budget });
    return NextResponse.json({ ok: true, plan, budgetMaxDossiers: budget.maxDossiers, ...resultat }, { headers: { "x-request-id": requestId } });
  } catch (erreur) {
    if (erreur instanceof ErreurEntrainement) {
      return NextResponse.json(
        { error: erreur.message, code: "ENTRAINEMENT_IA_REFUS", requestId },
        { status: 403, headers: { "x-request-id": requestId } },
      );
    }
    return NextResponse.json(
      { ...errorBody(erreur, "Envoi de l'IA impossible"), requestId },
      { status: errorStatus(erreur, 500), headers: { "x-request-id": requestId } },
    );
  }
}
