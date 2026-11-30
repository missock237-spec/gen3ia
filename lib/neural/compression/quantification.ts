/**
 * COMPRESSION ET DÉPLOIEMENT LOCAL (socle commun 5.2 du plan géants).
 *
 * Quantification symétrique post-entraînement réelle (INT8 / INT4 / 2-bit),
 * estimation de budget mémoire et rapport de compression :
 *
 *   poids fp32 → codes packed (Uint8Array) + échelle → déquantisation →
 *   erreur mesurée (RMSE relatif, corrélation) → budget VRAM vérifié.
 *
 * C'est l'équivalent fonctionnel d'AngelSlim / HierarchicalPrune pour le
 * socle gen3 : la quantification opère sur les tenseurs réels (les poids du
 * décodeur masqué de lib/neural/texte, entre autres). Module PUR — aucune
 * dépendance Node, aucun réseau. Reproductible.
 */

export type NiveauBits = 8 | 4 | 2;

export interface PoidsQuantifies {
  readonly bits: NiveauBits;
  readonly nbParams: number;
  /** Codes symétriques décalés : int8 ∈ [0,255] (offset 128), int4 ∈ [0,15]
   *  (offset 8), 2-bit ∈ [0,3] (offset 2 — niveau 3 inutilisé). */
  readonly codes: Uint8Array;
  readonly echelle: number;
  /** Percentile d'écrêtage utilisé pour l'échelle (mesuré dans le banc). */
  readonly percentile: number;
  /** Packed : 1 octet/param en INT8, 2 paramètres/octet en INT4, 4 en 2-bit. */
  readonly octets: number;
  dequantiser(): Float32Array;
}

/** Quantification symétrique par tenseur, échelle par percentile :
 *  s = percentile(|x|, p) / (2^(b-1) - 1), valeurs au-delà écrêtées.
 *  Le maxAbs naïf dégrade gravement les basses précisions (2-bit : les
 *  gaussiennes ont des queues à ~4σ qui imposent une échelle écrasante) ;
 *  l'écrêtage par percentile est la correction standard. Percentiles par
 *  défaut calés dans le banc : INT8 = 1.0, INT4 = 0.995, 2-bit = 0.97. */
export function quantifier(poids: Float32Array, bits: NiveauBits, opts: { percentile?: number } = {}): PoidsQuantifies {
  const percentile = opts.percentile ?? (bits === 8 ? 1 : bits === 4 ? 0.995 : 0.97);
  const abs = Float32Array.from(poids, Math.abs);
  abs.sort();
  const maxAbs = abs[Math.min(abs.length - 1, Math.floor(percentile * abs.length))] || 0;
  const niveaux = Math.pow(2, bits - 1) - 1; // 127, 7, 1
  const echelle = maxAbs / (niveaux || 1);
  const offset = Math.pow(2, bits - 1); // 128, 8, 2
  const parOctet = bits === 8 ? 1 : bits === 4 ? 2 : 4;
  const codes = new Uint8Array(Math.ceil(poids.length / parOctet));
  for (let i = 0; i < poids.length; i++) {
    const x = Math.max(-maxAbs, Math.min(maxAbs, poids[i]));
    const q = Math.max(-niveaux, Math.min(niveaux, Math.round(x / (echelle || 1)))) + offset;
    codes[Math.floor(i / parOctet)] |= q << (bits === 8 ? 0 : bits === 4 ? (i % 2 === 0 ? 0 : 4) : (i % 4) * 2);
  }
  return {
    bits,
    nbParams: poids.length,
    codes,
    echelle,
    percentile,
    octets: codes.length,
    dequantiser(): Float32Array {
      const out = new Float32Array(poids.length);
      for (let i = 0; i < poids.length; i++) {
        const paquet = codes[Math.floor(i / parOctet)];
        const decal = bits === 8 ? 0 : bits === 4 ? (i % 2 === 0 ? 0 : 4) : (i % 4) * 2;
        const masque = bits === 8 ? 255 : bits === 4 ? 15 : 3;
        const q = ((paquet >>> decal) & masque) - offset;
        out[i] = q * echelle;
      }
      return out;
    },
  };
}


/** Déquantification depuis un enregistrement PERSISTÉ (codes + échelle +
 *  bits + nbParams) — même convention que quantifier().dequantiser().
 *  Sert à la persistance distribuée (lib/persistence/client.ts) où seul le
 *  paquet sérialisé survit, pas la closure. */
export function dequantifier(q: Pick<PoidsQuantifies, "bits" | "codes" | "echelle" | "nbParams">): Float32Array {
  const { bits, codes, echelle, nbParams } = q;
  const offset = Math.pow(2, bits - 1);
  const parOctet = bits === 8 ? 1 : bits === 4 ? 2 : 4;
  const masque = bits === 8 ? 255 : bits === 4 ? 15 : 3;
  const out = new Float32Array(nbParams);
  for (let i = 0; i < nbParams; i++) {
    const paquet = codes[Math.floor(i / parOctet)];
    const decal = bits === 8 ? 0 : bits === 4 ? (i % 2 === 0 ? 0 : 4) : (i % 4) * 2;
    const niveau = ((paquet >>> decal) & masque) - offset;
    out[i] = niveau * echelle;
  }
  return out;
}

export interface ErreurQuantification {
  rmse: number;
  /** RMSE / (maxAbs - minAbs) — indépendant de l'échelle des poids. */
  rmseRelatif: number;
  /** Corrélation de Pearson entre poids originaux et déquantisés. */
  correlation: number;
}

export function erreurQuantification(originaux: Float32Array, reconstruits: Float32Array): ErreurQuantification {
  let mse = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < originaux.length; i++) {
    const d = originaux[i] - reconstruits[i];
    mse += d * d;
    min = Math.min(min, originaux[i]);
    max = Math.max(max, originaux[i]);
  }
  mse /= originaux.length;
  const plage = max - min || 1;
  // Corrélation de Pearson.
  const n = originaux.length;
  let sx = 0; let sy = 0; let sxy = 0; let sxx = 0; let syy = 0;
  for (let i = 0; i < n; i++) {
    const x = originaux[i]; const y = reconstruits[i];
    sx += x; sy += y; sxy += x * y; sxx += x * x; syy += y * y;
  }
  const num = n * sxy - sx * sy;
  const den = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy)) || 1;
  return { rmse: Math.sqrt(mse), rmseRelatif: Math.sqrt(mse) / plage, correlation: num / den };
}

/** Empreinte mémoire d'un modèle : nbParams × bits/8 + entêtes (64 Ko). */
export function estimerMemoireOctets(nbParams: number, bits: number): number {
  return nbParams * (bits / 8) + 65536;
}

export interface VerdictBudget {
  ok: boolean;
  memoireOctets: number;
  budgetOctets: number;
  depassement: number;
}

/** Vérifie qu'un modèle tient dans le budget VRAM cible de sa modalité. */
export function verifierBudget(nbParams: number, bits: number, budgetOctets: number): VerdictBudget {
  const memoireOctets = estimerMemoireOctets(nbParams, bits);
  return { ok: memoireOctets <= budgetOctets, memoireOctets, budgetOctets, depassement: Math.max(0, memoireOctets - budgetOctets) };
}

export interface SectionRapport {
  nom: string;
  bits: NiveauBits;
  nbParams: number;
  erreur: ErreurQuantification;
  memoireAvantOctets: number;
  memoireApresOctets: number;
  reductionPourcent: number;
}

/** Rapport de compression en Markdown (taille, réduction, dégradation). */
export function rapportCompression(sections: readonly SectionRapport[]): string {
  const lignes: string[] = [
    "# Rapport de compression",
    "",
    "| Modèle | Bits | Params | RMSE rel. | Corrélation | Avant | Après | Réduction |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const s of sections) {
    lignes.push(
      `| ${s.nom} | INT${s.bits} | ${s.nbParams} | ${(s.erreur.rmseRelatif * 100).toFixed(2)} % | ${s.erreur.correlation.toFixed(4)} | ${fmtOctets(s.memoireAvantOctets)} | ${fmtOctets(s.memoireApresOctets)} | ${s.reductionPourcent.toFixed(1)} % |`,
    );
  }
  return lignes.join("\n");
}

function fmtOctets(o: number): string {
  if (o >= 1 << 30) return `${(o / (1 << 30)).toFixed(2)} Gio`;
  if (o >= 1 << 20) return `${(o / (1 << 20)).toFixed(2)} Mio`;
  return `${(o / 1024).toFixed(1)} Kio`;
}
