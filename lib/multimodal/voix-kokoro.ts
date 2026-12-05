/**
 * GEN3IA — VOIX LOCALE kokoro (plan d'amélioration p.6).
 *
 * « Sortez la synthèse vocale de la dépendance au moteur média externe » —
 * fait : la parole passe par le moteur TTS LOCAL (lib/neural/tts-local.ts —
 * Kokoro-82M vendu dans public/models/kokoro, phonémisation espeak-ng
 * locale). Aucun réseau : les voix FR (ff_siwis) et EN (af_heart…) sont
 * toutes deux locales ; l'ancienne voie Edge-TTS distante est retirée.
 */

import "server-only";

import { genererParoleLocale } from "@/lib/neural/tts-local";

export interface DemandeVoix {
  readonly texte: string;
  /** « fr » (défaut) ou « en ». */
  readonly langue?: "fr" | "en";
  /** Voix locale pour l'anglais : af_heart, af_bella, bf_emma… */
  readonly voixKokoro?: string;
  /** Voix locale pour le français (compat héritage) : défaut ff_siwis. */
  readonly voixEdge?: string;
}

export interface OeuvreVoix {
  readonly wav: Uint8Array;
  readonly moteur: "kokoro-local-82M";
  readonly seconde: number;
}

/** Détection honnête de langue (latin + diacritiques français). */
export function langueDetectee(texte: string): "fr" | "en" {
  if (/\b(au|de|des|du|le|la|les|une|un|je|et|dans|avec|pour|sur|est|c'est|mon|ma|mes)\b/iu.test(texte)) return "fr";
  return "en";
}

/** Génère la voix : TTS LOCAL Kokoro (FR comme EN — poids vendus). */
export async function genererVoix(demande: DemandeVoix): Promise<OeuvreVoix> {
  const langue = demande.langue ?? langueDetectee(demande.texte);
  const voix = langue === "fr" ? (demande.voixEdge ?? "ff_siwis") : (demande.voixKokoro ?? "af_heart");
  const parole = await genererParoleLocale({ texte: demande.texte, voix });
  return {
    wav: new Uint8Array(parole.wav),
    moteur: "kokoro-local-82M",
    seconde: parole.meta.dureeSecondes,
  };
}
