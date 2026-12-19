/**
 * VOIX INTERNE gen3 (retrait HuggingFace, 2026-12-11) : synthèse vocale
 * directe SANS aucun espace/provider Hugging Face. Le corps passe par
 * professeurVoixEspace dont le moteur est désormais interne (chunking +
 * concaténation mp3, voir professeur-media.ts) — signature simple pour les
 * clients (essaim, chat vocal) : POST { texte, vitesse? } → audio/mpeg.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/security/authenticated-request";
import { errorStatus } from "@/lib/security/http-errors";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { professeurVoix } from "@/lib/neural/professeur-media";
import { requiertCreditsOu402 } from "@/lib/billing/effort";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const limit = await enforceRateLimit(`voix-interne:${user.uid}`, { limit: 40, windowMs: 5 * 60 * 1000 });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Trop de synthèses rapprochées. Réessayez dans quelques instants." },
        { status: 429, headers: { "retry-after": String(Math.ceil((limit.retryAfterMs ?? 60_000) / 1000)) } },
      );
    }
    // EFFORT DE REQUÊTE (demande utilisateur) : 15 crédits/jour par synthèse.
    const garde = await requiertCreditsOu402({
      userId: user.uid,
      effort: "media_voix",
      reference: `media_voix_${user.uid}_${Date.now()}`,
    });
    if (garde) return garde;
    const body = (await request.json()) as { texte?: string; vitesse?: number };
    const texte = (body.texte ?? "").trim();
    if (texte.length < 2) {
      return NextResponse.json({ error: "Texte trop court pour la synthèse vocale." }, { status: 400 });
    }
    const œuvre = await professeurVoix({ texte, vitesse: body.vitesse ?? 1 });
    return new NextResponse(new Uint8Array(œuvre.buffer), {
      status: 200,
      headers: {
        "content-type": œuvre.mime,
        "cache-control": "private, max-age=3600",
        "x-moteur": String((œuvre.meta as { moteur?: string })?.moteur ?? "gen3-interne"),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Synthèse vocale impossible." },
      { status: errorStatus(error, 400) },
    );
  }
}
