import "server-only";

/**
 * POST-PHOTO GEN3 — FINITION PHOTORÉALISTE PIXEL PAR PIXEL des rendus
 * LOCAUX (moteur neural abstrait → livrable commercial).
 *
 * Demande propriétaire (2026-12-04) : « même en utilisant les ressources
 * abstraites que gen3 fournit via son réseau neuronal, il doit produire
 * des résultats parfaits et prêts pour être commercialisés ». Le moteur
 * scénique local (visual-scene) + son calque réaliste SVG
 * (rendu-photorealiste) produisent la COMPOSITION ; ce module applique la
 * FINITION OPTIQUE sur les PIXELS rastérisés — les traitements qui font
 * qu'une image « sort d'un objectif » plutôt que « d'un logiciel » :
 *
 *   1. BLOOM — halo lumineux des hautes lumières (copie éclaircie, floue,
 *      fusion écran) : la lumière rayonne au lieu d'être posée à plat ;
 *   2. ÉTALONNAGE PHOTO — split-toning chaud/froid (soft-light) : la
 *      signature colorimétrique des pellicules numériques ;
 *   3. VIGNETTE OPTIQUE — assombrissement des bords (multiply) : le
 *      regard est conduit vers le centre, effet d'objectif réel ;
 *   4. GRAIN DE FILM — bruit fractal fin (overlay) : casse le rendu
 *      « vectoriel » et donne la texture de capture ;
 *   5. ACCENTUATION FINALE — netteté de sortie (après tous les flous).
 *
 * DÉTERMINISTE : le grain et les opacités dérivent d'un PRNG semé par le
 * contenu (même rendu + même prompt → mêmes pixels bit à bit) — le cache
 * de contenu de media-service reste exact.
 *
 * JAMAIS BLOQUANT : tout incident rend l'image brute d'origine
 * (`applique: false`, détail honnête) — une finition ratée ne coûte
 * jamais un visuel.
 */

import sharp from "sharp";

/** Qualité JPEG de livraison locale (même standard que image-qualite.ts). */
const QUALITE_JPEG = 92;

/** Intensités par effet (bornées, calibrées « photo crédible »). */
const INTENSITES = {
  /** Atténuation du halo (fusion écran — 0.55 : présent mais pas éblouissant). */
  bloom: 0.55,
  etalonnage: 0.12,
  vignette: 0.32,
  grain: 0.1,
} as const;

export interface FinitionPhoto {
  buffer: Buffer;
  mime: string;
  /** TRUE quand la finition a réellement produit les pixels finaux. */
  applique: boolean;
  /** Effets réellement appliqués (traçabilité honnête). */
  meta: { bloom: boolean; etalonnage: boolean; vignette: boolean; grain: boolean; detail?: string };
}

/** PRNG mulberry32 — déterministe, rapide, sans dépendance. */
function prng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tampon de GRAIN de film : bruit RGB centré, alpha borné (overlay). */
function tamponGrain(w: number, h: number, seed: number, alpha: number): Buffer {
  const rng = prng(seed);
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const v = Math.floor(rng() * 255);
    buf[i * 4] = v;
    buf[i * 4 + 1] = v;
    buf[i * 4 + 2] = v;
    buf[i * 4 + 3] = Math.floor(alpha * 255);
  }
  return buf;
}

/** SVG d'une VIGNETTE optique (radial transparent → noir, multiply). */
function svgVignette(w: number, h: number, intensite: number): Buffer {
  return Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs><radialGradient id="v" cx="50%" cy="47%" r="72%">
        <stop offset="0%" stop-color="#000" stop-opacity="0"/>
        <stop offset="70%" stop-color="#000" stop-opacity="0"/>
        <stop offset="100%" stop-color="#000" stop-opacity="${intensite.toFixed(2)}"/>
      </radialGradient></defs>
      <rect width="${w}" height="${h}" fill="url(#v)"/>
    </svg>`,
  );
}

/** SVG d'ÉTALONNAGE photo : voile chaud (hautes lumières) → froid (ombres). */
function svgEtalonnage(w: number, h: number, intensite: number): Buffer {
  return Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#ffb36b" stop-opacity="${intensite.toFixed(2)}"/>
        <stop offset="50%" stop-color="#000" stop-opacity="0"/>
        <stop offset="100%" stop-color="#3a6cff" stop-opacity="${intensite.toFixed(2)}"/>
      </linearGradient></defs>
      <rect width="${w}" height="${h}" fill="url(#g)"/>
    </svg>`,
  );
}

/**
 * Finition PHOTORÉALISTE d'un rendu local rastérisé (PNG du moteur) →
 * JPEG qualité 92 avec bloom, étalonnage, vignette, grain, netteté.
 * Entrée ≥ 4096 octets (sinon flux de test — livré tel quel).
 */
export async function finitionPhotoRealiste(
  brut: { buffer: Buffer; mime: string },
  options: { seed: number },
): Promise<FinitionPhoto> {
  const meta: FinitionPhoto["meta"] = { bloom: false, etalonnage: false, vignette: false, grain: false };
  if (!brut?.buffer || brut.buffer.length < 4096) {
    return { buffer: brut?.buffer ?? Buffer.alloc(0), mime: brut?.mime ?? "image/jpeg", applique: false, meta: { ...meta, detail: "flux trop court pour finition" } };
  }
  try {
    const base = sharp(brut.buffer, { failOn: "none" }).rotate();
    const { width: w, height: h } = await base.metadata();
    if (!w || !h || w < 128 || h < 128) throw new Error("dimensions hors fenêtre de finition");
    const rng = prng(options.seed >>> 0 || 1);

    // 1) BLOOM : les hautes lumières rayonnent (écran) — l'ordre compte :
    // le bloom doit s'appliquer AVANT la vignette pour rester vivant aux bords.
    // (Constat sharp 1 : `.linear` ne peut PAS étendre le nombre de canaux —
    // chaque couche reste en sRGB 3 canaux. Constat sharp 2 : un seul
    // `.linear` par pipeline — les deux réglages sont donc DEUX pipelines
    // chaînés : éclaircir, puis flouter + atténuer avant la fusion écran.)
    const bloomEclairci = await sharp(brut.buffer, { failOn: "none" })
      .removeAlpha()
      .toColourspace("srgb")
      .linear([1.45, 1.45, 1.45], [-78, -78, -78])
      .png()
      .toBuffer();
    const bloom = await sharp(bloomEclairci, { failOn: "none" })
      .blur(Math.max(8, Math.round(Math.min(w, h) / 90)))
      .linear([0.55, 0.55, 0.55], [0, 0, 0])
      .png()
      .toBuffer();
    let etape = sharp(brut.buffer, { failOn: "none" }).rotate()
      .composite([{ input: bloom, blend: "screen" }]);
    meta.bloom = true;

    // 2) ÉTALONNAGE photo (soft-light) — signature colorimétrique.
    etape = etape.composite([{ input: svgEtalonnage(w, h, INTENSITES.etalonnage), blend: "soft-light" }]);
    meta.etalonnage = true;

    // 3) VIGNETTE optique (multiply).
    etape = etape.composite([{ input: svgVignette(w, h, INTENSITES.vignette), blend: "multiply" }]);
    meta.vignette = true;

    // 4) GRAIN de film (overlay) — semé par le contenu : déterministe.
    const intensiteGrain = INTENSITES.grain + rng() * 0.02;
    etape = etape.composite([{ input: tamponGrain(w, h, options.seed, intensiteGrain), raw: { width: w, height: h, channels: 4 }, blend: "overlay" }]);
    meta.grain = true;

    // 5) Sortie : netteté finale + JPEG 92 progressif (standard livraison).
    const fini = await etape
      .sharpen({ sigma: 0.8, m1: 0.5, m2: 1.4 })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: QUALITE_JPEG, progressive: true, chromaSubsampling: "4:4:4" })
      .toBuffer();
    if (fini.length < 1024) throw new Error("finition : sortie anormalement courte");
    return { buffer: fini, mime: "image/jpeg", applique: true, meta };
  } catch (erreur) {
    return {
      buffer: brut.buffer,
      mime: brut.mime,
      applique: false,
      meta: { ...meta, detail: `repli rendu brut : ${erreur instanceof Error ? erreur.message : String(erreur)}` },
    };
  }
}
