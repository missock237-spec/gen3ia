/**
 * TS 5.9 : le type `Float32Array` (paramètre générique par défaut
 * ArrayBufferLike) n'entre plus dans GPUAllowSharedBufferSource. Tous les
 * tampons GPU de ce projet sont réellement alloués sur ArrayBuffer
 * (new Float32Array / Float32Array.from) : le rétrécissement explicite est
 * sûr — aucune copie, aucun changement d'exécution.
 */
export function tamponAb(t: Float32Array): Float32Array<ArrayBuffer> {
  return t as Float32Array<ArrayBuffer>;
}
