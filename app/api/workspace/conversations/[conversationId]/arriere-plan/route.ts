/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — ROUTE DE COLLECTION (session 10).                */
/*   POST : soumettre une tâche (idempotent, priorité appareil armée,   */
/*          dépôt immédiat chez l'ouvrier VPS avec bail d'appareil).    */
/*   GET  : balayage (repli des baux expirés, lecture des résultats VPS) */
/*          + LIVRAISON des résultats terminés dans le fil — c'est ici   */
/*          que « le résultat revient dans la conversation ».            */
/* ------------------------------------------------------------------ */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus } from "@/lib/security/http-errors";
import { clientIp } from "@/lib/security/rate-limit";
import { rateLimitDistributed } from "@/lib/cache/redis";

import { balayerConversation, configVps, creerClientVpsHttp } from "@/lib/arriere-plan/orchestrateur";
import { listerTaches, soumettreTache, transitionnerTache } from "@/lib/arriere-plan/entrepot";
import { etatFile, rangLivraison } from "@/lib/arriere-plan/file";
import { livrerTerminees } from "@/lib/arriere-plan/livraison";
import { DELAI_LOCATION_MS, TAILLE_QUESTION_MAX } from "@/lib/arriere-plan/types";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ conversationId: string }> };

const CorpsSchema = z.object({
  question: z.string().trim().min(1).max(TAILLE_QUESTION_MAX),
  // Clé d'idempotence du client : une même demande rejouée (réseau
  // instable, double clic) ne s'exécute JAMAIS deux fois.
  idempotenceKey: z.string().trim().min(8).max(128),
});

/** POST — soumettre une tâche d'arrière-plan. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  try {
    const user = await requireUser(request);
    const { conversationId } = await params;
    if (conversationId.length > 128) {
      return NextResponse.json({ error: "Identifiant de conversation invalide." }, { status: 400 });
    }
    const limite = await rateLimitDistributed(`arriere-plan-post:${user.uid}`, {
      limit: 10,
      windowMs: 5 * 60 * 1000,
    });
    if (!limite.allowed) {
      return NextResponse.json(
        { error: "Trop de tâches d'arrière-plan. Réessayez dans quelques minutes." },
        { status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil(limite.retryAfterMs / 1000))) } },
      );
    }
    const corps = CorpsSchema.parse(await request.json());
    const resultat = await soumettreTache({
      uid: user.uid,
      conversationId,
      question: corps.question,
      idempotenceKey: corps.idempotenceKey,
    });
    if (!resultat.ok) {
      const statut = resultat.raison === "plafond_taches" ? 429 : 400;
      const message =
        resultat.raison === "plafond_taches"
          ? "Plafond de tâches d'arrière-plan atteint. Terminez ou annulez des tâches en cours."
          : "Requête d'arrière-plan invalide.";
      return NextResponse.json({ error: message, raison: resultat.raison }, { status: statut });
    }
    // DÉPÔT IMMÉDIAT CHEZ L'OUVRIER VPS : le repli ne doit pas dépendre
    // d'une future requête. Le worker ne l'exécutera qu'à l'expiration du
    // bail (priorité appareil) — et sera purgé sans exécution si l'appareil
    // signale sa réussite. Best-effort : un échec réseau ici est rattrapé
    // par le balayage GET (qui repousse au prochain passage).
    const config = configVps();
    if (config && !resultat.dupliquee) {
      await creerClientVpsHttp(config)
        .soumettre(resultat.tache, Date.now() + DELAI_LOCATION_MS)
        .catch(() => null);
    }
    return NextResponse.json(
      { tache: resultat.tache, dupliquee: resultat.dupliquee, repliConfigure: Boolean(config) },
      { status: resultat.dupliquee ? 200 : 201 },
    );
  } catch (error) {
    return NextResponse.json(errorBody(error, "La tâche d'arrière-plan n'a pas pu être soumise."), {
      status: errorStatus(error, 400),
    });
  }
}

/** GET — balayage + livraison : le retour de l'utilisateur suffit à
 *  récupérer tous les résultats arrivés pendant son absence. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const user = await requireUser(request);
    const { conversationId } = await params;
    if (conversationId.length > 128) {
      return NextResponse.json({ error: "Identifiant de conversation invalide." }, { status: 400 });
    }
    const limite = await rateLimitDistributed(`arriere-plan-get:${user.uid}`, {
      limit: 120,
      windowMs: 5 * 60 * 1000,
    });
    if (!limite.allowed) {
      return NextResponse.json(
        { error: "Trop de lectures. Réessayez dans un instant." },
        { status: 429 },
      );
    }
    const taches = await listerTaches(user.uid, conversationId);
    const config = configVps();
    await balayerConversation(taches, {
      clientVps: config ? creerClientVpsHttp(config) : null,
      persister: (tache, vers, patch) =>
        transitionnerTache(user.uid, tache.id, { vers, patch }),
    });
    // Rellecture fraîche (le balayage a transité par la machine à états).
    const fraiches = await listerTaches(user.uid, conversationId);
    const livraison = await livrerTerminees(user.uid, conversationId, fraiches);
    const finales = await listerTaches(user.uid, conversationId);
    // OBSERVABILITÉ DE FILE (session 12) : numéro d'envoi + rang d'attente
    // de livraison par tâche, résumé global pour une UI professionnelle.
    const resume = etatFile(finales);
    return NextResponse.json({
      taches: finales.map((t) => ({
        id: t.id,
        etat: t.etat,
        executeur: t.executeur,
        createdAt: t.createdAt,
        erreur: t.erreur,
        sequence: typeof t.sequence === "number" ? t.sequence : null,
        rangLivraison: rangLivraison(t, finales),
      })),
      file: resume,
      livrees: livraison.livrees,
      idsLivrees: livraison.ids,
      teteBloquante: livraison.teteBloquante,
    });
  } catch (error) {
    return NextResponse.json(errorBody(error, "Le balayage d'arrière-plan a échoué."), {
      status: errorStatus(error, 500),
    });
  }
}
