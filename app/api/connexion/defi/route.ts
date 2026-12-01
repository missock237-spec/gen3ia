import { NextResponse } from "next/server";
import { z } from "zod";

import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { logger } from "@/lib/observability/logger";
import { creerDefi, estVerrouille, TTL_DEFI_MS } from "@/lib/connexion-cognitive/defi";
import { storeConnexionCognitive } from "@/lib/connexion-cognitive/store";

/**
 * CONNEXION COGNITIVE — DÉFI (Phase 4, étape 1 : demande de défi).
 *
 * POST /api/connexion/defi { compteId }
 *
 * Le serveur : vérifie le verrouillage, génère une graine CSPRNG unique,
 * l'associe à l'état courant C, détermine l'état (adversaire alterné,
 * bruit LPN ~1/3, rotation par C), génère la scène DÉTERMINISTEMENT et
 * la résout en miroir. La scène + graine (TTL 18 s) partent au client ;
 * la réponse attendue ne quitte JAMAIS le serveur.
 */

const schema = z.object({ compteId: z.string().min(4) });

export async function POST(request: Request): Promise<NextResponse> {
  const limite = await enforceRateLimit(`conn-cog-defi:${clientIp(request)}`, { limit: 20, windowMs: 300_000 });
  if (!limite.allowed) {
    return NextResponse.json({ erreur: "trop de défis demandés" }, { status: 429, headers: { "retry-after": String(Math.ceil(limite.retryAfterMs / 1000)) } });
  }
  try {
    const corps = schema.parse(await request.json());
    const store = storeConnexionCognitive();
    const compte = await store.compteParId(corps.compteId);
    if (!compte) return NextResponse.json({ erreur: "compte de connexion cognitive inconnu" }, { status: 404 });

    if (estVerrouille(compte)) {
      const secondes = Math.ceil((compte.verrouilleJusqua - Date.now()) / 1000);
      return NextResponse.json({ erreur: `compte verrouillé (trop d'échecs) — réessayez dans ${secondes} s`, verrouille: true }, { status: 423 });
    }

    await store.purgerExpirees();
    const defi = creerDefi(compte, compte.compteurC + compte.echecsConsecutifs);
    await store.enregistrerDefi(defi);

    logger.info({ event: "conn-cog-defi", compteId: compte.id, lpn: defi.etatScene.lpnActif, mode: defi.etatScene.modeAdversaire });
    return NextResponse.json({
      ok: true,
      compteId: compte.id,
      seed: defi.seed,
      ttlMs: TTL_DEFI_MS,
      /** Scène complète (rendu client déterministe) — SANS la réponse attendue. */
      scene: defi.scene,
    });
  } catch (err) {
    return NextResponse.json({ erreur: "défi indisponible", detail: String(err) }, { status: 400 });
  }
}
