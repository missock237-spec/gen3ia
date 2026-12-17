import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus } from "@/lib/security/http-errors";
import { listerFournisseursDatasets, MODALITES_DATASETS } from "@/lib/training/fournisseurs-datasets";

/* ------------------------------------------------------------------ */
/* GET /api/training/fournisseurs-datasets                              */
/* ------------------------------------------------------------------ */
/* Le catalogue des 10 fournisseurs de datasets gratuits servant à       */
/* entraîner les modèles IA des utilisateurs (demande propriétaire       */
/* 2026-12-17). Données statiques officielles : aucune donnée privée,    */
/* aucun tiers appelé — la route exige une session (cohérence du Studio)  */
/* et répond immédiatement.                                             */
export async function GET(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  try {
    await requireUser(request);
    const fournisseurs = listerFournisseursDatasets();
    return NextResponse.json(
      { fournisseurs, total: fournisseurs.length, modalites: MODALITES_DATASETS, requestId },
      { headers: { "x-request-id": requestId } },
    );
  } catch (error) {
    return NextResponse.json(
      { ...errorBody(error, "Catalogue des fournisseurs de datasets indisponible"), requestId },
      { status: errorStatus(error, 500), headers: { "x-request-id": requestId } },
    );
  }
}
