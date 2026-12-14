/**
 * QUALITÉ PHOTORÉALISTE — mesure et post-traitement DÉTERMINISTES.
 *
 * POURQUOI CE MODULE (constat 2026-12-14) : le chemin Node renvoyait
 * `validationQualite: "non-evaluee"` — aucune image produite par Gen3 n'était
 * mesurée, alors que le service Python, lui, score et boucle sur un seuil de
 * 55. Résultat : un rendu totalement dégénéré (entropie 4,8 ; netteté 164)
 * traversait la cascade sans être signalé, et personne ne pouvait dire si
 * l'image était photoréaliste.
 *
 * Le score reprend EXACTEMENT les sous-scores et les poids du service Python
 * (`services/moteur-vision/moteur_vision.py`, `scorer_photorealisme`) afin que
 * les deux chemins parlent le même langage et comparent la même échelle 0-100.
 * Sans carte de profondeur (Depth-Anything), le total est ramené sur 80 comme
 * côté Python : les deux implémentations restent comparables.
 *
 * Honnêteté : c'est une HEURISTIQUE (netteté, entropie, dynamique tonale,
 * colorimétrie), pas un verdict absolu. Elle attrape le bruit, le flou et les
 * images délavées ; elle ne remplace pas un FID/KID sur corpus.
 */

export const SEUIL_PHOTOREALISME = 55;

/** Côté maximal du côté réduit avant mesure (comme le service Python). */
const COTE_MESURE = 320;

export interface MetriquesPhotoreal {
  netteteLaplacien: number;
  entropieBits: number;
  dynamiqueTonale: number;
  contrasteEcartType: number;
  coloration: number;
  /** Corrélation de Pearson entre pixels voisins (0 = bruit, ~0,95 = photo). */
  correlationVoisins: number;
  /** Corrélation inter-canaux moyenne (0 = canaux indépendants = bruit coloré). */
  correlationCanaux: number;
  /** p99 / médiane des gradients : une photo a des bords francs (ratio > 5),
   *  un aplat ou un bruit uniforme reste sous 4. */
  netteteRelative: number;
  scoreProfondeur: number | null;
}

export interface RapportQualite {
  /** Score 0-100, même échelle que le service Python. */
  score: number;
  seuil: number;
  seuilAtteint: boolean;
  verdict: "photoréaliste" | "insuffisant" | "dégénéré";
  /** Motif lisible quand le rendu est rejeté. */
  diagnostic: string | null;
  metriques: MetriquesPhotoreal;
}

function reduire(
  rgb: Uint8Array | Buffer,
  largeur: number,
  hauteur: number,
): { luma: Float64Array; r: Float64Array; g: Float64Array; b: Float64Array; n: number } {
  const pas = Math.max(1, Math.ceil(Math.max(largeur, hauteur) / COTE_MESURE));
  const n = Math.floor((largeur / pas)) * Math.floor((hauteur / pas));
  const luma = new Float64Array(n);
  const r = new Float64Array(n);
  const g = new Float64Array(n);
  const b = new Float64Array(n);
  let k = 0;
  for (let y = 0; y < hauteur; y += pas) {
    for (let x = 0; x < largeur; x += pas) {
      if (k >= n) break;
      const i = (y * largeur + x) * 3;
      const rv = rgb[i];
      const gv = rgb[i + 1];
      const bv = rgb[i + 2];
      r[k] = rv;
      g[k] = gv;
      b[k] = bv;
      luma[k] = 0.299 * rv + 0.587 * gv + 0.114 * bv;
      k++;
    }
  }
  return { luma, r, g, b, n: k };
}

/** Variance du Laplacien 4-voisins — mesure de netteté. */
function netteteLaplacien(luma: Float64Array, largeur: number, hauteur: number): number {
  const valeurs: number[] = [];
  for (let y = 1; y < hauteur - 1; y++) {
    for (let x = 1; x < largeur - 1; x++) {
      const i = y * largeur + x;
      valeurs.push(
        luma[i - largeur] + luma[i + largeur] + luma[i - 1] + luma[i + 1] - 4 * luma[i],
      );
    }
  }
  if (valeurs.length === 0) return 0;
  let moyenne = 0;
  for (const v of valeurs) moyenne += v;
  moyenne /= valeurs.length;
  let variance = 0;
  for (const v of valeurs) variance += (v - moyenne) * (v - moyenne);
  return variance / valeurs.length;
}

/** Entropie de Shannon de la luminance, en bits (max 8). */
function entropie(luma: Float64Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < luma.length; i++) {
    hist[Math.min(255, Math.max(0, Math.round(luma[i])))] += 1;
  }
  let bits = 0;
  for (let i = 0; i < 256; i++) {
    if (hist[i] === 0) continue;
    const p = hist[i] / luma.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** Amplitude tonale robuste (p1 → p99) normalisée, plus l'écart-type. */
function dynamiqueTonale(luma: Float64Array): { dynamique: number; ecartType: number } {
  const tri = Float64Array.from(luma).sort();
  const p1 = tri[Math.floor(0.01 * (tri.length - 1))];
  const p99 = tri[Math.floor(0.99 * (tri.length - 1))];
  let moyenne = 0;
  for (let i = 0; i < luma.length; i++) moyenne += luma[i];
  moyenne /= luma.length;
  let variance = 0;
  for (let i = 0; i < luma.length; i++) variance += (luma[i] - moyenne) ** 2;
  const ecartType = Math.sqrt(variance / luma.length);
  return { dynamique: (p99 - p1) / 255, ecartType: ecartType / 255 };
}

/** Colorimétrie Hasler-Süsstrunk (0 = gris, >40 = très coloré). */
function coloration(r: Float64Array, g: Float64Array, b: Float64Array): number {
  const n = r.length;
  if (n === 0) return 0;
  const rg = new Float64Array(n);
  const yb = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rg[i] = r[i] - g[i];
    yb[i] = 0.5 * (r[i] + g[i]) - b[i];
  }
  const stat = (a: Float64Array) => {
    let m = 0;
    for (let i = 0; i < a.length; i++) m += a[i];
    m /= a.length;
    let v = 0;
    for (let i = 0; i < a.length; i++) v += (a[i] - m) ** 2;
    return { moyenne: m, ecartType: Math.sqrt(v / a.length) };
  };
  const srg = stat(rg);
  const syb = stat(yb);
  return (
    Math.sqrt(srg.ecartType ** 2 + syb.ecartType ** 2) +
    0.3 * Math.sqrt(srg.moyenne ** 2 + syb.moyenne ** 2)
  );
}

/** Corrélation de Pearson entre deux échantillons de même longueur. */
function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  if (va <= 0 || vb <= 0) return 0;
  return cov / Math.sqrt(va * vb);
}

/**
 * Corrélation spatiale de la luminance entre pixels voisins.
 *
 * C'est le discriminant que le barème d'origine n'avait pas : une photographie
 * est localement lisse (voisins très corrélés, ~0,95), un bruit de diffusion
 * ne l'est pas (~0). Mesuré le 2026-12-14 : un rendu de bruit coloré obtenait
 * 100/100 avec les seuls sous-scores netteté/entropie/contraste/couleur.
 */
function correlationVoisins(luma: Float64Array, largeur: number, hauteur: number): number {
  const a: number[] = [];
  const b: number[] = [];
  for (let y = 0; y < hauteur; y++) {
    for (let x = 0; x < largeur - 1; x++) {
      a.push(luma[y * largeur + x]);
      b.push(luma[y * largeur + x + 1]);
    }
  }
  return pearson(a, b);
}

/**
 * Distribution des gradients : p99 / médiane.
 *
 * Discriminant mesuré le 2026-12-14 sur les rendus réels (SD-Turbo, 512) :
 * photo correcte 8,0–11,5 · bruit coloré 3,3 · image délavée 3,4. Une scène
 * photographiée a des bords francs et des zones lisses (distribution à queue
 * lourde) ; un rendu dégénéré a des gradients uniformes. Les sous-scores
 * d'origine ne voyaient pas cette différence.
 */
function netteteRelative(
  luma: Float64Array,
  largeur: number,
  hauteur: number,
): number {
  const gradients: number[] = [];
  for (let y = 1; y < hauteur - 1; y++) {
    for (let x = 1; x < largeur - 1; x++) {
      const i = y * largeur + x;
      const gx = luma[i + 1] - luma[i - 1];
      const gy = luma[i + largeur] - luma[i - largeur];
      gradients.push(Math.sqrt(gx * gx + gy * gy));
    }
  }
  if (gradients.length < 4) return 0;
  const tri = Float64Array.from(gradients).sort();
  const mediane = tri[Math.floor(tri.length / 2)] || 1e-6;
  const p99 = tri[Math.floor(tri.length * 0.99)] || 0;
  return p99 / mediane;
}

/** Corrélation inter-canaux : dans une scène réelle, R/G/B sont très liés. */
function correlationCanaux(
  r: Float64Array,
  g: Float64Array,
  b: Float64Array,
): number {
  return (Math.abs(pearson(r, g)) + Math.abs(pearson(g, b))) / 2;
}

/**
 * Évalue une image RGB (3 octets par pixel) et renvoie le rapport détaillé.
 * Même barème que le service Python, ramené sur 80 sans carte de profondeur.
 */
export function evaluerPhotorealisme(
  rgb: Uint8Array | Buffer,
  largeur: number,
  hauteur: number,
  carteProfondeur?: Float64Array,
): RapportQualite {
  const pas = Math.max(1, Math.ceil(Math.max(largeur, hauteur) / COTE_MESURE));
  const largeurR = Math.floor(largeur / pas);
  const hauteurR = Math.floor(hauteur / pas);
  const { luma, r, g, b } = reduire(rgb, largeur, hauteur);

  const net = netteteLaplacien(luma, largeurR, hauteurR);
  const ent = entropie(luma);
  const corrVoisins = correlationVoisins(luma, largeurR, hauteurR);
  const corrCanaux = correlationCanaux(r, g, b);
  const ratioGradients = netteteRelative(luma, largeurR, hauteurR);
  const { dynamique, ecartType } = dynamiqueTonale(luma);
  const col = coloration(r, g, b);

  const sNet = Math.min(1, Math.max(0, net / 500)) * 25;
  const sEnt = Math.min(1, Math.max(0, ent / 7)) * 25;
  const sDyn = Math.min(1, Math.max(0, dynamique / 0.85)) * 20;
  const sCol = Math.min(1, Math.max(0, col / 60)) * 10;

  let total = sNet + sEnt + sDyn + sCol;
  let sur100 = 80;
  let scoreProfondeur: number | null = null;
  if (carteProfondeur && carteProfondeur.length > 0) {
    let m = 0;
    for (let i = 0; i < carteProfondeur.length; i++) m += carteProfondeur[i];
    m /= carteProfondeur.length;
    let v = 0;
    for (let i = 0; i < carteProfondeur.length; i++) v += (carteProfondeur[i] - m) ** 2;
    scoreProfondeur = Math.min(1, Math.max(0, Math.sqrt(v / carteProfondeur.length) / 60)) * 20;
    total += scoreProfondeur;
    sur100 = 100;
  }

  // FACTEUR DE PLAUSIBILITÉ (2026-12-14) : les quatre sous-scores d'origine
  // récompensent l'énergie haute fréquence, donc le bruit les maximise. On
  // pondère par la cohérence spatiale et chromatique — une image non corrélée
  // n'est pas une photographie, quel que soit son « piqué » apparent.
  const plausibilite = Math.min(
    Math.max(0.02, Math.min(corrVoisins, corrCanaux === 0 ? 1 : corrCanaux) / 0.6),
    Math.max(0.02, Math.min(1, (ratioGradients - 3) / 5)),
  );
  const score = Math.round((1000 * total * plausibilite) / sur100) / 10;
  const seuilAtteint = score >= SEUIL_PHOTOREALISME;

  // Un rendu noyé (bruit coloré) ou délavé garde parfois un score moyen :
  // ces deux garde-fous nomment explicitement les échecs constatés le
  // 2026-12-14 (entropie 4,76 sur une image de bruit).
  let verdict: RapportQualite["verdict"] = seuilAtteint ? "photoréaliste" : "insuffisant";
  let diagnostic: string | null = seuilAtteint ? null : `score ${score} < seuil ${SEUIL_PHOTOREALISME}`;
  if (ratioGradients < 5) {
    verdict = "dégénéré";
    diagnostic = `image dégénérée : structure absente (gradients p99/médiane ${ratioGradients.toFixed(2)})`;
  } else if (corrVoisins < 0.5) {
    verdict = "dégénéré";
    diagnostic = `image dégénérée : bruit non corrélé spatialement (voisins ${corrVoisins.toFixed(3)})`;
  } else if (ent < 5.5) {
    verdict = "dégénéré";
    diagnostic = `image dégénérée : entropie ${ent.toFixed(2)} bits (bruit ou aplat)`;
  } else if (net < 100) {
    verdict = "dégénéré";
    diagnostic = `image dégénérée : netteté ${net.toFixed(1)} (flou ou échantillonnage cassé)`;
  }

  return {
    score,
    seuil: SEUIL_PHOTOREALISME,
    seuilAtteint,
    verdict,
    diagnostic,
    metriques: {
      netteteLaplacien: Math.round(net * 10) / 10,
      entropieBits: Math.round(ent * 100) / 100,
      dynamiqueTonale: Math.round(dynamique * 1000) / 1000,
      contrasteEcartType: Math.round(ecartType * 1000) / 1000,
      coloration: Math.round(col * 10) / 10,
      correlationVoisins: Math.round(corrVoisins * 1000) / 1000,
      correlationCanaux: Math.round(corrCanaux * 1000) / 1000,
      netteteRelative: Math.round(ratioGradients * 100) / 100,
      scoreProfondeur: scoreProfondeur === null ? null : Math.round(scoreProfondeur * 10) / 10,
    },
  };
}

/**
 * Agrandissement déterministe (bilinéaire + masque flou), utilisé par le
 * chemin Node quand le service Python (Real-ESRGAN) n'est pas disponible.
 *
 * Ce n'est PAS de la restauration : aucun détail n'est inventé, l'image est
 * simplement portée à une taille d'affichage supérieure avec une accentuation
 * contrôlée. Le champ `methode` le dit explicitement pour que la traçabilité
 * ne laisse pas croire à un upscale neuronal.
 */
export function agrandirDeterministe(
  rgb: Uint8Array | Buffer,
  largeur: number,
  hauteur: number,
  facteur = 2,
): { pixels: Uint8Array; largeur: number; hauteur: number; methode: string } {
  const f = Math.max(1, Math.min(4, Math.trunc(facteur)));
  const w2 = largeur * f;
  const h2 = hauteur * f;
  if (f === 1) {
    return { pixels: Uint8Array.from(rgb), largeur, hauteur, methode: "aucune" };
  }
  const bil = new Float32Array(w2 * h2 * 3);
  for (let y = 0; y < h2; y++) {
    const sy = Math.min(hauteur - 1, y / f);
    const y0 = Math.floor(sy);
    const y1 = Math.min(hauteur - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < w2; x++) {
      const sx = Math.min(largeur - 1, x / f);
      const x0 = Math.floor(sx);
      const x1 = Math.min(largeur - 1, x0 + 1);
      const fx = sx - x0;
      for (let c = 0; c < 3; c++) {
        const p00 = rgb[(y0 * largeur + x0) * 3 + c];
        const p01 = rgb[(y0 * largeur + x1) * 3 + c];
        const p10 = rgb[(y1 * largeur + x0) * 3 + c];
        const p11 = rgb[(y1 * largeur + x1) * 3 + c];
        bil[(y * w2 + x) * 3 + c] =
          p00 * (1 - fx) * (1 - fy) + p01 * fx * (1 - fy) + p10 * (1 - fx) * fy + p11 * fx * fy;
      }
    }
  }
  // Masque flou léger (accentuation) : compense le lissage du bilinéaire.
  const sortie = new Uint8Array(w2 * h2 * 3);
  const force = 0.35;
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      for (let c = 0; c < 3; c++) {
        const i = (y * w2 + x) * 3 + c;
        let somme = 0;
        let compte = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h2) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w2) continue;
            somme += bil[(yy * w2 + xx) * 3 + c];
            compte++;
          }
        }
        const moyenne = somme / compte;
        const valeur = bil[i] + force * (bil[i] - moyenne);
        sortie[i] = Math.max(0, Math.min(255, Math.round(valeur)));
      }
    }
  }
  return { pixels: sortie, largeur: w2, hauteur: h2, methode: `bilinéaire+accentuation x${f}` };
}
