import "server-only";

/**
 * Types AV génériques (ex-lib/video/types.ts) — conservés pour les chemins
 * audio/musique/analyse après retrait du sous-système de génération vidéo.
 */
export interface MediaProbe {
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  hasAudio?: boolean;
  audioCodec?: string;
  videoCodec?: string;
}
