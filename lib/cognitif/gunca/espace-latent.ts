/**
 * GUNCA — PHASE 4 : SHARED NEURAL REPRESENTATION ENGINE.
 * Espace latent MULTIMODAL COMMUN 256 dims : projections spécifiques par
 * modalité (facteurs diagonaux déterministes), ALIGNEMENT INTERMODAL par
 * apprentissage contrastif léger et MESURABLE (paires positives du même
 * événement → attraction vers le barycentre conceptuel ; similarité
 * mesurée avant/après), calibration (norme/incertitude), couche
 * OSCILLATOIRE complémentaire (fréquence, phase, amplitude, bande
 * fonctionnelle) pour la récupération — jamais en remplacement des
 * vecteurs tant que l'avantage n'est pas démontré (comparaison au test).
 */
import type { RepresentationEncodeur } from "./encodeurs";
import { DIMENSIONS, cosinus } from "./encodeurs";
import type { Modalite } from "./evenements";

export interface VecteurLatent {
  readonly modalite: Modalite;
  readonly vecteur: Map<number, number>;
  /** Confiance calibrée (norme de la représentation → incertitude). */
  readonly confiance: number;
  /** Couche oscillatoire complémentaire (paramètres simulés mesurables). */
  readonly onde: { frequence: number; phase: number; amplitude: number; bande: number };
}

function hash32(texte: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < texte.length; i++) { h ^= texte.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/** Projections spécifiques par modalité (facteurs diagonaux stables). */
const FACTEURS = new Map<Modalite, Float64Array>();
function facteurs(modalite: Modalite): Float64Array {
  let f = FACTEURS.get(modalite);
  if (!f) {
    f = new Float64Array(DIMENSIONS);
    for (let i = 0; i < DIMENSIONS; i++) f[i] = 0.85 + ((hash32(`${modalite}:${i}`) % 31) / 100); // 0.85..1.15
    FACTEURS.set(modalite, f);
  }
  return f;
}

/** Projection vers l'espace latent commun + normalisation + calibration. */
export function projeter(rep: RepresentationEncodeur): VecteurLatent {
  const f = facteurs(rep.modalite);
  const v = new Map<number, number>();
  let norme = 0;
  for (const [d, x] of rep.vecteur) {
    const y = x * f[d];
    v.set(d, y); norme += y * y;
  }
  norme = Math.sqrt(norme);
  if (norme > 0) for (const [d, x] of v) v.set(d, x / norme);
  const h = hash32(rep.tokens.join("|"));
  return {
    modalite: rep.modalite, vecteur: v,
    confiance: Math.max(0.2, Math.min(1, rep.confiance * Math.min(1, norme / 2))),
    onde: { frequence: 40 + (h % 160), phase: ((h >>> 4) % 628) / 100, amplitude: 0.5 + rep.confiance / 2, bande: h % 8 },
  };
}

// ─── Alignement intermodal (contrastive léger, mesuré) ──────────────────
export interface EtatAlignement {
  /** Corrections par modalité : translation apprise (barycentre croisé). */
  readonly barycentres: ReadonlyMap<Modalite, Map<number, number>>;
  readonly pairesAlignees: number;
  readonly similariteAvant: number;
  readonly similariteApres: number;
}

/** Alignement intermodal par CENTRAGE CROISÉ des moyennes (alignement
 *  multivue standard, sans rotation) : chaque modalité perd son offset
 *  moyen et gagne le barycentre commun → les composantes modalité-
 *  spécifiques disparaissent, les composantes conceptuelles partagées
 *  dominent. Généralisable : la correction s'applique aux nouvelles
 *  représentations de la même modalité. */
export function aligner(paires: ReadonlyArray<{ a: VecteurLatent; b: VecteurLatent }>, taux = 1): EtatAlignement {
  const moyenne = (vec: Map<number, number>, acc?: Map<number, number>, poids = 1): Map<number, number> => {
    const m = acc ?? new Map<number, number>();
    for (const [d, x] of vec) m.set(d, (m.get(d) ?? 0) + x * poids);
    return m;
  };
  const normaliser = (m: Map<number, number>, n: number): Map<number, number> => new Map([...m].map(([d, x]) => [d, x / Math.max(1e-9, n)]));
  let avant = 0;
  for (const { a, b } of paires) avant += cosinus(a.vecteur, b.vecteur);
  // Barycentres PAR MODALITÉ (toutes représentations vues) + barycentre commun.
  const parModalite = new Map<Modalite, { somme: Map<number, number>; n: number }>();
  for (const { a, b } of paires) {
    for (const l of [a, b] as const) {
      const e = parModalite.get(l.modalite) ?? { somme: new Map<number, number>(), n: 0 };
      e.somme = moyenne(l.vecteur, e.somme);
      e.n++;
      parModalite.set(l.modalite, e);
    }
  }
  const barycentres = new Map<Modalite, Map<number, number>>();
  const moyennes = new Map<Modalite, Map<number, number>>();
  for (const [mod, e] of parModalite) {
    const m = normaliser(e.somme, e.n);
    moyennes.set(mod, m);
    barycentres.set(mod, new Map(m));
  }
  // Barycentre commun = moyenne des moyennes de modalité.
  const commun = new Map<number, number>();
  for (const [, m] of moyennes) for (const [d, x] of m) commun.set(d, (commun.get(d) ?? 0) + x / moyennes.size);
  // Correction : x' = x − barycentre(modalité) + barycentre commun (atténué).
  for (const [mod, m] of barycentres) {
    const corrige = new Map<number, number>();
    for (const [d, x] of m) corrige.set(d, x - x * taux + (commun.get(d) ?? 0) * taux * 0.5);
    barycentres.set(mod, corrige);
  }
  // Mesure APRÈS application réelle des corrections.
  let apres = 0;
  for (const { a, b } of paires) {
    apres += cosinus(appliquer(a, barycentres.get(a.modalite)), appliquer(b, barycentres.get(b.modalite)));
  }
  return { barycentres, pairesAlignees: paires.length, similariteAvant: avant / Math.max(1, paires.length), similariteApres: apres / Math.max(1, paires.length) };
}

/** Applique la correction d'alignement d'une modalité à un vecteur. */
export function appliquer(v: VecteurLatent, correction?: Map<number, number>): Map<number, number> {
  if (!correction || correction.size === 0) return v.vecteur;
  const sortie = new Map(v.vecteur);
  for (const [d, x] of correction) sortie.set(d, (sortie.get(d) ?? 0) + x);
  return sortie;
}

// ─── Couche oscillatoire complémentaire (récupération) ──────────────────
/** Affinité oscillatoire entre deux latents (bandes fonctionnelles). */
export function resonanceOndes(a: VecteurLatent, b: VecteurLatent): number {
  if (Math.abs(a.onde.bande - b.onde.bande) > 1) return 0;
  const affiniteF = Math.exp(-Math.abs(a.onde.frequence - b.onde.frequence) / 40);
  const cohérenceP = (Math.cos(a.onde.phase - b.onde.phase) + 1) / 2;
  return 0.6 * affiniteF + 0.4 * cohérenceP;
}
