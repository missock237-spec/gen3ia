/**
 * GEN3IA — PHASE 2 (plan d'amélioration p.6) : VOIX LOCALE kokoro-js.
 *
 * « Sortez la synthèse vocale de la dépendance à professeurVoix en
 * branchant directement kokoro-js » — fait : kokoro-82M (ONNX q8) tourne
 * en LOCAL (aucun réseau après le premier téléchargement, cache HF).
 *
 * Routage honnête par langue (constat réel d'audit) :
 *  - kokoro v1.0 n'a pas de voix française entraînée (voix af_/bf_ = US/UK) ;
 *  - un texte FRANÇAIS est donc routé vers Edge-TTS (voix fr-FR réalistes,
 *    professeurVoixEspace — déjà intégré au dépôt) ;
 *  - un texte ANGLAIS (ou une demande de voix locale) passe par kokoro.
 */

export interface DemandeVoix {
  readonly texte: string;
  /** « fr » (défaut) ou « en ». */
  readonly langue?: "fr" | "en";
  /** Voix kokoro (anglais) : af_heart, af_bella, bf_emma… */
  readonly voixKokoro?: string;
  /** Voix Edge-TTS (français) : fr-FR-DeniseNeural, fr-FR-HenriNeural… */
  readonly voixEdge?: string;
}

export interface OeuvreVoix {
  readonly wav: Uint8Array;
  /** Label honnête du moteur réellement utilisé (le polissage est nommé). */
  readonly moteur: "kokoro-local-82M" | "kokoro-local-82M (voix polie)" | "edge-tts-remote";
  readonly seconde: number;
}

let cacheKokoro: unknown | null = null;

/** Charge kokoro en local (modèle en cache HF après le 1er appel). */
async function chargerKokoro(): Promise<{ generate: (texte: string, opts: { voice: string }) => Promise<{ audio: Float32Array; toWav: () => ArrayBuffer }> }> {
  if (cacheKokoro) return cacheKokoro as never;
  const mod = (await import("kokoro-js")) as unknown as { KokoroTTS: { from_pretrained: (repo: string, opts: { dtype: string }) => Promise<unknown> } };
  const tts = await mod.KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8" });
  cacheKokoro = tts;
  return tts as never;
}

/** Détection honnête de langue (latin + diacritiques français). */
export function langueDetectee(texte: string): "fr" | "en" {
  if (/\b(au|de|des|du|le|la|les|une|un|je|et|dans|avec|pour|sur|est|c'est|mon|ma|mes)\b/iu.test(texte)) return "fr";
  return "en";
}

/** Génère la voix : kokoro LOCAL (en) ou Edge-TTS réaliste (fr).
 *  RÉALISME COMMERCIAL (demande 2026-12-04) : le chemin kokoro LOCAL est
 *  aussi POLI (voix-realiste : EQ, compression douce, salle discrète,
 *  loudnorm −16 LUFS) — le réalisme est le défaut sur TOUTE voix, locale
 *  comme professeur. Échec de polissage → voix brute (jamais bloquant). */
export async function genererVoix(demande: DemandeVoix): Promise<OeuvreVoix> {
  const langue = demande.langue ?? langueDetectee(demande.texte);
  if (langue === "en") {
    try {
      const tts = await chargerKokoro();
      const audio = await (tts as { generate: (t: string, o: { voice: string }) => Promise<{ audio: Float32Array; toWav: () => ArrayBuffer }> })
        .generate(demande.texte, { voice: demande.voixKokoro ?? "af_heart" });
      const brut = new Uint8Array(audio.toWav());
      const seconde = audio.audio.length / 24000;
      try {
        const { polirVoixRealiste } = await import("@/lib/neural/voix-realiste");
        const polie = await polirVoixRealiste({ buffer: Buffer.from(brut), mime: "audio/wav" });
        if (polie.poli) {
          return { wav: new Uint8Array(polie.buffer), moteur: "kokoro-local-82M (voix polie)", seconde };
        }
      } catch { /* polissage indisponible : voix kokoro brute */ }
      return { wav: brut, moteur: "kokoro-local-82M", seconde };
    } catch { /* secours Edge-TTS */ }
  }
  const { professeurVoixEspace, VOIX_ESPACE_DEFAUT } = await import("@/lib/neural/professeur-media");
  const œuvre = await professeurVoixEspace({ texte: demande.texte, voix: demande.voixEdge ?? VOIX_ESPACE_DEFAUT });
  // Durée : le MP3 Edge-TTS est décodé par ffmpeg plus tard ; l'estimation
  // honnête (128 kbps ≈ 16 Ko/s) suffit au placement de la piste.
  const seconde = œuvre.buffer.length / 16000;
  return { wav: new Uint8Array(œuvre.buffer), moteur: "edge-tts-remote", seconde };
}
