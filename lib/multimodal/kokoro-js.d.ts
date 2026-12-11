/**
 * Shim de types pour kokoro-js (import dynamique dans voix-kokoro.ts).
 * Le paquet ne publie pas de déclarations TS — l'API utilisée est stricte :
 * KokoroTTS.from_pretrained(repo, { dtype }) → instance generate/toWav.
 */
declare module "kokoro-js" {
  export interface VoixKokoroSortie {
    audio: Float32Array;
    toWav: () => ArrayBuffer;
  }
  export interface KokoroTtsInstance {
    generate: (texte: string, opts: { voice: string }) => Promise<VoixKokoroSortie>;
  }
  export const KokoroTTS: {
    from_pretrained: (repo: string, opts: { dtype: string }) => Promise<KokoroTtsInstance>;
  };
}
