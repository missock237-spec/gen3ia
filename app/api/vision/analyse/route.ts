import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
// MOTEUR DE VISION AVANCÉE GEN3 (mandat 2026-12-14) : POST {url|image_base64,
// profondeur?, segments?} → analyse Depth-Anything V2 (profondeur/structure
// spatiale) + SAM ViT-B (segmentation d'objets) exécutée par le moteur-vision
// installé sur le VPS. Ouverte à tout utilisateur CONNECTÉ (requireUser) —
// le moteur lui-même reste localhost-only ; rate limit serré (inférences CPU).
import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus } from "@/lib/security/http-errors";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { analyserImageAvancee, resumeVision } from "@/lib/neural/multimodal/vision-avancee";
import { requiertCreditsOu402 } from "@/lib/billing/effort";

export async function POST(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  try {
    const user = await requireUser(request);
    const limit = await enforceRateLimit(`vision-analyse:${user.uid}`, { limit: 10, windowMs: 60 * 60 * 1000 });
    if (!limit.allowed) {
      return NextResponse.json({ error: "Limite d'analyses vision atteinte (10/h), réessayez plus tard.", requestId }, { status: 429 });
    }
    // EFFORT DE REQUÊTE (demande utilisateur) : 5 crédits/jour par analyse.
    const garde = await requiertCreditsOu402({
      userId: user.uid,
      effort: "vision",
      reference: `vision_${user.uid}_${requestId}`,
    });
    if (garde) return garde;
    const demande = (await request.json()) as {
      url?: string;
      image_base64?: string;
      profondeur?: boolean;
      segments?: boolean;
    };
    if (!demande.url && !demande.image_base64) {
      return NextResponse.json({ error: "Source requise : url ou image_base64", requestId }, { status: 400 });
    }
    const analyse = await analyserImageAvancee({
      ...(demande.url ? { url: demande.url } : {}),
      ...(demande.image_base64 ? { buffer: Buffer.from(demande.image_base64, "base64") } : {}),
      ...(demande.profondeur !== undefined ? { profondeur: demande.profondeur } : {}),
      ...(demande.segments !== undefined ? { segments: demande.segments } : {}),
    });
    return NextResponse.json(
      { analyse: resumeVision(analyse), requestId },
      { headers: { "x-request-id": requestId } },
    );
  } catch (error) {
    return NextResponse.json({ ...errorBody(error, "Analyse vision indisponible (moteur-vision en repli)"), requestId }, { status: errorStatus(error) });
  }
}
