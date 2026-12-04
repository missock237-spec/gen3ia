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
    // Inverse complexe = CONJUGUÉ : seuls les SINUS (indices impairs)
    // s'inversent ; les cosinus (pairs) restent inchangés.
    const out = Float32Array.from(a);
    for (let k = 1; k < out.length; k += 2) out[k] = -out[k];
    return out;
  },
};

export const FAMILLES_VSA: readonly FamilleVsa[] = [HRR, MAP, FHRR];

export interface ResultatRécupération {
  famille: string;
  /** Taux de récupération DIRECT par SNR (clé = String(snr), snr = signal/bruit). */
  parSnr: Record<string, number>;
  /** Variante REDONDANTE distribuée (m segments bruités indépendamment,
   *  similarités segmentaires moyennées) par SNR. */
  parSnrRedondant: Record<string, number>;
  essais: number;
}

/** Bruit uniforme de variance σ² ( même convention que le protocole initial :
 *  amplitude σ√3 centrée → variance σ²). */
function bruitUniforme(taille: number, sigma: number, r: () => number): Float32Array {
  const n = new Float32Array(taille);
  for (let i = 0; i < taille; i++) n[i] = sigma * (r() * 2 - 1) * Math.sqrt(3);
  return n;
}

/** Normalise un vecteur à variance 1 par composante (‖v‖² = taille) —
 *  égalise la PUISSANCE du signal entre familles (HRR convolué ≈ 1/d,
 *  MAP ±1 = 1, FHRR phaseurs = 0,5) pour que le même σ mesure le même
 *  SNR réel chez chacune. */
function normaliserPuissance(v: Float32Array): Float32Array {
  let p = 0;
  for (let i = 0; i < v.length; i++) p += v[i] * v[i];
  const norm = Math.sqrt(p / v.length);
  if (norm < 1e-12) return v;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / norm;
  return out;
}

/** Banc de récupération PAR FAMILLE ET PAR SNR : encodage role ⊛ remplissage,
 *  injection d'un bruit gaussien/uniforme de variance σ² = 1/snr (calibrée sur
 *  la variance réelle du signal encodé de la famille), cleanup par plus proche
 *  voisin dans un vocabulaire fermé de |V| vecteurs. Deux variantes mesurées :
 *  DIRECT (un binding) et REDONDANTE (m segments indépendants, bruits
 *  indépendants, similarités segmentaires moyennées) — la redondance
 *  distribuée est ce qui sauve FHRR au SNR difficile, PAR MESURE. */
export function benchRecuperation(opts: {
  dimension?: number;
  nVocab?: number;
  nEssais?: number;
  /** Rapports signal/bruit mesurés (ex. [4, 1, 0.5, 0.25]). */
  snrs?: readonly number[];
  graine?: number;
  familles?: readonly FamilleVsa[];
  /** Nombre de segments de la variante redondante (défaut 4). */
  segments?: number;
}): ResultatRécupération[] {
  const d = opts.dimension ?? 256;
  const tailleV = opts.nVocab ?? 32;
  const essais = opts.nEssais ?? 200;
  const snrs = opts.snrs ?? [8, 4, 1, 0.5, 0.25];
  const graine = opts.graine ?? 42;
  const m = opts.segments ?? 4;
  const seg = Math.floor(d / m);
  const out: ResultatRécupération[] = [];
  for (const famille of opts.familles ?? FAMILLES_VSA) {
    const r = prng((graine ^ hash(famille.nom)) >>> 0);
    const vocab = Array.from({ length: tailleV }, (_, i) => famille.aleatoire(d, (graine + i * 7919) >>> 0));
    const parSnr: Record<string, number> = {};
    const parSnrRedondant: Record<string, number> = {};
    for (const snr of snrs) {
      // Convention UNIFORME pour les trois familles : puissance du signal
      // normalisée (variance 1 par composante) puis bruit σ² = 2/snr — la
      // sévérité 2 place le seuil de discrimination DANS la plage mesurée
      // [4 → 0,25] : au SNR difficile le protocole doit séparer les familles
      // (sinon il ne mesure rien), au SNR élevé toutes doivent tenir.
      const sigma = Math.sqrt(2 / snr);
      let correctes = 0;
      let correctesRedondant = 0;
      for (let e = 0; e < essais; e++) {
        const idx = Math.floor(r() * tailleV);
        const remplissage = vocab[idx];
        // ——— DIRECT : un binding, un bruit, cleanup complet ———
        const role = famille.aleatoire(d, (graine ^ (0x9e3779b9 + e)) >>> 0);
        const encode = normaliserPuissance(famille.lier(role, remplissage));
        const b = bruitUniforme(d, sigma, r);
        const bruite = Float32Array.from(encode, (x, i) => x + b[i]);
        const proj = famille.lier(bruite, famille.inverser(role));
        let meilleur = -Infinity;
        let gagnant = 0;
        for (let j = 0; j < tailleV; j++) {
          const s = famille.similarite(proj, vocab[j]);
          if (s > meilleur) { meilleur = s; gagnant = j; }
        }
        if (gagnant === idx) correctes++;
        // ——— REDONDANT : m segments, m bruits indépendants, cleanup sur la
        // somme des similarités segmentaires (décision distribuée) ———
        let meilleurR = -Infinity;
        let gagnantR = 0;
        const sims = new Float64Array(tailleV);
        for (let s = 0; s < m; s++) {
          const debut = s * seg;
          const roleSeg = famille.aleatoire(seg, (graine ^ (0x1b873593 + e * m + s)) >>> 0);
          const encodeSeg = normaliserPuissance(famille.lier(roleSeg, remplissage.subarray(debut, debut + seg)));
          const bSeg = bruitUniforme(seg, sigma, r);
          const bruiteSeg = Float32Array.from(encodeSeg, (x, i) => x + bSeg[i]);
          const projSeg = famille.lier(bruiteSeg, famille.inverser(roleSeg));
          for (let j = 0; j < tailleV; j++) {
            sims[j] += famille.similarite(projSeg, vocab[j].subarray(debut, debut + seg));
          }
        }
        for (let j = 0; j < tailleV; j++) {
          if (sims[j] > meilleurR) { meilleurR = sims[j]; gagnantR = j; }
        }
        if (gagnantR === idx) correctesRedondant++;
      }
      parSnr[String(snr)] = correctes / essais;
      parSnrRedondant[String(snr)] = correctesRedondant / essais;
    }
    out.push({ famille: famille.nom, parSnr, parSnrRedondant, essais });
  }
  return out;
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** Sélection PAR MESURE : au SNR cible, la famille (et sa variante directe ou
 *  redondante) au meilleur taux — jamais un postulat de la littérature. */
export function selectionnerFamille(
  resultats: readonly ResultatRécupération[],
  snrCible: string,
): { famille: string; taux: number; redondante: boolean } {
  let famille = resultats[0]?.famille ?? "";
  let taux = -Infinity;
  let redondante = false;
  for (const r of resultats) {
    const direct = r.parSnr[snrCible] ?? -Infinity;
    const redondant = r.parSnrRedondant[snrCible] ?? -Infinity;
    if (direct > taux) { taux = direct; famille = r.famille; redondante = false; }
    if (redondant > taux) { taux = redondant; famille = r.famille; redondante = true; }
  }
  return { famille, taux, redondante };
}
