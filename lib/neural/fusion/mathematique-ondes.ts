/**
 * MATHÉMATIQUES DES ONDES NEURONALES — ÉTAPE C (Phase 3).
 *
 * Les ondes Gen3 portent {amplitude, fréquence, phase, amortissement} et leur
 * valeur instantanée est A·cos(ωt+φ)/2 (bornée [-1,1]) — voir
 * `lib/neural/brain/cerveau-ondulatoire.ts`. Ce module définit les
 * INTERACTIONS entre représentations ondulatoires comme des opérations
 * FORMELLES, testables exactement (pas des métaphores biologiques) :
 *
 *  1. COHÉRENCE DE PHASE — paramètre d'ordre de Kuramoto :
 *       r = |(1/N) Σ_k e^{i·φ_k}| ∈ [0,1]
 *     r=1 : phases identiques (synchronisation totale) ; r=0 : uniformément
 *     réparties. Mesure de SYNCHRONISATION du champ, pas une décoration.
 *
 *  2. GAIN DE RÉSONANCE — renforcement sélectif quadratique :
 *       g(a,b) = max(0, cos(a,b))²  ∈ [0,1]
 *     deux ondes alignées se renforcent (1), orthogonales ne se renforcent
 *     pas (0), opposées ne se renforcent pas non plus (0) — seule la
 *     ressemblance gagne (jamais la soustraction de phases opposées).
 *
 *  3. CONFLIT DE REPRÉSENTATIONS — opposition directionnelle :
 *       conflit(a,b) = max(0, -cos(a,b)) ∈ [0,1]
 *     0 = cohérentes ; 1 = diamétralement opposées. C'est la base de la
 *     DÉTECTION DE CONTRADICTIONS mémoire (ÉTAPE D/J) : deux souvenirs qui
 *     portent des directions opposées sur le même sujet sont signalés.
 *
 *  4. ACTIVATION CONTEXTUELLE — porte d'attention :
 *       α(w | c) = max(0, cos(w, c)) · A_w
 *     une onde n'est activée par le contexte c que si sa direction y
 *     ressemble ; l'activation est proportionnelle à son amplitude réelle.
 *
 * Chaque fonction est PURE, déterministe, documentée, et testée avec des
 * valeurs EXACTES calculées à la main dans les tests.
 */

/** Norme euclidienne d'un vecteur d'ondes. */
export function norme(v: readonly number[]): number {
  let somme = 0;
  for (const x of v) somme += x * x;
  return Math.sqrt(somme);
}

/** Cosinus directionnel cos(θ) entre deux vecteurs (0 si vecteur nul). */
export function cosinusOndes(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  let produit = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    produit += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return produit / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * 1. COHÉRENCE DE PHASE (paramètre d'ordre de Kuramoto, phases en radians) :
 *    r = |(1/N) Σ e^{iφ}| — synchronisation du champ ∈ [0,1].
 */
export function coherencePhase(phases: readonly number[]): number {
  if (phases.length === 0) return 0;
  let sommeCos = 0;
  let sommeSin = 0;
  for (const phi of phases) {
    sommeCos += Math.cos(phi);
    sommeSin += Math.sin(phi);
  }
  const n = phases.length;
  return Math.sqrt((sommeCos * sommeCos + sommeSin * sommeSin) / (n * n));
}

/**
 * 2. GAIN DE RÉSONANCE g = max(0, cos)² ∈ [0,1] — renforcement sélectif.
 */
export function gainResonance(a: readonly number[], b: readonly number[]): number {
  const c = cosinusOndes(a, b);
  if (c <= 0) return 0;
  return c * c;
}

/**
 * 3. CONFLIT de représentations : max(0, -cos) ∈ [0,1] — opposition.
 */
export function conflitRepresentations(a: readonly number[], b: readonly number[]): number {
  const c = cosinusOndes(a, b);
  return c < 0 ? -c : 0;
}

/** Une onde pour l'activation contextuelle (valeur + amplitude réelle). */
export interface OndeReelle {
  /** Vecteur de représentation (phase + fréquence matérialisés). */
  representation: readonly number[];
  /** Amplitude de l'onde (0..2 dans la couche RPIA). */
  amplitude: number;
}

/**
 * 4. ACTIVATION CONTEXTUELLE : α = max(0, cos(w,c)) · A ∈ [0, 2A].
 * Retourne les activations dans l'ordre d'entrée (0 = onde non activée).
 */
export function activationContextuelle(ondes: readonly OndeReelle[], contexte: readonly number[]): number[] {
  return ondes.map((onde) => {
    const c = cosinusOndes(onde.representation, contexte);
    const porte = c > 0 ? c : 0;
    return Math.round(porte * onde.amplitude * 1e6) / 1e6;
  });
}
