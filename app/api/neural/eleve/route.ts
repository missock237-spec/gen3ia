import { NextRequest, NextResponse } from "next/server";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus, errorCode } from "@/lib/security/http-errors";
import { dernierRapport, entraînerEleve } from "@/lib/neural/eleve/entraineur-eleve";

/**
 * IA ÉLÈVE — gen3 entraîne une autre IA avec SA base de connaissances et
 * certifie l'entraînement par épreuve avant/après (demande utilisateur
 * 2026-12-10).
 *
 * GET  /api/neural/eleve → dernier rapport d'entraînement persisté
 *      (null si aucune session d'entraînement n'a encore eu lieu).
 * POST /api/neural/eleve → exécute le pipeline RÉEL complet : réunion de la
 *      base de connaissances de gen3 (corpus réels + paires enseignées par
 *      les utilisateurs), création d'un élève vierge, épreuve avant,
 *      entraînement sur 80 % de la base, épreuve après sur les 20 % tenus à
 *      l'écart, certification mesurée (avant ≤ 0,10 · après ≥ 0,60 ·
 *      gain ≥ 0,40) — refus motivé sinon. Rapport persisté (var/eleve/).
 *
 * Authentifié (le pipeline lit le cortex vivant et écrit un rapport) ;
 * réponse = le rapport complet, honnête, reproductible par graine.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    return NextResponse.json({ rapport: await dernierRapport() });
  } catch (error) {
    return NextResponse.json(errorBody(error), { status: errorStatus(error), headers: { "x-gen3ia-error-code": errorCode(error) } });
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireUser(request);
    const corps = (await request.json().catch(() => ({}))) as { graine?: unknown; avecRecherche?: unknown };
    const graine = typeof corps.graine === "number" && Number.isInteger(corps.graine) && corps.graine > 0 ? corps.graine : undefined;
    // Recherche autonome ACTIVÉE par défaut quand le système s'active (les
    // cinq patrons open source contribuent réellement au curriculum) ;
    // désactivable avec {"avecRecherche": false}.
    const avecRecherche = corps.avecRecherche === false ? false : true;
    const rapport = await entraînerEleve({ graine, avecRecherche });
    return NextResponse.json(rapport);
  } catch (error) {
    return NextResponse.json(errorBody(error), { status: errorStatus(error), headers: { "x-gen3ia-error-code": errorCode(error) } });
  }
}
