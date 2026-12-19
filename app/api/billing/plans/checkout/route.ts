import { verifyFirebaseRequest } from "@/lib/auth/firebase";
import { isPaymentProviderActive } from "@/lib/billing/payment-provider";
import { createChariowPlanCheckout } from "@/lib/billing/chariow";
import { WALLET_CURRENCY } from "@/lib/billing/wallet";
import { isKnownPlanId, planCheckoutMetadata, resolvePlanProductId, type PlanId } from "@/lib/billing/plans";
import {
  ATELIER_MINUTES_ADDON_ID,
  atelierCheckoutMetadata,
  atelierMinutesCheckoutMetadata,
  isKnownAtelierOfferId,
  resolveAtelierMinutesProductId,
  resolveAtelierProductId,
  type AtelierOfferId,
} from "@/lib/billing/atelier";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { appendSecurityAuditEvent } from "@/lib/security/security-audit";
import { errorBody, errorStatus } from "@/lib/security/http-errors";
import { captureServerException } from "@/lib/observability/sentry";

function appOrigin(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return new URL(request.url).origin;
}

/**
 * POST /api/billing/plans/checkout
 *
 * Ouvre une visite de paiement Chariow pour un abonnement à une offre Gen3ia
 * (grille tarifaire). La session est rattachée à la plateforme :
 *  - custom_metadata {gen3ia_product: plan_subscription, plan_id, user_id} —
 *    le webhook Pulse active l'accès au paiement ;
 *  - redirect_url → retour /billing?plan=success&planId=… ;
 *  - embed_origins → l'origine de la plateforme est déclarée à Chariow.
 *
 * Même contrat que /api/billing/topup : premier appel sans téléphone →
 * `requiresDetails: true`, le client renvoie phone:{number, country_code}.
 *
 * Chariow est la seule passerelle d'encaissement (lib/billing/payment-provider.ts)
 * : PAYMENT_PROVIDER ≠ chariow court-circuite la route (501).
 */
export async function POST(request: Request) {
  try {
    const token = await verifyFirebaseRequest(request);
    if (!isPaymentProviderActive()) {
      return Response.json(
        { error: "Passerelle de paiement désactivée : seule Chariow est supportée (PAYMENT_PROVIDER=chariow)." },
        { status: 501 },
      );
    }
    const planLimit = await enforceRateLimit(`billing-plan-checkout:${token.uid}`, { limit: 10, windowMs: 10 * 60 * 1000 });
    if (!planLimit.allowed) {
      return Response.json(
        { error: "Trop de tentatives d'abonnement. Reessayez plus tard." },
        { status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil(planLimit.retryAfterMs / 1000))) } },
      );
    }

    const body = await request.json().catch(() => ({}));
    // Trois axes achetables : planId (plateforme gratuit/pro/entreprise),
    // offerId (ATELIER GEN3 — entraînement d'IA individuel : standard /
    // performance / complet ; decouverte est gratuit et non achetable) ou
    // addonId (achat additionnel de MINUTES : atelier-minutes, 50 € = +1 000
    // min/mois au plan actuel).
    const bodyAddon = String(body?.addonId ?? "");
    const bodyOffer = String(body?.offerId ?? "");
    const bodyPlan = String(body?.planId ?? "");
    let offerId: AtelierOfferId | null = null;
    let planId: PlanId | null = null;
    let addonMinutes = false;
    if (bodyAddon) {
      if (bodyAddon !== ATELIER_MINUTES_ADDON_ID) {
        return Response.json({ error: "Achat additionnel inconnu." }, { status: 400 });
      }
      addonMinutes = true;
    } else if (bodyOffer) {
      if (!isKnownAtelierOfferId(bodyOffer) || bodyOffer === "decouverte") {
        return Response.json({ error: "Niveau Atelier inconnu ou non payant." }, { status: 400 });
      }
      offerId = bodyOffer;
    } else {
      if (!isKnownPlanId(bodyPlan) || bodyPlan === "gratuit") {
        return Response.json({ error: "Offre inconnue ou non payante." }, { status: 400 });
      }
      planId = bodyPlan;
    }

    const productId = addonMinutes
      ? resolveAtelierMinutesProductId()
      : offerId
        ? resolveAtelierProductId(offerId)
        : resolvePlanProductId(planId as PlanId);
    if (!productId) {
      return Response.json(
        { error: "Cette offre n'est pas encore ouverte au paiement. Réessayez bientôt." },
        { status: 409 },
      );
    }

    const targetId = addonMinutes ? ATELIER_MINUTES_ADDON_ID : offerId ?? (planId as PlanId);
    const checkoutMetadata = addonMinutes
      ? atelierMinutesCheckoutMetadata(token.uid)
      : offerId
        ? atelierCheckoutMetadata(offerId, token.uid)
        : planCheckoutMetadata(planId as PlanId, token.uid);

    await appendSecurityAuditEvent({
      userId: token.uid,
      executionId: `plan_checkout_${Date.now()}`,
      toolName: addonMinutes ? "billing.atelier.topup.checkout" : offerId ? "billing.atelier.checkout" : "billing.plan.checkout",
      event: "started",
      input: addonMinutes ? { addonId: ATELIER_MINUTES_ADDON_ID } : offerId ? { offerId } : { planId },
    });

    const email = token.email?.trim().toLowerCase();
    if (!email) {
      throw new Error("Your Gen3ia account must have an email address for Chariow checkout.");
    }

    const phoneNumber = String(body?.phone?.number ?? "").trim();
    const countryCode = String(body?.phone?.country_code ?? "").trim();
    if (!phoneNumber || !countryCode) {
      return Response.json({ success: true, mode: "checkout", requiresDetails: true });
    }

    const displayName = token.name?.trim() ?? "";
    const [firstName = "", ...restNames] = displayName.split(/\s+/).filter(Boolean);
    const fallbackName = email.split("@")[0]?.slice(0, 50) || "Gen3ia";

    const checkout = await createChariowPlanCheckout({
      productId,
      email,
      firstName: firstName || fallbackName,
      lastName: restNames.join(" ") || fallbackName,
      phoneNumber,
      countryCode,
      redirectUrl: `${appOrigin(request)}/billing?plan=success&target=${encodeURIComponent(targetId)}`,
      customerIp: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
      paymentCurrency: WALLET_CURRENCY,
      metadata: checkoutMetadata,
    });

    if (checkout.step === "already_purchased") {
      throw new Error(
        checkout.message ?? "Chariow indique que ce produit a déjà été acheté par ce compte.",
      );
    }
    if (checkout.step !== "payment" || !checkout.checkoutUrl) {
      throw new Error("Chariow n'a pas renvoyé d'URL de paiement pour cette offre.");
    }

    await appendSecurityAuditEvent({
      userId: token.uid,
      executionId: `plan_checkout_${Date.now()}`,
      toolName: addonMinutes
        ? "billing.atelier.topup.checkout"
        : offerId
          ? "billing.atelier.checkout"
          : "billing.plan.checkout",
      event: "completed",
      input: addonMinutes
        ? { addonId: ATELIER_MINUTES_ADDON_ID, saleId: checkout.saleId }
        : offerId
          ? { offerId, saleId: checkout.saleId }
          : { planId, saleId: checkout.saleId },
    });

    return Response.json({
      success: true,
      mode: "checkout",
      checkoutUrl: checkout.checkoutUrl,
      saleId: checkout.saleId,
    });
  } catch (error) {
    captureServerException(error, { route: "billing.plans.checkout" });
    return Response.json(errorBody(error, "Could not create plan checkout"), { status: errorStatus(error, 400) });
  }
}
