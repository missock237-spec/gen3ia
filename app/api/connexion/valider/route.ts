import { NextResponse } from "next/server";
import { z } from "zod";

import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { logger } from "@/lib/observability/logger";
import { verifierReponse, appliquerIssue, type ClicNormalise } from "@/lib/connexion-cognitive/defi";
import { emettreSession } from "@/lib/connexion-cognitive/session";
import { storeConnexionCognitive } from "@/lib/connexion-cognitive/store";

/**
 * CONNEXION COGNITIVE — VALIDATION (Phase 4, étapes 3-4).
 *
 * POST /api/connexion/valider { compteId, seed, clics }
 *
 * Vérification multi-critères : graine à usage unique (anti-rejeu) et
 * non expirée (TTL), séquence d'objets exacte (clic leurre ignoré si
 * signal LPN actif, position C mod 3), signature cinématique dans la
 * fenêtre calibrée. Succès → compteur C++ et ÉMISSION DE SESSION
 * (cookie + jeton) ; échec → échecs++, 3 consécutifs → verrouillage
 * exponentiel.
 */

const schemaClic = z.object({
  objetId: z.number().int().min(0).max(6),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  tMs: z.number().min(0).max(120_000),
  dureeAppuiMs: z.number().min(20).max(5000),
});

const schema = z.object({
  compteId: z.string().min(4),
  seed: z.string().min(16),
  clics: z.array(schemaClic).min(2).max(4),
});

export async function POST(request: Request): Promise<NextResponse> {
  const limite = await enforceRateLimit(`conn-cog-valider:${clientIp(request)}`, { limit: 20, windowMs: 300_000 });
  if (!limite.allowed) {
    return NextResponse.json({ erreur: "trop de validations" }, { status: 429, headers: { "retry-after": String(Math.ceil(limite.retryAfterMs / 1000)) } });
  }
  try {
    const corps = schema.parse(await request.json());
    const store = storeConnexionCognitive();
    const compte = await store.compteParId(corps.compteId);
    if (!compte) return NextResponse.json({ erreur: "compte inconnu" }, { status: 404 });

    // ÉTAPE 3 — la graine est CONSOMMÉE ici (usage unique, anti-rejeu).
    const defi = await store.consommerDefi(corps.seed);
    if (!defi || defi.compteId !== corps.compteId) {
      return NextResponse.json({ erreur: "graine inconnue, expirée ou déjà utilisée" }, { status: 400 });
    }

    const resultat = verifierReponse(defi, compte, corps.clics as ClicNormalise[], false);

    // ÉTAPE 4 — incrémentation / verrouillage, puis émission de session.
    const issue = appliquerIssue(compte, resultat);
    const compteMisAJour = { ...compte, compteurC: issue.compteurC, echecsConsecutifs: issue.echecsConsecutifs, verrouilleJusqua: issue.verrouilleJusqua };
    await store.enregistrerCompte(compteMisAJour);

    if (!resultat.succes) {
      logger.warn({ event: "conn-cog-echec", compteId: compte.id, raisons: resultat.raisons, echecs: issue.echecsConsecutifs });
      return NextResponse.json({
        ok: false,
        raisons: resultat.raisons,
        echecsConsecutifs: issue.echecsConsecutifs,
        verrouille: issue.verrouille,
      }, { status: 200 });
    }

    const session = emettreSession(compteMisAJour);
    logger.info({ event: "conn-cog-succes", compteId: compte.id, c: issue.compteurC, lpn: resultat.details.lpnActif });
    return NextResponse.json(
      {
        ok: true,
        compteurConnexionsReussies: issue.compteurC,
        jeton: session.jeton,
        expJeton: session.expJeton,
        message: "Connexion cognitive réussie — session ouverte.",
      },
      { headers: { "set-cookie": session.cookieHeader } },
    );
  } catch (err) {
    return NextResponse.json({ erreur: "validation impossible", detail: String(err) }, { status: 400 });
  }
}
