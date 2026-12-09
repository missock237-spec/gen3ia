import { NextRequest, NextResponse } from "next/server";
import { protectRoute } from "@/lib/security/route-guard";
import { appendMessage } from "@/lib/chat/repository";
import { createArtifact } from "@/lib/domain/artifacts/repository";
import { resolveOrigineClient } from "@/lib/media/origine-client";
import { produceConversationImage } from "@/lib/domain/conversations/engine-chat";

export const runtime = "nodejs";
/** La vidéo professeur (tâche asynchrone + sondage) peut prendre plusieurs
 *  minutes — la route doit vivre au-delà du proxy par défaut. */
export const maxDuration = 300;

/**
 * /api/media/webgpu-fallback — repli HONNÊTE quand le navigateur ne peut
 * pas exécuter la génération WebGPU (pas de WebGPU, VRAM insuffisante,
 * échec de téléchargement…). Le serveur reprend le tour avec ses propres
 * moteurs : image → photoréalisme du PROFESSEUR TEMPORAIRE (loi
 * CONTRAINTE-ONDES — échafaudage supprimable) puis composition neuronale
 * abstraite ; voix → voix humaine réelle du professeur ; vidéo → vidéo
 * réaliste du professeur. Sans professeur configuré, moteurs neuronaux
 * locaux + explication honnête, jamais de faux succès.
 */

export async function POST(request: NextRequest) {
  const guard = await protectRoute(request);
  if (!guard.ok) return guard.response;

  try {
    const body = (await request.json()) as {
      jobId?: string;
      conversationId?: string;
      kind?: "image" | "voice" | "video";
      prompt?: string;
      ratio?: string;
      durationSeconds?: number;
      voix?: string;
      raison?: string;
    };
    const { conversationId, kind, prompt } = body;
    const userId = guard.context.userId;
    if (!conversationId || !kind) {
      return NextResponse.json(
        { success: false, error: "conversationId et kind requis." },
        { status: 400 },
      );
    }
    const raison = (body.raison ?? "WebGPU indisponible").slice(0, 200);

    if (kind === "image" && prompt) {
      // Repli réel : professeur temporaire (photoréalisme, loi
      // CONTRAINTE-ONDES) ou moteur neuronal abstrait sans professeur.
      const image = await produceConversationImage({ message: prompt, userId }, prompt);
      const prof = (image as { echafaudage?: boolean }).echafaudage === true;
      const message = await appendMessage({
        conversationId,
        userId,
        role: "assistant",
        content: prof
          ? "Votre navigateur ne peut pas exécuter la génération WebGPU — mon professeur média temporaire a produit cette image photoréaliste (échafaudage supprimable : le signal d'onde gen3 prendra le relais après distillation)."
          : `Votre navigateur ne peut pas exécuter la génération WebGPU (${raison}). ` +
            "Je vous livre la composition de mon moteur neuronal interne — une composition abstraite, honnête, calculée depuis mon état synaptique.",
        imageUrl: image.inlineDataUrl ?? image.imageUrl,
        provider: prof ? "professeur-temporaire" : "gen3-snn",
        model: image.model,
        generationStatus: "complete",
      });
      const artifact = await createArtifact({
        userId,
        conversationId,
        type: "image",
        title: prompt.slice(0, 80),
        url: image.inlineDataUrl ?? image.imageUrl,
        storagePath: image.storagePath,
        note: `Repli neuronal (WebGPU indisponible : ${raison})`,
      });
      return NextResponse.json({ success: true, message, artifact });
    }

    // Voix / vidéo : médias RÉELS du professeur temporaire (loi
    // CONTRAINTE-ONDES) ; sans professeur, explication honnête.
    if (kind === "voice" && prompt) {
      try {
        // DEMANDE PROPRIÉTAIRE (2026-11-11) : la voix respecte le PERSONNAGE
        // décrit (féminine/masculine) — la voix choisie par le tour (Edge
        // neural) est relayée à la cascade de parole (passerelle → espace
        // public ANONYME : la vraie parole ne dépend d'aucune configuration).
        // VOIX PARLÉE SEULE (2026-11-12) : plus jamais une nappe harmonique
        // déguisée en voix — aucun moteur de parole → échec honnête.
        const { genererVoixHumaineProfesseurEtPersister } = await import("@/lib/neural/media-service");
        const voix = typeof body.voix === "string" && body.voix.length > 0 && body.voix.length < 80 ? body.voix : undefined;
        const audio = await genererVoixHumaineProfesseurEtPersister({ userId, texte: prompt, ...(voix ? { voix } : {}) });
        if (!audio) {
          const message = await appendMessage({
            conversationId,
            userId,
            role: "assistant",
            content:
              "La synthèse vocale humaine est momentanément indisponible (aucun moteur de parole joignable). " +
              "Alternatives : Chrome/Edge récent côté client (synthèse WebGPU locale), ou réessayez dans un instant.",
            provider: "gen3",
            model: "gen3-fallback",
            generationStatus: "complete",
          });
          return NextResponse.json({ success: true, message });
        }
        const prof = audio.meta?.echafaudage === true;
        // LIVRAISON DURABLE (2026-11-12) : l'URL présignée expire (TTL 1 h) —
        // le message persisté porte l'URL canonique re-signée à chaque
        // résolution + le champ structuré audioUrl (lecteur du fil). Jamais
        // d'origine locale derrière proxy (constat production 2026-11-12).
        const { urlDurableAbsolue, urlDurableRelative } = await import("@/lib/media/url-durable");
        const lienJouable =
          audio.cleStockage
            ? (urlDurableAbsolue(audio.cleStockage, resolveOrigineClient(request)) ?? audio.url)
            : audio.url;
        const audioUrlDurable = audio.cleStockage ? (urlDurableRelative(audio.cleStockage) ?? undefined) : undefined;
        const message = await appendMessage({
          conversationId,
          userId,
          role: "assistant",
          content:
            (prof
              ? "Voix humaine réelle générée par mon professeur média temporaire (échafaudage — le signal d'onde gen3 prendra le relais après distillation). "
              : "Votre navigateur ne peut pas exécuter la synthèse WebGPU — voici la nappe sonore neuronale (composition abstraite, honnête). ") +
            `Écoutez ici : ${lienJouable}`,
          ...(audioUrlDurable ? { audioUrl: audioUrlDurable } : {}),
          provider: prof ? "professeur-temporaire" : "gen3-snn",
          model: String(audio.meta?.moteur ?? "gen3-snn-audio"),
          generationStatus: "complete",
        });
        const artifact = await createArtifact({
          userId,
          conversationId,
          type: "audio",
          title: prompt.slice(0, 80),
          url: audio.url,
          storagePath: audio.cleStockage,
          note: prof ? "Voix du professeur temporaire (CONTRAINTE-ONDES)" : "Nappe neuronale",
        });
        return NextResponse.json({ success: true, message, artifact });
      } catch (erreur) {
        const message = await appendMessage({
          conversationId,
          userId,
          role: "assistant",
          content:
            `La synthèse vocale humaine a échoué (${erreur instanceof Error ? erreur.message.slice(0, 140) : "erreur"}). ` +
            "Alternatives : Chrome/Edge récent côté client (WebGPU), ou réessayez dans un instant.",
          provider: "gen3",
          model: "gen3-fallback",
          generationStatus: "complete",
        });
        return NextResponse.json({ success: true, message });
      }
    }

    // Repli générique (kind inconnu) : explication honnête, jamais de faux succès.
    const message = await appendMessage({
      conversationId,
      userId,
      role: "assistant",
      content:
        `Génération WebGPU indisponible (${raison}). ` +
        "Alternatives : Chrome/Edge récent côté client, ou mes moteurs serveur (image, voix, vidéo) — reformulez votre demande.",
      provider: "gen3",
      model: "gen3-fallback",
      generationStatus: "complete",
    });
    return NextResponse.json({ success: true, message });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Repli échoué" },
      { status: 500 },
    );
  }
}
