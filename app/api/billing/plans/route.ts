import { verifyFirebaseRequest } from "@/lib/auth/firebase";
import { getPlanState } from "@/lib/billing/abonnements";
import { getAtelierState, ATELIER_ORDER, toPublicAtelierOffer, type AtelierOfferId } from "@/lib/billing/atelier";
import { PLAN_ORDER, toPublicPlan, type PlanId } from "@/lib/billing/plans";
import { captureServerException } from "@/lib/observability/sentry";

/**
 * GET /api/billing/plans
 *
 * Grille tarifaire Gen3ia (3 paliers de plateforme : gratuit / pro /
 * entreprise) + ATELIER GEN3 (abonnement individuel d'entraînement d'IA :
 * decouverte / standard / performance / complet) + état d'abonnement de
 * l'utilisateur authentifié. Un visiteur non connecté reçoit le catalogue
 * (purchasable indique si le produit Chariow est déjà configuré).
 */
export async function GET(request: Request) {
  try {
    let activePlan: PlanId | null = null;
    let activeAtelier: AtelierOfferId | null = null;
    let authenticated = false;
    try {
      const token = await verifyFirebaseRequest(request);
      authenticated = true;
      const [state, atelier] = await Promise.all([getPlanState(token.uid), getAtelierState(token.uid)]);
      activePlan = state.planId;
      activeAtelier = atelier.active ? atelier.level : null;
    } catch {
      // Catalogue public : l'authentification n'est pas requise pour consulter.
    }

    return Response.json({
      success: true,
      authenticated,
      activePlan,
      activeAtelier,
      plans: PLAN_ORDER.map((planId) => toPublicPlan(planId, activePlan)),
      atelier: ATELIER_ORDER.map((offerId) => toPublicAtelierOffer(offerId, activeAtelier)),
    });
  } catch (error) {
    captureServerException(error, { route: "billing.plans" });
    return Response.json({ error: "Impossible de charger la grille tarifaire." }, { status: 500 });
  }
}
