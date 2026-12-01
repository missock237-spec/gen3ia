import { NextResponse } from "next/server";
import { z } from "zod";

import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { logger } from "@/lib/observability/logger";
import { validerRegle, genererCodeSecours, chiffrerRegle } from "@/lib/connexion-cognitive/regle";
import type { RegleCognitive } from "@/lib/connexion-cognitive/selection";
import { storeConnexionCognitive, TTL_ENROLEMENT_MS, type EnrolementEnCours } from "@/lib/connexion-cognitive/store";

/**
 * CONNEXION COGNITIVE — ENRÔLEMENT, ÉTAPE 1 (Phase 1, mission).
 *
 * POST /api/connexion/enrolement/init
 * { etiquete, regle: { principal, secondaire, gestuel }, positionLeurre }
 *
 * L'utilisateur CHOISIT sa règle (3 briques). C'est le seul moment où la
 * règle transite (HTTPS) — elle est chiffrée IMMÉDIATEMENT côté serveur
 * (AES-256-GCM, clé maître dédiée) et ne repart jamais vers le client.
 * Le code de secours (récupération hors-bande, Phase 5) est retourné
 * UNE SEULE FOIS, haché en base.
 * Réponse : id d'enrôlement + code de secours + 4 graines de scènes
 * d'entraînement (3-5 exigées par la mission ; 4 dont 1 avec signal LPN).
 */

const schema = z.object({
  etiquete: z.string().min(1).max(40),
  regle: z.object({
    principal: z.object({ attribut: z.string(), sens: z.enum(["min", "max"]) }),
    secondaire: z.object({ attribut: z.string(), sens: z.enum(["min", "max"]) }),
    gestuel: z.object({
      type: z.enum(["appui_long", "toucher_rapide"]),
      objet: z.enum(["premier", "second"]),
      dureeMs: z.number().min(150).max(1500),
    }),
  }),
  positionLeurre: z.enum(["apres_premier", "avant_dernier"]),
});

export async function POST(request: Request): Promise<NextResponse> {
  const limite = await enforceRateLimit(`conn-cog-init:${clientIp(request)}`, { limit: 5, windowMs: 3600_000 });
  if (!limite.allowed) {
    return NextResponse.json({ erreur: "trop de demandes d'enrôlement" }, { status: 429, headers: { "retry-after": String(Math.ceil(limite.retryAfterMs / 1000)) } });
  }
  try {
    const corps = schema.parse(await request.json());
    const regle = validerRegle(corps.regle as RegleCognitive);
    const store = storeConnexionCognitive();
    const id = await store.creerCompteId();

    // Chiffrement IMMÉDIAT — la règle ne vit plus jamais en clair côté serveur.
    const regleChiffree = chiffrerRegle(regle, id);
    const { code, hash } = genererCodeSecours();

    // 4 scènes d'entraînement : graines serveur (les scènes sont générées
    // à la demande par /enrolement/scene — solvables avec cette règle).
    const grainesScenes = Array.from({ length: 4 }, (_, i) => `entr-${id}-${i}-${Math.random().toString(36).slice(2, 10)}`);

    const enrolement: EnrolementEnCours = {
      id,
      etiquete: corps.etiquete,
      regleChiffree,
      positionLeurre: corps.positionLeurre,
      codeSecoursHash: hash,
      grainesScenes,
      reussies: 0,
      dureesAppuiMs: [],
      creeLe: Date.now(),
    };
    await store.enregistrerEnrolement(enrolement);

    logger.info({ event: "conn-cog-enrolement-init", compteId: id });
    return NextResponse.json({
      ok: true,
      enrolementId: id,
      /** Code de secours : affiché UNE FOIS, jamais réexpédié. */
      codeSecours: code,
      grainesScenes,
      expireDansMs: TTL_ENROLEMENT_MS,
    });
  } catch (err) {
    logger.warn({ event: "conn-cog-enrolement-init-erreur", erreur: String(err) });
    return NextResponse.json({ erreur: err instanceof z.ZodError ? "paramètres d'enrôlement invalides" : "enrôlement refusé" }, { status: 400 });
  }
}
