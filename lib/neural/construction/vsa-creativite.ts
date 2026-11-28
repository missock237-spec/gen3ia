/**
 * CRÉATIVITÉ VSA — Gen3 sans prédiction (Phase 3 : combinaisons inédites
 * ancrées dans V).
 *
 * Vector Symbolic Architecture (hyperdimensional computing) :
 *  · chaque racine du vocabulaire fermé V est un vecteur HD DÉTERMINISTE
 *    (graine par racine — pas d'aléatoire d'exécution) ;
 *  · BINDING = convolution circulaire (par FFT radix-2 — O(d log d)) :
 *    compose un RÔLE avec un REMPLISSAGE (role ⊛ concept) ;
 *  · BUNDLING = somme majoritaire : superpose des compositions ;
 *  · PERMUTATION = rotation : encode les positions.
 *
 * Le CŒUR de la créativité sous contrainte fermée : on compose des vecteurs
 * (analogies : A est à B ce que C est à ? → v(C)+v(B)−v(A)), puis on
 * DÉCOMPOSE par plus proche voisin (cosinus) DANS V — le résultat est une
 * combinaison INÉDITE mais composée UNIQUEMENT de mots connus. La boucle de
 * raffinement : si la meilleure candidate dépasse le seuil d'énergie, la VSA
 * varie les remplissages de slots → nouvelles candidates → ré-évaluation.
 */

import { racineLegere } from "../generation/language";
import type { VocabulaireFerme } from "./extraction-construction";

/** Vecteur HD flottant (dimension d). */
type VecteurHD = Float32Array;

/** Configuration VSA. */
export interface ConfigVSA {
  /** Dimension des vecteurs (1000–10000, défaut 2048 — CPU-friendly). */
  dimension?: number;
  /** Graine déterministe. */
  graine?: number;
}

/** Espace VSA : vecteurs par racine + vecteurs de rôles. */
export interface EspaceVSA {
  dimension: number;
  vecteurs: Map<string, VecteurHD>;
  roles: Record<"sujet" | "propriete" | "relation", VecteurHD>;
}

/** PRNG déterministe (mulberry32 — graine fixe). */
function prng(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Vecteur HD dense déterministe (±1, distribution symétrique). */
function vecteurDeterministe(dimension: number, graine: number): VecteurHD {
  const v = new Float32Array(dimension);
  const rng = prng(graine);
  for (let i = 0; i < dimension; i++) v[i] = rng() < 0.5 ? -1 : 1;
  return v;
}

/** FFT radix-2 en place (d doit être une puissance de 2). */
function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let taille = 2; taille <= n; taille <<= 1) {
    const pas = ((inverse ? 2 : -2) * Math.PI) / taille;
    for (let i = 0; i < n; i += taille) {
      for (let k = 0; k < taille / 2; k++) {
        const angle = pas * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + taille / 2] * wr - im[i + k + taille / 2] * wi;
        const vi = re[i + k + taille / 2] * wi + im[i + k + taille / 2] * wr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + taille / 2] = ur - vr;
        im[i + k + taille / 2] = ui - vi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) {
    re[i] /= n;
    im[i] /= n;
  }
}

/** BINDING : convolution circulaire a ⊛ b (FFT — O(d log d)). */
export function lier(a: VecteurHD, b: VecteurHD): VecteurHD {
  const d = a.length;
  const reA = new Float64Array(d);
  const imA = new Float64Array(d);
  const reB = new Float64Array(d);
  const imB = new Float64Array(d);
  for (let i = 0; i < d; i++) {
    reA[i] = a[i];
    reB[i] = b[i];
  }
  fft(reA, imA, false);
  fft(reB, imB, false);
  const reR = new Float64Array(d);
  const imR = new Float64Array(d);
  for (let i = 0; i < d; i++) {
    reR[i] = reA[i] * reB[i] - imA[i] * imB[i];
    imR[i] = reA[i] * imB[i] + imA[i] * reB[i];
  }
  fft(reR, imR, true);
  const sortie = new Float32Array(d);
  for (let i = 0; i < d; i++) sortie[i] = reR[i];
  return sortie;
}

/** BUNDLING : superposition majoritaire (somme, puis normalisation discrète). */
export function superposer(vecteurs: readonly VecteurHD[]): VecteurHD {
  const d = vecteurs[0].length;
  const somme = new Float32Array(d);
  for (const v of vecteurs) for (let i = 0; i < d; i++) somme[i] += v[i];
  for (let i = 0; i < d; i++) somme[i] = somme[i] > 0 ? 1 : somme[i] < 0 ? -1 : 0;
  return somme;
}

/** PERMUTATION : rotation circulaire de k positions (positions/ordre). */
export function permuter(v: VecteurHD, k: number): VecteurHD {
  const d = v.length;
  const sortie = new Float32Array(d);
  const dec = ((k % d) + d) % d;
  for (let i = 0; i < d; i++) sortie[(i + dec) % d] = v[i];
  return sortie;
}

/** Cosinus HD. */
export function cosinusHD(a: VecteurHD, b: VecteurHD): number {
  let produit = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    produit += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const den = Math.sqrt(na * nb);
  return den > 0 ? produit / den : 0;
}

/** Construit l'espace VSA du vocabulaire fermé (déterministe) — seuls les
 *  CONCEPTS (nom/verbe/adj) reçoivent des vecteurs : les mots fonctionnels
 *  (articles, pronoms) sont exclus — une analogie ne peut jamais retomber
 *  sur « le » ou « une ». */
export function construireEspaceVSA(vocab: VocabulaireFerme, config: ConfigVSA = {}): EspaceVSA {
  const dimension = Math.max(1000, Math.min(10000, config.dimension ?? 2048));
  const graine = config.graine ?? 20261128;
  const vecteurs = new Map<string, VecteurHD>();
  for (const [racine, entree] of vocab.mots) {
    if (entree.pos === "autre") continue; // mots fonctionnels exclus de la composition
    let h = graine;
    for (let i = 0; i < racine.length; i++) h = (Math.imul(h ^ racine.charCodeAt(i), 2654435761) >>> 0) % 2147483647;
    vecteurs.set(racine, vecteurDeterministe(dimension, h));
  }
  const roles = {
    sujet: vecteurDeterministe(dimension, graine + 1),
    propriete: vecteurDeterministe(dimension, graine + 2),
    relation: vecteurDeterministe(dimension, graine + 3),
  };
  return { dimension, vecteurs, roles };
}

/** Résultat d'une décomposition VSA : le plus proche voisin dans V. */
export interface VoisinProche {
  racine: string;
  cosinus: number;
}

/** Recherche du plus proche voisin (cosinus) dans V — la DÉCOMPOSITION. */
export function plusProcheVoisin(espace: EspaceVSA, v: VecteurHD): VoisinProche | null {
  let meilleur: VoisinProche | null = null;
  for (const [racine, vec] of espace.vecteurs) {
    const c = cosinusHD(v, vec);
    if (!meilleur || c > meilleur.cosinus) meilleur = { racine, cosinus: Math.round(c * 1000) / 1000 };
  }
  return meilleur;
}

/** Structure VSA d'un fait : role-sujet ⊛ sujet + role-relation ⊛ relation + role-prop ⊛ cible. */
export function encoderFaitVSA(espace: EspaceVSA, sujet: string, relation: string, cible: string): VecteurHD {
  const encoder = (racine: string, role: VecteurHD): VecteurHD => lier(role, espace.vecteurs.get(racine) ?? new Float32Array(espace.dimension));
  return superposer([
    encoder(sujet, espace.roles.sujet),
    encoder(relation, espace.roles.relation),
    encoder(cible, espace.roles.propriete),
  ]);
}

/**
 * ANALOGIE VSA : « A est à B ce que C est à ? » → cible estimée = plus
 * proche voisin de v(C) + v(B) − v(A) DANS V. Le résultat peut être une
 * combinaison inédite — mais toujours un mot CONNU (garantie fermée).
 */
export function analogieVSA(espace: EspaceVSA, a: string, b: string, c: string): VoisinProche | null {
  const va = espace.vecteurs.get(a);
  const vb = espace.vecteurs.get(b);
  const vc = espace.vecteurs.get(c);
  if (!va || !vb || !vc) return null;
  const cible = new Float32Array(espace.dimension);
  for (let i = 0; i < espace.dimension; i++) cible[i] = vc[i] + vb[i] - va[i];
  return plusProcheVoisin(espace, cible);
}

/**
 * BOUCLE DE RAFFINEMENT (Phase 3) : si l'énergie de la meilleure candidate
 * dépasse le seuil, la VSA propose de NOUVELLES cibles de slots (voisins du
 * vecteur analogique des faits du plan) → nouvelles phrases candidates —
 * toujours dans V. Retourne les racines proposées (déterministes, triées).
 */
export function raffinerVSA(
  espace: EspaceVSA,
  plan: { entite: string | null; faits: Array<{ sujet: string; relation: string; cible: string }> },
  seuil: number,
  meilleureEnergie: number,
): { activee: boolean; propositions: Array<{ racine: string; cosinus: number; source: string }> } {
  if (meilleureEnergie <= seuil) return { activee: false, propositions: [] };
  const propositions: Array<{ racine: string; cosinus: number; source: string }> = [];
  // Analogies sur les faits du plan : (sujet→cible) transféré vers un voisin.
  for (const fait of plan.faits.filter((f) => f.relation !== "cooccur").slice(0, 3)) {
    const analogie = analogieVSA(espace, fait.sujet, fait.cible, fait.cible);
    if (analogie && analogie.racine !== fait.cible) propositions.push({ ...analogie, source: `analogie:${fait.sujet}→${fait.cible}` });
  }
  // Composition sujette+propriété : le voisin du bundle entier.
  if (plan.entite) {
    for (const fait of plan.faits.filter((f) => f.relation !== "cooccur").slice(0, 2)) {
      const compose = plusProcheVoisin(espace, encoderFaitVSA(espace, fait.sujet, fait.relation, fait.cible));
      if (compose && compose.racine !== fait.cible) propositions.push({ ...compose, source: `composition:${fait.sujet}` });
    }
  }
  const uniques = new Map<string, { racine: string; cosinus: number; source: string }>();
  for (const p of propositions.sort((a, b) => b.cosinus - a.cosinus)) uniques.set(p.racine, p);
  return { activee: true, propositions: [...uniques.values()].slice(0, 5) };
}

/** Export utilitaire : racine légère (ré-export pour cohérence d'API). */
export { racineLegere };
