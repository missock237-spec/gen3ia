import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus, HttpError } from "@/lib/security/http-errors";
import { rateLimitDistributed } from "@/lib/cache/redis";
import { requiertCreditsOu402 } from "@/lib/billing/effort";
import { ErreurNavigateur, visiterUrl } from "@/lib/navigateur/moteur";

/* ------------------------------------------------------------------ */
/* API NAVIGATEUR GEN3 — POST /api/navigateur/visiter                   */
/* ------------------------------------------------------------------ */
/* Le point d'accès REST du navigateur web intégré (demande             */
/* propriétaire 2026-12-17) : la page /navigateur et les modules         */
/* serveur y demandent la visite RÉELLE d'une page web.                  */
/*   · authentification obligatoire (requireUser) ;                     */
/*   · quota dé distribué (20 visites/minute/utilisateur) ;             */
/*   · EFFORT de requête facturé sur les crédits journaliers :           */
/*     « chat_outils » (3 crédits/jour — outil de lecture assistée),     */
/*     recharge automatique à épuisement sinon 402 ;                    */
/*   · sécurité SSRF complète dans le moteur (assertPublicHttpUrl à     */
/*     chaque saut, ports web uniquement, corps plafonné).               */
/* Statut HTTP d'une page (404…) n'est PAS une erreur d'API : la page    */
/* est renvoyée avec ok=false et le statut réel — honnêteté.             */

const DemandeVisite = z.object({
  url: z.string().min(4).max(2048),
});

/** Statut HTTP canonique par code d'erreur du moteur. */
const STATUTS_ERREUR: Record<string, number> = {
  URL_INVALIDE: 400,
  HOTE_PRIVE: 403,
  PORT_REFUSE: 400,
  REDIRECTIONS_EXCESSIVES: 502,
  DUREE_DEPASSEE: 504,
  RESEAU: 502,
};

export async function POST(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  try {
    const user = await requireUser(request);

    const quota = await rateLimitDistributed(`navigateur:visiter:${user.uid}`, {
      limit: 20,
      windowMs: 60_000,
    });
    if (!quota.allowed) {
      throw new HttpError(
        429,
        "Trop de visites : patientez un instant avant la prochaine.",
        "RATE_LIMITED",
      );
    }

    const corps = (await request.json().catch(() => null)) as unknown;
    const parse = DemandeVisite.safeParse(corps);
    if (!parse.success) {
      throw new HttpError(400, "Requête de visite invalide (url attendue, max 2048 caractères).", "INVALID_REQUEST");
    }

    // EFFORT (demande utilisateur) : 3 crédits/jour par visite de page.
    const garde = await requiertCreditsOu402({
      userId: user.uid,
      effort: "chat_outils",
      reference: `navigateur_visiter_${user.uid}_${randomUUID()}`,
      metadata: { requestId, url: parse.data.url.slice(0, 300) },
    });
    if (garde) return garde;

    const page = await visiterUrl(parse.data.url);
    return NextResponse.json({ page, requestId }, { headers: { "x-request-id": requestId } });
  } catch (error) {
    if (error instanceof ErreurNavigateur) {
      const statut = STATUTS_ERREUR[error.code] ?? 502;
      return NextResponse.json(
        { error: error.message, code: `NAVIGATEUR_${error.code}`, requestId },
        { status: statut, headers: { "x-request-id": requestId } },
      );
    }
    return NextResponse.json(
      { ...errorBody(error, "Visite de page impossible"), requestId },
      { status: errorStatus(error, 500), headers: { "x-request-id": requestId } },
    );
  }
}
