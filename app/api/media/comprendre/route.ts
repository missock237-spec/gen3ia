import { NextRequest, NextResponse } from "next/server";
import { protectRoute } from "@/lib/security/route-guard";
import { comprendreMedia, type ModeMedia } from "@/lib/neural/multimodal/comprehension-etendue";

export const runtime = "nodejs";

/**
 * /api/media/comprendre — compréhension multimodale ÉTENDUE d'un média
 * envoyé par l'utilisateur (audit 2026-12 — P0 « multimodalité »).
 *
 * Le navigateur envoie le média (multipart) ; le serveur analyse EN LOCAL,
 * sur quatre niveaux isolés :
 *   1. MESURES (luminance/contraste/bords pour l'image, RMS/spectre pour
 *      l'audio, SMIL pour la vidéo) ;
 *   2. LECTURE (OCR local Tesseract — texte écrit dans l'image) ;
 *   3. TRANSCRIPTION (ASR local Whisper — paroles du son) ;
 *   4. SÉMANTIQUE (catégorisation CLIP locale — ce que l'image montre).
 *
 * Aucun contenu média ne quitte la plateforme : OCR/ASR/CLIP tournent en
 * local (modèles téléchargés une fois puis mis en cache, doctrine kokoro).
 * Les étapes lourdes échouées sont rapportées honnêtement dans
 * `comprehension.echecs` — jamais de résultat partiel présenté comme complet.
 *
 * Sécurité : route protégée (session Firebase), rate limit resserré
 * (inférence locale coûteuse), taille plafonnée (25 Mo).
 */

const MAX_BYTES = 25 * 1024 * 1024;
const MODES: readonly ModeMedia[] = ["image", "audio", "video"];

export async function POST(request: NextRequest) {
  const guard = await protectRoute(request, { rateLimit: { limit: 30, windowMs: 5 * 60 * 1000 } });
  if (!guard.ok) return guard.response;

  try {
    const form = await request.formData();
    const media = form.get("media");
    const mode = String(form.get("mode") ?? "");
    const leger = String(form.get("leger") ?? "") === "1";
    const langueBrut = String(form.get("langue") ?? "auto");
    const langue: "fr" | "en" | "auto" = langueBrut === "fr" || langueBrut === "en" ? langueBrut : "auto";

    if (!MODES.includes(mode as ModeMedia)) {
      return NextResponse.json(
        { success: false, error: "Mode invalide (image, audio ou video requis)." },
        { status: 400 },
      );
    }
    if (!(media instanceof File) || media.size === 0) {
      return NextResponse.json(
        { success: false, error: "Média absent (champ « media » requis)." },
        { status: 400 },
      );
    }
    if (media.size > MAX_BYTES) {
      return NextResponse.json(
        { success: false, error: "Média trop volumineux (25 Mo max)." },
        { status: 413 },
      );
    }

    const buffer = Buffer.from(await media.arrayBuffer());
    const comprehension = await comprendreMedia(buffer, {
      mode: mode as ModeMedia,
      leger,
      langue,
    });

    return NextResponse.json({ success: true, comprehension });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Analyse impossible (format non pris en charge).";
    return NextResponse.json(
      { success: false, error: message },
      { status: 400 },
    );
  }
}
