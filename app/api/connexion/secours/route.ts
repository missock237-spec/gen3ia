import { NextResponse } from "next/server";
import { z } from "zod";

import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { logger } from "@/lib/observability/logger";
import { verifierCodeSecours } from "@/lib/connexion-cognitive/regle";
import { storeConnexionCognitive } from "@/lib/connexion-cognitive/store";

/**
 * CONNEXION COGNITIVE — RÉCUPÉRATION HORS-BANDE (Phase 5).
 *
 * POST /api/connexion/secours { compteId, code }
 *
 * Le code de secours (généré à l'enrôlement, affiché une seule fois)
 * permet de : resynchroniser le compteur d'état C, lever le
 * verrouillage, et SUPPRIMER la règle chiffrée pour autoriser un
 * ré-enrôlement en cas d'oubli de la règle mentale. Le compte lui-même
 * est conservé (même id, même historique d'audit).
 */

const schema = z.object({
  compteId: z.string().min(4),
  code: z.string().min(10).max(30),
});

export async function POST(request: Request): Promise<NextResponse> {
  const limite = await enforceRateLimit(`conn-cog-secours:${clientIp(request)}`, { limit: 5, windowMs: 900_000 });
  if (!limite.allowed) {
    return NextResponse.json({ erreur: "trop de tentatives de secours — réessayez plus tard" }, { status: 429 });
  }
  try {
    const corps = schema.parse(await request.json());
    const store = storeConnexionCognitive();
    const compte = await store.compteParId(corps.compteId);
    if (!compte) return NextResponse.json({ erreur: "compte inconnu" }, { status: 404 });

    if (!verifierCodeSecours(corps.code, compte.codeSecoursHash)) {
      logger.warn({ event: "conn-cog-secours-echec", compteId: compte.id });
      return NextResponse.json({ ok: false, erreur: "code de secours invalide" }, { status: 200 });
    }

    // Resynchronisation complète : C remis à zéro (l'utilisateur rejoue
    // le cycle de variantes depuis le début), verrouillage levé, règle
    // effacée → le compte doit être RÉ-ENRÔLÉ (même id conservé).
    await store.enregistrerCompte({
      ...compte,
      compteurC: 0,
      echecsConsecutifs: 0,
      verrouilleJusqua: 0,
      regleChiffree: { iv: "RESET", donnees: "RESET", tag: "RESET" },
    });
    logger.info({ event: "conn-cog-secours-ok", compteId: compte.id });
    return NextResponse.json({
      ok: true,
      message: "Compteur resynchronisé et verrouillage levé. Ré-enrôlement requis pour définir une nouvelle règle mentale.",
      reEnrolementRequis: true,
    });
  } catch (err) {
    return NextResponse.json({ erreur: "secours indisponible", detail: String(err) }, { status: 400 });
  }
}
