import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorStatus } from "@/lib/security/http-errors";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { requiertCreditsOu402 } from "@/lib/billing/effort";
import { logger } from "@/lib/observability/logger";

/**
 * VIDÉO CINÉMATOGRAPHIQUE GEN3 (session 15) — soumission d'un brief ciné.
 *
 * Le pipeline s'exécute SUR LE SERVEUR NEURONAL (VPS 8 Go sans GPU) via
 * l'orchestrateur 24/7 : file `gen3ia:queue:video`, moteur « cine »
 * (training/gen3-video-cine — Hugging Face local, gouverneur d'énergie,
 * cap 90 s REFUSÉ au-delà, jamais tronqué).
 *
 * Cette route : authentification + quotas + validation STRICTE du brief
 * (les mêmes règles que le storyboard Python, posées AVANT la file pour
 * refuser sans consommer d'énergie) + proxy vers l'orchestrateur.
 * Configuration : ORCHESTRATEUR_VIDEO_URL + ORCHESTRATEUR_CLE (refus 503
 * propre si le serveur vidéo n'est pas configuré — jamais de fausse file).
 */
export const dynamic = "force-dynamic";

const PersonnageSchema = z.object({
  nom: z.string().trim().min(1).max(60),
  genre: z.enum(["homme", "femme"]),
  espece: z.enum(["humain", "felin", "canin", "oiseau", "dragon", "robot", "cheval", "ours"]),
  description: z.string().trim().min(1).max(300),
});

const LigneSchema = z.object({
  personnage: z.string().trim().min(1).max(60),
  texte: z.string().trim().min(1).max(300),
  voix_off: z.boolean().optional(),
});

const SceneSchema = z.object({
  duree: z.number().int().min(2).max(10),
  action: z.string().trim().min(1).max(400),
  dialogue: z.array(LigneSchema).max(3).optional(),
  ambiance: z.string().trim().max(120).optional(),
});

const CineSchema = z
  .object({
    titre: z.string().trim().min(1).max(120),
    theme: z.string().trim().min(1).max(600),
    duree: z.number().int().min(2).max(90), // CAP 1 min 30 (exigence propriétaire)
    style: z.string().trim().max(200).optional(),
    mode: z.enum(["eco", "standard", "premium"]).default("standard"),
    personnages: z.array(PersonnageSchema).max(6).default([]),
    scenes: z.array(SceneSchema).max(9).optional(),
  })
  .refine((donnees) => !donnees.scenes || donnees.scenes.reduce((somme, s) => somme + s.duree, 0) <= 90, {
    message: "La somme des scènes dépasse le cap de 90 secondes.",
  });

function configurationOrchestrateur(): { url: string; cle: string } | null {
  const url = process.env.ORCHESTRATEUR_VIDEO_URL?.trim();
  const cle = process.env.ORCHESTRATEUR_CLE?.trim();
  if (!url || !cle) return null;
  return { url: url.replace(/\/$/, ""), cle };
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser(request);

    const limite = await enforceRateLimit(`media-cine:${user.uid}`, {
      limit: 10,
      windowMs: 30 * 60 * 1000,
    });
    if (!limite.allowed) {
      return NextResponse.json(
        { error: "Trop de demandes de films. Réessayez plus tard." },
        { status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil(limite.retryAfterMs / 1000))) } },
      );
    }

    const garde = await requiertCreditsOu402({
      userId: user.uid,
      effort: "media_video",
      reference: `media_cine_${user.uid}_${Date.now()}`,
    });
    if (garde) return garde;

    const brief = CineSchema.parse(await request.json());

    const orchestrateur = configurationOrchestrateur();
    if (!orchestrateur) {
      return NextResponse.json(
        { error: "Le serveur de génération vidéo n'est pas configuré (VPS 8 Go requis)." },
        { status: 503 },
      );
    }

    const reponse = await fetch(`${orchestrateur.url}/jobs`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": orchestrateur.cle,
        "idempotency-key": `cine_${user.uid}_${brief.titre.slice(0, 40)}_${brief.duree}`,
      },
      body: JSON.stringify({
        modality: "video",
        // Un film entier = travail long : voie normale (pas de famine des petites tâches).
        priority: 7,
        payload: { moteur: "cine", mode: brief.mode, brief },
        metadata: { uid: user.uid, service: "media-cine" },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!reponse.ok) {
      const detail = await reponse.text().catch(() => "");
      logger.warn({ service: "media-cine", statut: reponse.status, detail: detail.slice(0, 200) }, "orchestrateur a refusé le job vidéo");
      return NextResponse.json({ error: "La file de génération a refusé la demande." }, { status: 502 });
    }

    const file = (await reponse.json()) as { job_id?: string; status?: string; status_url?: string };
    return NextResponse.json(
      {
        soumis: true,
        job_id: file.job_id ?? null,
        statut: file.status ?? "queued",
        message: "Film accepté par le serveur neuronal. Durée finale ≤ 90 s, rapport d'énergie fourni à la livraison.",
      },
      { status: 202 },
    );
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Brief invalide." }, { status: errorStatus(error) });
  }
}

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    const job_id = request.nextUrl.searchParams.get("job_id") ?? "";
    if (!/^[0-9a-f-]{8,64}$/i.test(job_id)) {
      return NextResponse.json({ error: "job_id invalide." }, { status: 400 });
    }
    const orchestrateur = configurationOrchestrateur();
    if (!orchestrateur) {
      return NextResponse.json({ error: "Le serveur de génération vidéo n'est pas configuré." }, { status: 503 });
    }
    const reponse = await fetch(`${orchestrateur.url}/jobs/${encodeURIComponent(job_id)}`, {
      headers: { "x-api-key": orchestrateur.cle },
      signal: AbortSignal.timeout(10_000),
    });
    if (!reponse.ok) {
      return NextResponse.json({ error: "Job introuvable." }, { status: reponse.status });
    }
    const etat = await reponse.json();
    return NextResponse.json(etat);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Statut indisponible." }, { status: errorStatus(error) });
  }
}
