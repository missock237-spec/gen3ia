import { verifyFirebaseRequest } from "@/lib/auth/firebase";
import { getCreditState, toPublicCreditState } from "@/lib/billing/credits";
import { errorBody, errorStatus } from "@/lib/security/http-errors";
import { captureServerException } from "@/lib/observability/sentry";

/**
 * GET /api/billing/credits
 *
 * État des CRÉDITS D'UTILISATION du compte (limiteur d'usage) : pot de la
 * période de 30 jours en cours, consommation, réservations en cours, reste
 * disponible, et paramètres de RECHARGE AUTOMATIQUE (achat d'un nouveau pot
 * depuis le portefeuille quand le pot ne couvre plus l'usage — demandé par
 * l'utilisateur). Authentification requise.
 */
export async function GET(request: Request) {
  try {
    const token = await verifyFirebaseRequest(request);
    const state = await getCreditState(token.uid);
    return Response.json({
      success: true,
      credits: toPublicCreditState(state),
      // Rappel du tarif clé API (demande utilisateur : 5 € / 1 milliard de tokens).
      apiTariff: "5,00 € / 1 milliard de tokens entrant et sortant",
    });
  } catch (error) {
    captureServerException(error, { route: "billing.credits" });
    return Response.json(errorBody(error, "Could not load credits"), { status: errorStatus(error, 400) });
  }
}
