import { NextResponse } from "next/server";
import { z } from "zod";

import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { logger } from "@/lib/observability/logger";
import { dechiffrerRegle } from "@/lib/connexion-cognitive/regle";
import { finaliserEnrolement } from "@/lib/connexion-cognitive/defi";
import { storeConnexionCognitive } from "@/lib/connexion-cognitive/store";

/**
 * CONNEXION COGNITIVE — ENRÔLEMENT, ÉTAPE 4 : finalisation.
 *
 * POST /api/connexion/enrolement/finaliser { enrolementId }
 *
 * Exige ≥ 3 scènes d'entraînement réussies (mission : 3 à 5). Crée le
 * compte avec : règle chiffrée, tolérance calibrée (médiane ± écart des
 * appuis mesurés sur les scènes RÉELLES de l'utilisateur), convention de
 * clic leurre, hash du code de secours. L'enrôlement en cours est
 * détruit après consommation.
 */

const schema = z.object({ enrolementId: z.string().min(4) });

export async function POST(request: Request): Promise<NextResponse> {
  const limite = await enforceRateLimit(`conn-cog-final:${clientIp(request)}`, { limit: 10, windowMs: 3600_000 });
  if (!limite.allowed) return NextResponse.json({ erreur: "trop de demandes" }, { status: 429 });
  try {
    const corps = schema.parse(await request.json());
    const store = storeConnexionCognitive();
    const enrolement = await store.enrolementParId(corps.enrolementId);
    if (!enrolement) return NextResponse.json({ erreur: "enrôlement introuvable ou expiré" }, { status: 404 });
    if (enrolement.reussies < 3) {
      return NextResponse.json({ erreur: `scènes d'entraînement insuffisantes (${enrolement.reussies}/3)` }, { status: 400 });
    }

    const regle = dechiffrerRegle(enrolement.regleChiffree, enrolement.id);
    const { compte } = finaliserEnrolement({
      id: enrolement.id,
      etiquete: enrolement.etiquete,
      regle,
      dureesAppuiMs: enrolement.dureesAppuiMs,
      positionLeurre: enrolement.positionLeurre,
    });
    await store.enregistrerCompte(compte);
    await store.supprimerEnrolement(enrolement.id);

    logger.info({ event: "conn-cog-enrolement-finalise", compteId: compte.id, toleranceMs: compte.tolerance });
    return NextResponse.json({
      ok: true,
      compteId: compte.id,
      etiquete: compte.etiquete,
      tolerance: compte.tolerance,
      message: "Enrôlement terminé — votre règle mentale est enregistrée et chiffrée côté serveur.",
    });
  } catch (err) {
    return NextResponse.json({ erreur: "finalisation impossible", detail: String(err) }, { status: 400 });
  }
}
