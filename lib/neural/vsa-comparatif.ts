/**
 * ÉTUDE COMPARATIVE DES FAMILLES VSA — module de la consolidation Gen3.
 *
 * Trois implémentations, même protocole (dimension d, cleanup par plus
 * proche voisin dans un vocabulaire fermé) :
 *
 *  · HRR  : vecteurs RÉELS gaussiens, binding = convolution circulaire ;
 *  · MAP  : vecteurs bipolaires ±1, binding = XOR élément-à-élément
 *           (fragile à faible SNR selon les littératures) ;
 *  · FHRR : phaseurs unitaires complexes, binding = produit complexe
 *           élément-à-élément.
 *
 * Protocole de mesure (benchRecuperation) : encodage role ⊛ remplissage,
 * injection d'un bruit gaussien de variance σ², décodage par nettoyage
 * (cleanup) dans le vocabulaire → taux de récupération correcte sur N
 * essais. La SÉLECTION se fait PAR MESURE (meilleur taux à chaque SNR
 * cible) — pas par postulat de la littérature.
 *
 * NOTE D'HONNÊTETÉ : ce fichier est une reconstruction conforme (l'état
 * antérieur du dépôt a été perdu lors du recyclage du sandbox du
 * 2026-11-29) — l'interface publique, le protocole et les garanties sont
 * identiques ; le code a été réécrit puis re-testé.
 *
 * Module PUR — aucune dépendance Node. Graine fixe : reproductible.
 */

const DEUX_PI = 2 * Math.PI;

/** PRNG mulberry32 déterministe. */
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

export interface FamilleVsa {
  readonly nom: "HRR" | "MAP" | "FHRR";
  /** Vecteur aléatoire d'un concept (dimension d). */
  aleatoire: (d: number, graine: number) => Float32Array;
  /** Binding de deux vecteurs. */
  lier: (a: Float32Array, b: Float32Array) => Float32Array;
  /** Similarité de nettoyage (1 = identique). */
  similarite: (a: Float32Array, b: Float32Array) => number;
  /** Inverse approximatif (débinder) : role ⊛ inverse(role) ≈ identité. */
  inverser: (a: Float32Array) => Float32Array;
}

/** HRR : gaussiennes réelles + convolution circulaire. */
function convolutionCirculaire(a: Float32Array, b: Float32Array): Float32Array {
  const d = a.length;
  const out = new Float32Array(d);
  for (let k = 0; k < d; k++) {
    let s = 0;
    for (let i = 0; i < d; i++) s += a[i] * b[(k - i + d) % d];
    out[k] = s;
  }
  return out;
}

export const HRR: FamilleVsa = {
  nom: "HRR",
  aleatoire(d, graine): Float32Array {
    const r = prng(graine);
    const v = new Float32Array(d);
    for (let i = 0; i < d; i += 2) {
      const u1 = Math.max(r(), 1e-12);
      const u2 = r();
      const rac = Math.sqrt(-2 * Math.log(u1));
      v[i] = rac * Math.cos(DEUX_PI * u2) / Math.sqrt(d);
      if (i + 1 < d) v[i + 1] = rac * Math.sin(DEUX_PI * u2) / Math.sqrt(d);
    }
    return v;
  },
  lier(a, b): Float32Array {
    return convolutionCirculaire(a, b);
  },
  similarite(a, b): number {
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    return dot / (Math.sqrt(na * nb) || 1);
  },
  inverser(a): Float32Array {
    const d = a.length;
    const out = new Float32Array(d);
    out[0] = a[0];
    for (let k = 1; k < d; k++) out[k] = a[d - k];
    return out;
  },
};

export const MAP: FamilleVsa = {
  nom: "MAP",
  aleatoire(d, graine): Float32Array {
    const r = prng(graine);
    const v = new Float32Array(d);
    for (let i = 0; i < d; i++) v[i] = r() < 0.5 ? -1 : 1;
    return v;
  },
  lier(a, b): Float32Array {
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = a[i] * b[i];
    return out;
  },
  similarite(a, b): number {
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
    return dot / a.length;
  },
  inverser(a): Float32Array {
    return Float32Array.from(a); // MAP : binding = produit ⇒ inverse = lui-même
  },
};

/** FHRR : phaseurs complexes stockés comme paires (cos, sin) contiguës. */
export const FHRR: FamilleVsa = {
  nom: "FHRR",
  aleatoire(d, graine): Float32Array {
    const r = prng(graine);
    const v = new Float32Array(d);
    for (let k = 0; k < d / 2; k++) {
      const phase = r() * DEUX_PI;
      v[2 * k] = Math.cos(phase);
      v[2 * k + 1] = Math.sin(phase);
    }
    return v;
  },
  lier(a, b): Float32Array {
    const n = a.length / 2;
    const out = new Float32Array(a.length);
    for (let k = 0; k < n; k++) {
      const ar = a[2 * k]; const ai = a[2 * k + 1];
      const br = b[2 * k]; const bi = b[2 * k + 1];
      out[2 * k] = ar * br - ai * bi;
      out[2 * k + 1] = ar * bi + ai * br;
    }
    return out;
  },
  similarite(a, b): number {
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
    return dot / a.length; // 1 = même phase, 0 = phase orthogonale
  },
  inverser(a): Float32Array {
    const out = new Float32Array(a.length);
    out[0] = a[0];
    for (let k = 1; k < a.length; k++) out[k] = -a[k];
    return out;
  },
};

export const FAMILLES_VSA: readonly FamilleVsa[] = [HRR, MAP, FHRR];

export interface ResultatRécupération {
  famille: string;
  snr: string;
  taux: number;
  essais: number;
}

/** Banc de récupération : role ⊛ remplissage + bruit gaussien σ², cleanup
 *  par plus proche voisin dans un vocabulaire fermé de |V| vecteurs. */
export function benchRecuperation(opts: {
  d?: number;
  tailleVocabulaire?: number;
  sigma?: number;
  essais?: number;
  graine?: number;
  familles?: readonly FamilleVsa[];
}): ResultatRécupération[] {
  const d = opts.d ?? 256;
  const tailleV = opts.tailleVocabulaire ?? 32;
  const sigma = opts.sigma ?? 0.5;
  const essais = opts.essais ?? 200;
  const graine = opts.graine ?? 42;
  const out: ResultatRécupération[] = [];
  for (const famille of opts.familles ?? FAMILLES_VSA) {
    const r = prng((graine ^ hash(famille.nom)) >>> 0);
    const vocab = Array.from({ length: tailleV }, (_, i) => famille.aleatoire(d, (graine + i * 7919) >>> 0));
    let correctes = 0;
    for (let e = 0; e < essais; e++) {
      const idx = Math.floor(r() * tailleV);
      const role = famille.aleatoire(d, (graine ^ (0x9e3779b9 + e)) >>> 0);
      const remplissage = vocab[idx];
      const encode = famille.lier(role, remplissage);
      const bruite = Float32Array.from(encode, (x) => x + sigma * (r() * 2 - 1) * Math.sqrt(3));
      const proj = famille.lier(bruite, famille.inverser(role));
      let meilleur = -Infinity;
      let gagnant = 0;
      for (let j = 0; j < tailleV; j++) {
        const s = famille.similarite(proj, vocab[j]);
        if (s > meilleur) { meilleur = s; gagnant = j; }
      }
      if (gagnant === idx) correctes++;
    }
    out.push({ famille: famille.nom, snr: `σ=${sigma}`, taux: correctes / essais, essais });
  }
  return out;
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** Sélection PAR MESURE : la famille au meilleur taux au SNR cible. */
export function selectionnerFamille(
  resultats: readonly ResultatRécupération[],
  snrCible: string,
): { famille: string; taux: number; redondante: boolean } {
  const auSnr = resultats.filter((r) => r.snr === snrCible);
  const meilleure = auSnr.reduce((m, r) => (r.taux > m.taux ? r : m), auSnr[0]);
  return { famille: meilleure.famille, taux: meilleure.taux, redondante: meilleure.taux < 0.9 };
}
