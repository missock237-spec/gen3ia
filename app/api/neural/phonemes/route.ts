import { NextRequest, NextResponse } from "next/server";

import { protectRoute } from "@/lib/security/route-guard";
import { phonemiserTexte } from "@/lib/neural/tts-local";

export const runtime = "nodejs";

/**
 * POST /api/neural/phonemes — phonémisation espeak-ng LOCALE (aucun réseau).
 *
 * Utilisée par le moteur voix WebGPU du NAVIGATEUR (lib/neural/webgpu/
 * voice-engine — Kokoro vendu, servi en /models/kokoro) : le navigateur
 * n'embarque pas espeak-ng, la phonémisation est faite côté serveur par le
 * même module que le TTS local (lib/neural/tts-local.phonemiserTexte).
 * Même chaîne, même vocabulaire Kokoro — réplique fidèle.
 *
 * Entrée : { texte, langue? } (langue : "fr-fr" | "en-us" | "en-gb").
 * Sortie : { success, phonèmes, langue }.
 */
export async function POST(request: NextRequest) {
  const guard = await protectRoute(request);
  if (!guard.ok) return guard.response;

  try {
    const body = (await request.json()) as { texte?: unknown; langue?: unknown };
    const texte = typeof body.texte === "string" ? body.texte.slice(0, 4000) : "";
    const langue = body.langue === "en-us" || body.langue === "en-gb" ? body.langue : "fr-fr";
    if (!texte.trim()) {
      return NextResponse.json(
        { success: false, error: "texte requis." },
        { status: 400 },
      );
    }
    const phonèmes = phonemiserTexte(texte, langue);
    return NextResponse.json({ success: true, phonèmes, langue });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Phonémisation locale impossible" },
      { status: 503 },
    );
  }
}
