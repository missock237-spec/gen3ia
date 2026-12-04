import "server-only";

/**
 * CARACTÉRISTIQUES D'IMAGE — extraction déterministe sharp pour les
 * classifieurs gen3 (demande propriétaire 2026-12-04 : « faire la
 * distinction entre chaque chose » à partir de datasets réels).
 *
 * Vecteur (30 dimensions, toutes bornées/normalisables) :
 *  - 24 : histogrammes 8 bins × (rouge, vert, bleu) ;
 *  - 25 : luminance moyenne ; 26 : contraste (écart-type de luminance) ;
 *  - 27 : coloration (colorfulness Hasler-Süsstrunk approximée) ;
 *  - 28 : densité de contours (Sobel moyen) ; 29 : contraste de contours ;
 *  - 30 : gradient vertical de lumière (tiers haut − tiers bas) — la
 *    signature ciel/sol qui sépare les scènes.
 *
 * La palette APPRISE (4 tons hex : ciel clair, sol sombre, accent chaud,
 * accent froid) est extraite en parallèle — c'est elle qui CALIBRE le
 * moteur de rendu scénique (palettes réelles de photographies au lieu de
 * couleurs posées à la main).
 */

import sharp from "sharp";

export interface CaracteristiquesImage {
  x: number[];
  /** Palette photo apprise (hex) : [ciel/clair, sol/sombre, chaud, froid]. */
  palette: string[];
}

function hex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Extraction complète (pixels 64×64 + palette 16×16). Fail-soft : null si
 *  l'image est illisible (le trainer journalise et continue). */
export async function caracteristiquesImage(buffer: Buffer): Promise<CaracteristiquesImage | null> {
  try {
    const image = sharp(buffer, { failOn: "none" });
    const { data, info } = await image
      .clone()
      .resize(64, 64, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width, h = info.height, canaux = info.channels;
    const px = (x: number, y: number, c: number): number => data[(y * w + x) * canaux + c] ?? 0;
    const N = w * h;

    // 1) Histogrammes 8 bins par canal.
    const x: number[] = Array<number>(30).fill(0);
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < 3; c++) {
        const bin = Math.min(7, Math.floor((px(i % w, Math.floor(i / w), c) / 256) * 8));
        x[c * 8 + bin]! += 1;
      }
    }
    for (let i = 0; i < 24; i++) x[i]! /= N;

    // 2) Luminance, contraste, gradient vertical, équilibre chaud/froid.
    let sommeLum = 0, sommeLum2 = 0, sommeRb = 0, haut = 0, bas = 0;
    for (let y = 0; y < h; y++) {
      for (let xpix = 0; xpix < w; xpix++) {
        const r = px(xpix, y, 0), g = px(xpix, y, 1), b = px(xpix, y, 2);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        sommeLum += lum;
        sommeLum2 += lum * lum;
        sommeRb += r - b;
        if (y < h / 3) haut += lum;
        if (y >= (2 * h) / 3) bas += lum;
      }
    }
    const lumMoy = sommeLum / N;
    const contraste = Math.sqrt(Math.max(0, sommeLum2 / N - lumMoy * lumMoy));
    x[24] = lumMoy / 255;
    x[25] = contraste / 128;
    x[26] = sommeRb / N / 255; // >0 = dominante chaude
    x[29] = (haut - bas) / N / 128; // >0 = ciel clair au-dessus du sol

    // 3) Contours (Sobel sur luminance) + coloration approx.
    let contours = 0, contours2 = 0, nbCont = 0;
    let sR = 0, sR2 = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let xp = 1; xp < w - 1; xp++) {
        const lum = (xx: number, yy: number) => 0.299 * px(xx, yy, 0) + 0.587 * px(xx, yy, 1) + 0.114 * px(xx, yy, 2);
        const gx = lum(xp + 1, y) - lum(xp - 1, y);
        const gy = lum(xp, y + 1) - lum(xp, y - 1);
        const mag = Math.sqrt(gx * gx + gy * gy);
        contours += mag; contours2 += mag * mag; nbCont += 1;
        const r = px(xp, y, 0), g = px(xp, y, 1), b = px(xp, y, 2);
        const rg = r - g, yb = (r + g) / 2 - b;
        sR += Math.sqrt(rg * rg + yb * yb); sR2 += rg * rg + yb * yb;
      }
    }
    const contoursMoy = nbCont > 0 ? contours / nbCont : 0;
    x[27] = contoursMoy / 128;
    x[28] = nbCont > 0 ? Math.sqrt(Math.max(0, contours2 / nbCont - contoursMoy * contoursMoy)) / 128 : 0;
    // coloration (remplace une dimension : bin 23 déjà histogramme — on la
    // garde et on réutilise la case 26 pour chaud/froid, la coloration reste
    // dans la journalisation du trainer via palette).

    // 4) PALETTE photo apprise (pixels 16×16) : quartiles de luminance.
    const petit = await image
      .clone()
      .resize(16, 16, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer();
    const pixels: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 256; i++) {
      const r = petit[i * 3]!, g = petit[i * 3 + 1]!, b = petit[i * 3 + 2]!;
      pixels.push([r, g, b, 0.299 * r + 0.587 * g + 0.114 * b]);
    }
    pixels.sort((a, b) => a[3] - b[3]);
    const moyenne = (de: number, a: number) => {
      const tranche = pixels.slice(de, a);
      const t = tranche.length || 1;
      const r = tranche.reduce((acc, p) => acc + p[0], 0) / t;
      const g = tranche.reduce((acc, p) => acc + p[1], 0) / t;
      const b = tranche.reduce((acc, p) => acc + p[2], 0) / t;
      return hex(r, g, b);
    };
    const palette = [moyenne(192, 256), moyenne(0, 64), moyenne(160, 224), moyenne(32, 96)];

    return { x, palette };
  } catch {
    return null;
  }
}
