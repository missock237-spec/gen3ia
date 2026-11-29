/**
 * STATISTIQUES — module partagé des benchmarks (axe Validation scientifique).
 *
 * Toute expérience Gen3 rapporte N répétitions avec moyenne, écart-type
 * (échantillonné) et intervalle de confiance 95 % (approximation normale).
 * Les graines sont fixées par run — deux exécutions du même protocole sur la
 * même machine doivent être reproductibles.
 */

/** Résultat statistique d'une série de mesures. */
export interface Stats {
  n: number;
  moyenne: number;
  ecartType: number;
  ic95: [number, number];
  min: number;
  max: number;
}

/** Statistiques d'une série (n ≥ 1 ; écart-type 0 pour n = 1). */
export function stats(valeurs: readonly number[]): Stats {
  const n = valeurs.length;
  const moyenne = valeurs.reduce((a, b) => a + b, 0) / n;
  if (n < 2) {
    return { n, moyenne: arrondir(moyenne), ecartType: 0, ic95: [arrondir(moyenne), arrondir(moyenne)], min: arrondir(Math.min(...valeurs)), max: arrondir(Math.max(...valeurs)) };
  }
  const variance = valeurs.reduce((a, b) => a + (b - moyenne) ** 2, 0) / (n - 1);
  const ecartType = Math.sqrt(variance);
  const demi = 1.96 * (ecartType / Math.sqrt(n));
  return {
    n,
    moyenne: arrondir(moyenne),
    ecartType: arrondir(ecartType),
    ic95: [arrondir(moyenne - demi), arrondir(moyenne + demi)],
    min: arrondir(Math.min(...valeurs)),
    max: arrondir(Math.max(...valeurs)),
  };
}

/** Résumé textuel compact (« 91.7 ± 2.1 [88.4–95.0] »). */
export function resume(s: Stats): string {
  return `${s.moyenne} ± ${s.ecartType} [${s.ic95[0]}–${s.ic95[1]}] (n=${s.n})`;
}

function arrondir(x: number): number {
  return Math.round(x * 1000) / 1000;
}
