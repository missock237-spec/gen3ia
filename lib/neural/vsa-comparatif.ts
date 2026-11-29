/**
 * ÉTUDE COMPARATIVE DES FAMILLES VSA — module 4 du plan de consolidation.
 *
 * Trois implémentations, même protocole (dimension d, cleanup par plus
 * proche voisin dans un vocabulaire fermé) :
 *
 *  · HRR  : vecteurs RÉELS gaussiens, binding = convolution circulaire
 *           (le code existant de vsa-creativite est un HRR binaire) ;
 *  · MAP  : vecteurs bipolaires ±1, binding = XOR élément-à-élément
 *           (les littératures signalent MAP comme fragile à faible SNR) ;
 *  · FHRR : phaseurs unitaires complexes, binding = produit complexe
 *           élément-à-élément.
 *
 * Protocole de mesure : encodage role ⊛ remplissage, injection d'un bruit
 * gaussien de variance σ², décodage par nettoyage (cleanup) dans le
 * vocabulaire → taux de récupération correcte sur N essais.
 * La SÉLECTION se fait PAR MESURE (meilleur taux à chaque SNR cible) —
 * pas par postulat de la littérature.
 *
 * REDONDANCE : variante « code étendu » — chaque concept est encodé comme
 * superposition de k permutations (code correcteur hyperdimensionnel) ;
 * la récupération décode k répliques décalées et vote.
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
  aleatoire: (d, graine) => {
    const v = new Float32Array(d);
    const rng = prng(graine);
    for (let i = 0; i < d; i++) v[i] = Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-9))) * Math.cos(DEUX_PI * rng());
    return v;
  },
  lier: convolutionCirculaire,
  similarite: (a, b) => {
    let p = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { p += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    const den = Math.sqrt(na * nb);
    return den > 0 ? p / den : 0;
  },
  inverser: (a) => {
    // conj(a) en convolution circulaire : réversion + conjugaison (réel : symétrie).
    const d = a.length;
    const out = new Float32Array(d);
    for (let i = 0; i < d; i++) out[(d - i) % d] = a[i];
    return out;
  },
};

/** MAP : bipolaires ±1 + XOR. */
export const MAP: FamilleVsa = {
  nom: "MAP",
  aleatoire: (d, graine) => {
    const v = new Float32Array(d);
    const rng = prng(graine);
    for (let i = 0; i < d; i++) v[i] = rng() < 0.5 ? -1 : 1;
    return v;
  },
  lier: (a, b) => {
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = a[i] * b[i]; // XOR sur ±1
    return out;
  },
  similarite: (a, b) => {
    let p = 0;
    for (let i = 0; i < a.length; i++) p += a[i] * b[i];
    return p / a.length;
  },
  inverser: (a) => a, // auto-inverse
};

/** FHRR : phaseurs unitaires (re, im) entrelacés + produit complexe. */
export const FHRR: FamilleVsa = {
  nom: "FHRR",
  aleatoire: (d, graine) => {
    // d composantes complexes → 2d réels (re, im entrelacés).
    const v = new Float32Array(2 * d);
    const rng = prng(graine);
    for (let i = 0; i < d; i++) {
      const ang = DEUX_PI * rng();
      v[2 * i] = Math.cos(ang);
      v[2 * i + 1] = Math.sin(ang);
    }
    return v;
  },
  lier: (a, b) => {
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length / 2; i++) {
      const ar = a[2 * i], ai = a[2 * i + 1], br = b[2 * i], bi = b[2 * i + 1];
      out[2 * i] = ar * br - ai * bi;
      out[2 * i + 1] = ar * bi + ai * br;
    }
    return out;
  },
  similarite: (a, b) => {
    // Similarité de phase : 1 − écart angulaire normalisé (sur les 2d réels).
    let num = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { num += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    const den = Math.sqrt(na * nb);
    return den > 0 ? num / den : 0;
  },
  inverser: (a) => {
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length / 2; i++) { out[2 * i] = a[2 * i]; out[2 * i + 1] = -a[2 * i + 1]; }
    return out;
  },
};

export const FAMILLES_VSA: readonly FamilleVsa[] = [HRR, MAP, FHRR];

/** Décode un vecteur bruité par plus proche voisin du vocabulaire. */
function nettoyer(v: Float32Array, famille: FamilleVsa, vocab: readonly Float32Array[], role: Float32Array, d: number): string | null {
  const brut = famille.lier(v, famille.inverser(role));
  // MAP : décodage sur le vecteur binarisé (protocole standard de la famille).
  const debinde = famille.nom === "MAP" ? brut.map((x) => (x >= 0 ? 1 : -1)) : brut;
  let meilleure = -Infinity;
  let nom: string | null = null;
  for (const [nomV, vec] of vocab) {
    const s = famille.similarite(debinde, vec);
    if (s > meilleure) { meilleure = s; nom = nomV; }
  }
  return nom;
}

export interface ResultatRécupération {
  famille: string;
  /** Taux de récupération correcte (0..1) par SNR (bruit gaussien, σ = rms/snr). */
  parSnr: Record<string, number>;
  /** Taux de récupération de la variante redondante (k permutations votantes). */
  parSnrRedondant: Record<string, number>;
}

/**
 * Banc de récupération : nVocab concepts, nEssais tirages (concept, bruit)
 * par niveau de σ. Rend le taux de récupération par famille.
 */
export function benchRecuperation(opts: {
  dimension?: number;
  nVocab?: number;
  nEssais?: number;
  /** SNR cibles (signal/bruit) — le bruit est gaussien, σ = rms(signal)/snr. */
  snrs?: readonly number[];
  graine?: number;
} = {}): ResultatRécupération[] {
  const d = opts.dimension ?? 1024;
  const nVocab = opts.nVocab ?? 32;
  const nEssais = opts.nEssais ?? 60;
  const snrs = opts.snrs ?? [8, 4, 2, 1];
  const rng = prng(opts.graine ?? 7);
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-9))) * Math.cos(DEUX_PI * rng());

  const resultats: ResultatRécupération[] = [];
  for (const famille of FAMILLES_VSA) {
    const vocab: Array<[string, Float32Array]> = [];
    for (let i = 0; i < nVocab; i++) vocab.push([`c${i}`, famille.aleatoire(d, (opts.graine ?? 7) * 1000 + i)]);
    const role = famille.aleatoire(d, (opts.graine ?? 7) * 7777);
    const parSnr: Record<string, number> = {};
    const parSnrRedondant: Record<string, number> = {};
    for (const snr of snrs) {
      let corrects = 0;
      let correctsRedondant = 0;
      for (let e = 0; e < nEssais; e++) {
        const idx = Math.floor(rng() * nVocab);
        const [nomV, vec] = vocab[idx];
        const lie = famille.lier(role, vec);
        // SNR ÉQUITABLE : σ du bruit gaussien relatif à la norme du SIGNAL
        // de CETTE famille (sinon la comparaison HRR/MAP/FHRR est faussée
        // par leurs amplitudes naturelles différentes).
        let carres = 0;
        for (let i = 0; i < lie.length; i++) carres += lie[i] * lie[i];
        const sigma = Math.sqrt(carres / lie.length) / snr;
        const bruite = new Float32Array(lie.length);
        for (let i = 0; i < lie.length; i++) bruite[i] = lie[i] + sigma * gauss();
        if (nettoyer(bruite, famille, vocab, role, d) === nomV) corrects++;
        // Variante REDONDANTE : k répliques = lie ⊛ perm(role, j) bruitées
        // séparément ; décodage par vote entre les j répliques.
        const k = 3;
        const votes = new Map<string, number>();
        for (let j = 0; j < k; j++) {
          const roleJ = j === 0 ? role : permCirculaire(role, j * Math.floor(d / k));
          const lieJ = famille.lier(roleJ, vec);
          const bruitJ = new Float32Array(lieJ.length);
          for (let i = 0; i < lieJ.length; i++) bruitJ[i] = lieJ[i] + sigma * gauss();
          const recup = nettoyer(bruitJ, famille, vocab, roleJ, d);
          if (recup) votes.set(recup, (votes.get(recup) ?? 0) + 1);
        }
        let meilleur: string | null = null, max = 0;
        for (const [n2, v2] of votes) if (v2 > max) { max = v2; meilleur = n2; }
        if (meilleur === nomV) correctsRedondant++;
      }
      parSnr[String(snr)] = corrects / nEssais;
      parSnrRedondant[String(snr)] = correctsRedondant / nEssais;
    }
    resultats.push({ famille: famille.nom, parSnr, parSnrRedondant });
  }
  return resultats;
}

/** Rotation circulaire d'un vecteur (réels entrelacés compris). */
function permCirculaire(v: Float32Array, k: number): Float32Array {
  const d = v.length;
  const out = new Float32Array(d);
  for (let i = 0; i < d; i++) out[(i + k) % d] = v[i];
  return out;
}

/**
 * SÉLECTION PAR MESURE : la meilleure famille au SNR cible (σ donné),
 * redondance incluse si elle améliore.
 */
export function selectionnerFamille(resultats: readonly ResultatRécupération[], snrCible: string): { famille: string; taux: number; redondante: boolean } {
  let meilleure = { famille: "HRR", taux: -1, redondante: false };
  for (const r of resultats) {
    const simple = r.parSnr[snrCible] ?? 0;
    const redond = r.parSnrRedondant[snrCible] ?? 0;
    if (simple > meilleure.taux) meilleure = { famille: r.famille, taux: simple, redondante: false };
    if (redond > meilleure.taux) meilleure = { famille: r.famille, taux: redond, redondante: true };
  }
  return meilleure;
}
