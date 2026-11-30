/** Utilitaires internes NECE (empreintes déterministes). */

/** Hash FNV-1a 32 bits — empreintes de déduplication / clés de cache
 *  (jamais de données personnelles brutes en clé). */
export function hash32NECE(texte: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < texte.length; i++) { h ^= texte.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16);
}
