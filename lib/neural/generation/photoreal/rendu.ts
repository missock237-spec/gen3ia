/**
 * MOTEUR PHOTORÉALISTE LOCAL — calcul de pixels PUR, sans IA externe,
 * sans réseau, sans GPU.
 *
 * Remplace l'illustration vectorielle stylisée (visual-scene.ts) quand
 * la demande est une SCÈNE NATURELLE : même vocabulaire sémantique que
 * scene-spec.ts (sujet / cadre / moment / météo / graine), mais rendu
 * en raster photoréaliste.
 *
 * ARCHITECTURE (terrain en un seul passage + calques + post-traitement) :
 *
 *   1. CIEL      — gradient atmosphérique physique simplifié (diffusion
 *                  Rayleigh : zénith bleu profond → horizon chaud), bande
 *                  chaude près de l'horizon, soleil (disque + halos
 *                  exponentiels), étoiles + Voie lactée fbm + lune la nuit,
 *                  nuages = 2 couches fbm avec domaine warping, éclairage
 *                  de bord vers le soleil (silver lining) et advection
 *                  par le vent.
 *   2. RELIEF    — chaînes en couches ridged (2 à 4 plans) avec PARALLAXE,
 *                  ombrage par pente locale, couleur par altitude (neige),
 *                  brouillard de distance mélangé au ciel à l'horizon
 *                  (perspective aérienne).
 *   3. EAU       — océan/lac/plage : réflexion du ciel (miroir compressé)
 *                  + fresnel, couleur propre par profondeur, sun glitter
 *                  (scintillement haute fréquence sous le soleil), lignes
 *                  de vagues avec phase temporelle `temps`, écume.
 *   4. SOL       — textures fbm multi-échelles (herbe, sable, dunes avec
 *                  ombrage directionnel), arbres analytiques (feuillus à
 *                  canopée de bruit, conifères étagés, palmiers), ombres
 *                  portées douces orientées soleil.
 *   5. SUJETS    — phare (tour striée + galerie + faisceau volumétrique
 *                  nocturne), voilier (coque, voiles voûtées, reflet),
 *                  arbre, fleurs au premier plan — ombrage cohérent avec
 *                  la direction du soleil.
 *   6. MÉTÉO     — pluie (stries advectées), brouillard (voile par
 *                  profondeur), neige (flocons + sol blanc), orage (ciel
 *                  sombre + éclair déterministe).
 *   7. POST      — exposition automatique (luminance moyenne), tonemapping
 *                  ACES approximé, vignette, grain de film gaussien seedé,
 *                  aberration chromatique radiale subtile (optionnelle).
 *
 * PERFORMANCE : tables de bruit précalculées (classe Bruit), lignes de
 * crête / couleurs de ciel précalculées par colonne / ligne, écriture dans
 * un Float32Array puis un Uint8Array — aucune allocation par pixel.
 * Cible : 1280×720 < 3 s CPU Node.
 *
 * DÉTERMINISME : même graine → mêmes pixels bit-à-bit (aucun Math.random ;
 * tout l'aléa passe par mulberry32 et des hachages entiers seedés).
 *
 * Module PUR — dépendances : ./bruit (interne) et node:perf_hooks pour la
 * mesure du temps. Aucune dépendance externe, aucun appel réseau.
 */

import { Bruit, bruitBlanc2D, bruitBlanc3D, creerGraine, mulberry32 } from "./bruit";
import { PALETTES_VISUELLES_IT154 } from "./palettes-visuelles-it154";
import { performance } from "node:perf_hooks";

/* ================================================================== */
/* Types publics                                                       */
/* ================================================================== */

/** Triplet couleur (sRGB 0..255 à la définition, linéaire 0..1+ au rendu). */
export type RGB = [number, number, number];

/** Moment de la journée (extension de MomentScene avec matin / midi). */
export type MomentPhotoreal = "aube" | "matin" | "midi" | "crepuscule" | "nuit";

/** Cadre / environnement (extension de CadreScene avec plage et ciel). */
export type CadrePhotoreal =
  | "ocean" | "plage" | "montagne" | "foret" | "campagne"
  | "ville" | "desert" | "lac" | "ciel" | "espace";

/** Météo (alignée sur MeteoScene). */
export type MeteoPhotoreal = "clair" | "nuages" | "pluie" | "orage" | "neige" | "brouillard";

/** Spécification de scène photoréaliste (compatible avec SceneSpec). */
export interface ScenePhotoreal {
  /** Sujet principal dessiné (optionnel : null = paysage seul). */
  sujet?: { type: string; label?: string } | null;
  /** Cadre de la scène (ocean, plage, montagne, foret, campagne…). */
  cadre: CadrePhotoreal | string;
  /** Moment de la journée (défaut : midi). */
  moment?: MomentPhotoreal | string;
  /** Météo(s) — chaîne unique ou liste (défaut : clair). */
  meteo?: MeteoPhotoreal | string | ReadonlyArray<string>;
  /** Style demandé (informatif : le moteur est photoréaliste). */
  style?: string;
  /** Graine de déterminisme (même graine → mêmes pixels). */
  graine: number;
  /** Largeur en pixels. */
  largeur: number;
  /** Hauteur en pixels. */
  hauteur: number;
}

/** Options fines du rendu. */
export interface OptionsPhotoreal {
  /** Phase temporelle (vagues, pluie, flocons, advection) — défaut 0.35. */
  temps?: number;
  /** Aberration chromatique radiale sur les bords — défaut vrai (subtile). */
  aberrationChromatique?: boolean;
  /** Intensité du grain de film (1 = subtil) — défaut 1. */
  intensiteGrain?: number;
}

/** Métadonnées honnêtes du rendu (traçabilité des calques). */
export interface MetaPhotoreal {
  calques: string[];
  graine: number;
  tempsMs: number;
  scene: { sujet: string | null; cadre: string; moment: string; meteo: string[] };
}

/** Résultat : pixels RGB 8 bits entrelacés + métadonnées. */
export interface ResultatPhotoreal {
  pixels: Uint8Array;
  largeur: number;
  hauteur: number;
  meta: MetaPhotoreal;
}

/* ================================================================== */
/* Utilitaires mathématiques                                           */
/* ================================================================== */

function borne(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function borne01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Interpolation douce (smoothstep) entre deux bornes. */
function doux(e0: number, e1: number, x: number): number {
  const t = borne01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Convertit un triplet sRGB 0..255 en linéaire 0..1 (approx gamma 2.2). */
function srgbVersLin(c: readonly number[]): RGB {
  return [Math.pow(c[0] / 255, 2.2), Math.pow(c[1] / 255, 2.2), Math.pow(c[2] / 255, 2.2)];
}

/** LUT gamma (linéaire → sRGB 8 bits), 2048 entrées, précalculée une fois. */
const LUT_GAMMA: Uint8Array = (() => {
  const n = 2048;
  const t = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = Math.round(255 * Math.pow(i / (n - 1), 1 / 2.2));
  }
  return t;
})();

/** Tonemapping ACES approximé (Narkowicz) — entrée/sortie dans [0,1]. */
function aces(x: number): number {
  const v = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return borne01(v);
}

/* ================================================================== */
/* Palettes par moment (sRGB, converties en linéaire au chargement)     */
/* ================================================================== */

interface PaletteMoment {
  zenit: RGB; // couleur au zénith
  horizon: RGB; // couleur à l'horizon
  kGradient: number; // exposant du gradient (> 1 : transition près de l'horizon)
  soleil: RGB; // couleur du disque solaire
  lueur: RGB; // couleur du halo
  iLueur: number; // intensité du halo
  bande: RGB; // bande colorée près de l'horizon (aube/crepuscule)
  forceBande: number;
  nuageClair: RGB; // nuages : face éclairée
  nuageOmbre: RGB; // nuages : face ombrée
  elevationSoleil: number; // fraction de la hauteur du ciel (< 0 = couché)
  ambient: number; // lumière ambiante (relief, sujets)
  lune: boolean; // lune visible
}

const PALETTES: Record<string, PaletteMoment> = {
  aube: {
    zenit: srgbVersLin([64, 82, 148]),
    horizon: srgbVersLin([252, 168, 118]),
    kGradient: 1.9,
    soleil: srgbVersLin([255, 208, 140]),
    lueur: srgbVersLin([255, 152, 84]),
    iLueur: 1.5,
    bande: srgbVersLin([238, 138, 138]),
    forceBande: 0.5,
    nuageClair: srgbVersLin([255, 202, 168]),
    nuageOmbre: srgbVersLin([122, 92, 118]),
    elevationSoleil: 0.1,
    ambient: 0.62,
    lune: false,
  },
  matin: {
    zenit: srgbVersLin([74, 136, 212]),
    horizon: srgbVersLin([214, 228, 238]),
    kGradient: 2.4,
    soleil: srgbVersLin([255, 244, 214]),
    lueur: srgbVersLin([255, 218, 152]),
    iLueur: 0.7,
    bande: srgbVersLin([255, 214, 170]),
    forceBande: 0.22,
    nuageClair: srgbVersLin([248, 246, 240]),
    nuageOmbre: srgbVersLin([148, 160, 178]),
    elevationSoleil: 0.3,
    ambient: 0.9,
    lune: false,
  },
  midi: {
    zenit: srgbVersLin([38, 96, 196]),
    horizon: srgbVersLin([176, 208, 232]),
    kGradient: 2.6,
    soleil: srgbVersLin([255, 251, 232]),
    lueur: srgbVersLin([255, 246, 214]),
    iLueur: 0.4,
    bande: srgbVersLin([210, 226, 240]),
    forceBande: 0.1,
    nuageClair: srgbVersLin([244, 246, 250]),
    nuageOmbre: srgbVersLin([112, 126, 148]),
    elevationSoleil: 0.72,
    ambient: 1.0,
    lune: false,
  },
  crepuscule: {
    zenit: srgbVersLin([46, 40, 92]),
    horizon: srgbVersLin([255, 118, 62]),
    kGradient: 1.7,
    soleil: srgbVersLin([255, 190, 110]),
    lueur: srgbVersLin([255, 118, 52]),
    iLueur: 1.8,
    bande: srgbVersLin([214, 92, 108]),
    forceBande: 0.42,
    nuageClair: srgbVersLin([255, 172, 124]),
    nuageOmbre: srgbVersLin([84, 62, 96]),
    elevationSoleil: 0.055,
    ambient: 0.5,
    lune: false,
  },
  nuit: {
    zenit: srgbVersLin([7, 10, 24]),
    horizon: srgbVersLin([26, 36, 62]),
    kGradient: 2.2,
    soleil: srgbVersLin([255, 244, 210]),
    lueur: srgbVersLin([168, 182, 214]),
    iLueur: 0.3,
    bande: srgbVersLin([30, 40, 66]),
    forceBande: 0.25,
    nuageClair: srgbVersLin([38, 44, 66]),
    nuageOmbre: srgbVersLin([10, 13, 24]),
    elevationSoleil: -0.4,
    ambient: 0.16,
    lune: true,
  },
};

/* ================================================================== */
/* Normalisation de la scène                                           */
/* ================================================================== */

interface SceneNormale {
  sujet: { type: string; label: string } | null;
  cadre: string;
  moment: MomentPhotoreal;
  meteos: MeteoPhotoreal[];
}

function normaliserScene(scene: ScenePhotoreal): SceneNormale {
  const brut = String(scene.moment ?? "midi").toLowerCase();
  const moment: MomentPhotoreal =
    brut === "jour" || brut === "midi" ? "midi"
    : brut === "matin" ? "matin"
    : brut === "aube" ? "aube"
    : brut === "crepuscule" || brut === "soir" ? "crepuscule"
    : brut === "nuit" ? "nuit"
    : "midi";

  const bruts: string[] = Array.isArray(scene.meteo)
    ? scene.meteo.map(String)
    : scene.meteo ? [String(scene.meteo)] : [];
  const meteos: MeteoPhotoreal[] = [];
  for (const m of bruts) {
    const v = m.toLowerCase();
    const canon: MeteoPhotoreal | null =
      v === "nuageux" || v === "nuages" ? "nuages"
      : v === "pluie" ? "pluie"
      : v === "orage" ? "orage"
      : v === "neige" ? "neige"
      : v === "brouillard" || v === "brume" ? "brouillard"
      : v === "clair" ? "clair"
      : null;
    if (canon && canon !== "clair" && !meteos.includes(canon)) meteos.push(canon);
  }
  if (meteos.length === 0) meteos.push("clair");

  const sujet = scene.sujet
    ? { type: String(scene.sujet.type), label: String(scene.sujet.label ?? scene.sujet.type) }
    : null;

  return { sujet, cadre: String(scene.cadre).toLowerCase(), moment, meteos };
}

/* ================================================================== */
/* Primitives de dessin (calques analytiques)                          */
/* ================================================================== */

/** Mélange un disque flou (alpha progressif) dans le tampon linéaire. */
function tracerDisque(
  img: Float32Array, L: number, H: number,
  cx: number, cy: number, rayon: number,
  r: number, g: number, b: number, alpha: number,
): void {
  const x0 = Math.max(0, Math.floor(cx - rayon));
  const x1 = Math.min(L - 1, Math.ceil(cx + rayon));
  const y0 = Math.max(0, Math.floor(cy - rayon));
  const y1 = Math.min(H - 1, Math.ceil(cy + rayon));
  const r2 = rayon * rayon;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      const a = alpha * (1 - d2 / r2);
      const o = (y * L + x) * 3;
      img[o] += (r - img[o]) * a;
      img[o + 1] += (g - img[o + 1]) * a;
      img[o + 2] += (b - img[o + 2]) * a;
    }
  }
}

/** Ajoute ADDITIVEMENT un disque flou (glows, faisceaux, éclairs). */
function ajouterDisque(
  img: Float32Array, L: number, H: number,
  cx: number, cy: number, rayon: number,
  r: number, g: number, b: number, intensite: number,
): void {
  const x0 = Math.max(0, Math.floor(cx - rayon));
  const x1 = Math.min(L - 1, Math.ceil(cx + rayon));
  const y0 = Math.max(0, Math.floor(cy - rayon));
  const y1 = Math.min(H - 1, Math.ceil(cy + rayon));
  const r2 = rayon * rayon;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      const a = intensite * (1 - d2 / r2);
      const o = (y * L + x) * 3;
      img[o] += r * a;
      img[o + 1] += g * a;
      img[o + 2] += b * a;
    }
  }
}

/** Trace un segment effilé par disques successifs (troncs, rameaux). */
function tracerSegment(
  img: Float32Array, L: number, H: number,
  x0: number, y0: number, x1: number, y1: number,
  epaisseur: number,
  r: number, g: number, b: number, alpha: number,
): void {
  const pas = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let i = 0; i <= pas; i++) {
    const t = i / pas;
    const w = epaisseur * (0.45 + 0.55 * t);
    tracerDisque(img, L, H, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, Math.max(0.8, w), r, g, b, alpha);
  }
}

/* ================================================================== */
/* Arbres analytiques                                                  */
/* ================================================================== */

interface ParametresArbre {
  img: Float32Array;
  L: number;
  H: number;
  x: number;
  yBase: number;
  taille: number; // hauteur approx. en px
  type: "feuillu" | "conifere" | "palmier";
  teinte: RGB; // couleur du feuillage (linéaire)
  dirSoleil: number; // +1 : soleil à droite de l'arbre
  lumiere: number; // lumière ambiante de la scène (0.16 nuit → 1 midi)
  bruit: Bruit;
  jitter: number; // variation individuelle (0..1)
  alpha: number; // atténué pour les rangées lointaines
  colBrume: RGB;
  forceBrume: number;
}

/** Dessine un arbre analytique (feuillu / conifère / palmier). */
function dessinerArbre(p: ParametresArbre): void {
  const { img, L, H, x, yBase, taille, type, teinte, dirSoleil, bruit, jitter } = p;
  const a = p.alpha;
  const lt = 0.25 + p.lumiere * 0.75; // facteur de lumière du bois

  if (type === "palmier") {
    const courbe = (jitter - 0.5) * 0.8;
    const hT = taille * 0.72;
    const bx = x + courbe * hT * 0.35;
    const by = yBase - hT;
    tracerSegment(img, L, H, x, yBase, bx, by, taille * 0.055, 0.13 * lt, 0.09 * lt, 0.055 * lt, a);
    const nbPalmes = 9;
    for (let i = 0; i < nbPalmes; i++) {
      const ang = -Math.PI + (i / (nbPalmes - 1)) * Math.PI + (jitter - 0.5) * 0.3;
      const longueur = taille * (0.5 + 0.16 * bruit.valeur2D(i * 3.7, jitter * 9));
      const dx = Math.cos(ang);
      const dy0 = Math.sin(ang) * 0.55;
      const droop = dy0 > -0.2 ? 1.25 : 0.7;
      for (let sIdx = 0; sIdx <= 30; sIdx++) {
        const s = sIdx / 30;
        const px = bx + dx * longueur * s;
        const py = by + dy0 * longueur * s + longueur * 0.55 * s * s * droop;
        const rr = Math.max(0.8, taille * 0.028 * (1 - s * 0.82));
        const lum = borne(0.6 + 0.4 * (1 - s) + (dx * dirSoleil + 0.4) * 0.16, 0.35, 1.25);
        tracerDisque(img, L, H, px, py, rr, teinte[0] * lum, teinte[1] * lum, teinte[2] * lum, a);
      }
    }
    for (let i = 0; i < 3; i++) {
      tracerDisque(img, L, H, bx + (i - 1) * taille * 0.05, by + taille * 0.035, taille * 0.03, 0.13 * lt, 0.09 * lt, 0.05 * lt, a);
    }
    return;
  }

  if (type === "conifere") {
    const hT = taille;
    const rBase = taille * 0.3;
    tracerSegment(img, L, H, x, yBase, x, yBase - hT * 0.14, taille * 0.05, 0.1 * lt, 0.07 * lt, 0.045 * lt, a);
    const y0 = Math.max(0, Math.floor(yBase - hT));
    const y1 = Math.min(H - 1, Math.ceil(yBase - hT * 0.08));
    for (let y = y0; y <= y1; y++) {
      const t = borne01((yBase - y) / hT);
      const rayon = rBase * (1 - t) * (0.62 + 0.38 * Math.abs(Math.sin(t * 9 + jitter * 6)));
      const wn = bruit.valeur2D(x * 0.24, y * 0.24 + jitter * 31);
      const rEff = rayon * (0.82 + 0.36 * wn);
      if (rEff < 0.5) continue;
      const px0 = Math.max(0, Math.floor(x - rEff));
      const px1 = Math.min(L - 1, Math.ceil(x + rEff));
      for (let px = px0; px <= px1; px++) {
        const dx = Math.abs(px - x);
        if (dx > rEff) continue;
        const bord = 1 - doux(rEff * 0.72, rEff, dx);
        const lum = borne(
          0.5 + 0.42 * ((px - x) * dirSoleil) / Math.max(1, rEff) + 0.16 * (1 - t) + 0.2 * (wn - 0.5),
          0.28, 1.15,
        );
        const o = (y * L + px) * 3;
        // Couleur fondue vers la brume AVANT le mélange (pas de rectangle).
        const fb = p.forceBrume;
        const rr = teinte[0] * lum + (p.colBrume[0] - teinte[0] * lum) * fb;
        const gg = teinte[1] * lum + (p.colBrume[1] - teinte[1] * lum) * fb;
        const bb = teinte[2] * lum + (p.colBrume[2] - teinte[2] * lum) * fb;
        const al = a * bord * (1 - fb * 0.35);
        img[o] += (rr - img[o]) * al;
        img[o + 1] += (gg - img[o + 1]) * al;
        img[o + 2] += (bb - img[o + 2]) * al;
      }
    }
  } else {
    // Feuillu : tronc + canopée = champ de « blobs » au bord bruité.
    const hT = taille;
    const cy = yBase - hT * 0.62;
    const R = taille * 0.42;
    tracerSegment(img, L, H, x, yBase, x + (jitter - 0.5) * taille * 0.1, cy + R * 0.4, taille * 0.055, 0.11 * lt, 0.075 * lt, 0.05 * lt, a);
    const blobs: number[] = [];
    // Blob central (remplit le cœur de la canopée) + 11 blobs satellites.
    blobs.push(0, 0, R * 0.62);
    for (let i = 0; i < 11; i++) {
      const rg = mulberry32(creerGraine(i * 7 + 1, Math.round(jitter * 1e6)));
      blobs.push((rg() - 0.5) * 1.15 * R, (rg() - 0.5) * 0.6 * R, R * (0.3 + 0.24 * rg()));
    }
    const nbBlobs = 12;
    const px0 = Math.max(0, Math.floor(x - R * 1.7));
    const px1 = Math.min(L - 1, Math.ceil(x + R * 1.7));
    const y0 = Math.max(0, Math.floor(cy - R * 1.7));
    const y1 = Math.min(H - 1, Math.ceil(cy + R * 1.7));
    for (let y = y0; y <= y1; y++) {
      for (let px = px0; px <= px1; px++) {
        let champ = 0;
        for (let i = 0; i < nbBlobs; i++) {
          const bdx = px - (x + blobs[i * 3]);
          const bdy = y - (cy + blobs[i * 3 + 1]);
          const b = blobs[i * 3 + 2];
          const d = Math.sqrt(bdx * bdx + bdy * bdy) / b;
          if (d < 1) champ += Math.pow(1 - d, 1.7);
        }
        if (champ < 0.2) continue;
        const en = bruit.valeur2D(px * 0.2, y * 0.2 + jitter * 57) * 0.55 + bruit.valeur2D(px * 0.06, y * 0.06) * 0.45;
        champ *= 0.72 + 0.6 * en;
        const al = a * doux(0.26, 0.5, champ);
        if (al <= 0.004) continue;
        const lum = borne(
          0.4 + 0.62 * borne01(0.5 + ((px - x) * dirSoleil) / (R * 0.9)) + 0.3 * ((y - cy) / (R * 1.4)) + (en - 0.5) * 0.42,
          0.22, 1.3,
        );
        const o = (y * L + px) * 3;
        const fb = p.forceBrume;
        const rr = teinte[0] * lum + (p.colBrume[0] - teinte[0] * lum) * fb;
        const gg = teinte[1] * lum + (p.colBrume[1] - teinte[1] * lum) * fb;
        const bb = teinte[2] * lum + (p.colBrume[2] - teinte[2] * lum) * fb;
        const alF = al * (1 - fb * 0.35);
        img[o] += (rr - img[o]) * alF;
        img[o + 1] += (gg - img[o + 1]) * alF;
        img[o + 2] += (bb - img[o + 2]) * alF;
      }
    }
  }
}

/** Ombre portée douce d'un arbre sur le sol (direction anti-soleil). */
function ombreArbre(
  img: Float32Array, L: number, H: number,
  x: number, yBase: number, taille: number,
  dirAntiSoleil: number, elongation: number, alpha: number,
): void {
  const cx = x + dirAntiSoleil * taille * elongation * 0.55;
  const rx = taille * (0.45 + elongation * 0.55);
  const ry = taille * 0.09;
  const px0 = Math.max(0, Math.floor(cx - rx));
  const px1 = Math.min(L - 1, Math.ceil(cx + rx));
  const y0 = borne(Math.floor(yBase - ry), 0, H - 1);
  const y1 = borne(Math.ceil(yBase + ry * 1.8), 0, H - 1);
  for (let y = y0; y <= y1; y++) {
    for (let px = px0; px <= px1; px++) {
      const nx = (px - cx) / rx;
      const ny = (y - yBase) / (ry * 1.5);
      const d2 = nx * nx + ny * ny;
      if (d2 > 1) continue;
      const a = alpha * (1 - d2);
      const o = (y * L + px) * 3;
      img[o] *= 1 - a;
      img[o + 1] *= 1 - a;
      img[o + 2] *= 1 - a;
    }
  }
}

/* ================================================================== */
/* Phare                                                               */
/* ================================================================== */

/**
 * PHARE — tour cylindrique striée blanc/rouge, galerie + rambarde,
 * lanterne brillante la nuit, faisceau volumétrique bidirectionnel,
 * rocher/falaise à la base, reflet dans l'eau. Ombrage cylindrique
 * cohérent avec la direction du soleil.
 */
function dessinerPhare(
  img: Float32Array, L: number, H: number,
  px: number, pyBase: number, echelle: number,
  nuit: boolean, brume: boolean,
  dirSoleil: number, temps: number, bruit: Bruit,
  horizonLimiteY: number,
): void {
  const hPhare = H * 0.27 * echelle;
  const rTour = hPhare * 0.15;
  const ySommet = pyBase - hPhare;
  const colBlanc = srgbVersLin([236, 234, 226]);
  const colRouge = srgbVersLin([196, 62, 50]);

  // ÎLOT rocheux du phare : dôme arrondi émergeant de l'eau, face éclairée
  // côté soleil, base qui plonge légèrement sous la ligne d'horizon.
  const ampRoche = H * 0.09 * echelle;
  const largeurRoche = H * 0.13 * echelle;
  const px0r = Math.max(0, Math.floor(px - largeurRoche * 3));
  const px1r = Math.min(L - 1, Math.ceil(px + largeurRoche * 3));
  for (let x = px0r; x <= px1r; x++) {
    const d = Math.exp(-Math.pow((x - px) / largeurRoche, 2) * 1.6);
    if (d < 0.04) continue;
    const n = 0.8 + 0.3 * bruit.valeur2D(x * 0.012, 17.3);
    const sommet = pyBase - ampRoche * d * n;
    const y0 = Math.max(0, Math.floor(sommet));
    const y1 = Math.min(H - 1, Math.ceil(horizonLimiteY + ampRoche * 0.25));
    const alphaRocher = doux(0.03, 0.2, d);
    for (let y = y0; y <= y1; y++) {
      const o = (y * L + x) * 3;
      const tex = 0.6 + 0.65 * bruit.valeur2D(x * 0.05, y * 0.05);
      const lum = borne(0.42 + 0.42 * d + 0.28 * ((x - px) * dirSoleil) / largeurRoche, 0.32, 1.1) * tex;
      const rr = 0.175 * lum, gg = 0.158 * lum, bb = 0.135 * lum;
      const fondu = Math.min(1, (y - sommet) / 2.5) * alphaRocher;
      img[o] += (rr - img[o]) * fondu;
      img[o + 1] += (gg - img[o + 1]) * fondu;
      img[o + 2] += (bb - img[o + 2]) * fondu;
    }
  }

  // Corps de la tour : sections du sommet vers la base.
  const y0t = Math.max(0, Math.floor(ySommet));
  const y1t = Math.min(H - 1, Math.ceil(pyBase));
  for (let y = y0t; y <= y1t; y++) {
    const s = (y - ySommet) / hPhare; // 0 sommet → 1 base
    if (s < 0 || s > 1) continue;
    let rayon = 0;
    let rr = 0, gg = 0, bb = 0;
    let dessiner = false;
    if (s < 0.1) {
      // Dôme sommital rouge sombre.
      rayon = rTour * 0.78;
      rr = 0.09, gg = 0.028, bb = 0.026;
      dessiner = true;
    } else if (s < 0.21) {
      // Lanterne (verre lumineux).
      rayon = rTour * 0.62;
      const eclat = nuit ? 3.4 : 1.5;
      rr = 1.0 * eclat, gg = 0.9 * eclat, bb = 0.58 * eclat;
      dessiner = true;
    } else if (s < 0.25) {
      // Plancher de la galerie.
      rayon = rTour * 1.08;
      rr = 0.028, gg = 0.027, bb = 0.032;
      dessiner = true;
    } else {
      // Corps strié, évasé légèrement à la base.
      rayon = rTour * (0.72 + 0.28 * s) * (s > 0.94 ? 1.08 : 1);
      const p = hPhare * 0.13;
      const k = Math.floor((y - ySommet - 0.25 * hPhare) / p) % 2 === 0;
      const c = k ? colBlanc : colRouge;
      rr = c[0], gg = c[1], bb = c[2];
      dessiner = true;
    }
    if (!dessiner) continue;
    const px0 = Math.max(0, Math.floor(px - rayon));
    const px1 = Math.min(L - 1, Math.ceil(px + rayon));
    for (let x = px0; x <= px1; x++) {
      const nx = (x - px) / rayon;
      if (nx < -1 || nx > 1) continue;
      // Meneaux de la lanterne + rambarde de la galerie.
      if (s >= 0.1 && s < 0.21 && Math.abs(x - px) > rayon * 0.85 && (Math.abs(Math.round((x - px) / 3)) % 2 === 0)) continue;
      if (s >= 0.21 && s < 0.25 && Math.abs(nx) < 0.92) continue;
      const cyl = Math.sqrt(Math.max(0, 1 - nx * nx));
      const lum = borne(0.42 + 0.4 * cyl + 0.3 * nx * dirSoleil, 0.3, 1.1);
      const o = (y * L + x) * 3;
      img[o] += (rr * lum - img[o]) * 0.96;
      img[o + 1] += (gg * lum - img[o + 1]) * 0.96;
      img[o + 2] += (bb * lum - img[o + 2]) * 0.96;
    }
  }

  // Halo autour de la lanterne la nuit.
  if (nuit) {
    ajouterDisque(img, L, H, px, ySommet + hPhare * 0.155, hPhare * 0.1, 1.0, 0.9, 0.6, 0.7);
  }

  // Faisceau volumétrique bidirectionnel (nuit / brume).
  if (nuit || brume) {
    const lampY = ySommet + hPhare * 0.155;
    const longueur = L * 0.62;
    const force = (nuit ? 0.09 : 0.08) * (brume ? 1.3 : 1);
    const y0b = Math.max(0, Math.floor(lampY - hPhare * 0.16 - longueur * 0.06 * 2.2));
    const y1b = Math.min(H - 1, Math.ceil(lampY + hPhare * 0.16 + longueur * 0.06 * 2.2));
    for (let y = y0b; y <= y1b; y++) {
      for (let x = 0; x < L; x++) {
        const dist = Math.abs(x - px);
        if (dist > longueur || dist < 20) continue;
        const wLoc = hPhare * 0.12 + dist * 0.06;
        const dy = Math.abs(y - lampY);
        if (dy > wLoc * 2.2) continue;
        const pv = 1 - dy / (wLoc * 2.2);
        const alpha = pv * pv * pv * pv * Math.pow(1 - dist / longueur, 1.5) * force;
        if (alpha < 0.008) continue;
        const o = (y * L + x) * 3;
        img[o] += 0.95 * alpha;
        img[o + 1] += 0.9 * alpha;
        img[o + 2] += 0.72 * alpha;
      }
    }
  }

  // Reflet dans l'eau (strie chaude sous le phare).
  const y0w = Math.floor(pyBase) + 2;
  const y1w = Math.min(H - 1, Math.floor(pyBase + hPhare * 0.55));
  for (let y = y0w; y <= y1w; y++) {
    const t = (y - pyBase) / (hPhare * 0.55);
    const n = (bruit.valeur2D(3.1, y * 0.22 + temps * 2.5) - 0.5) * 12;
    const demi = rTour * (1.3 - t) ;
    const cx = px + n;
    const px0 = Math.max(0, Math.floor(cx - demi));
    const px1 = Math.min(L - 1, Math.ceil(cx + demi));
    const force = 0.3 * (1 - t) * (nuit ? 1.0 : 0.7);
    for (let x = px0; x <= px1; x++) {
      const masque = 1 - Math.abs(x - cx) / demi;
      const o = (y * L + x) * 3;
      const al = force * masque;
      img[o] += (nuit ? 0.95 : 0.55) * al;
      img[o + 1] += (nuit ? 0.85 : 0.53) * al;
      img[o + 2] += (nuit ? 0.6 : 0.5) * al;
    }
  }
}

/* ================================================================== */
/* Voilier                                                             */
/* ================================================================== */

/** VOILIER — coque effilée, mât, grand-voile voûtée, foc, reflet. */
function dessinerVoilier(
  img: Float32Array, L: number, H: number,
  px: number, py: number, longueur: number,
  dirSoleil: number, temps: number, bruit: Bruit,
): void {
  const demi = longueur / 2;
  const bord = py - longueur * 0.02; // ligne de pont
  const quille = py + longueur * 0.11; // fond de coque au centre
  const hautMat = bord - longueur * 0.78;

  // Coque : silhouette en lentille (pont légèrement cambré, fond parabolique).
  for (let y = Math.max(0, Math.floor(bord)); y <= Math.min(H - 1, Math.ceil(quille)); y++) {
    for (let x = Math.max(0, Math.floor(px - demi)); x <= Math.min(L - 1, Math.ceil(px + demi)); x++) {
      const u = (x - px) / demi;
      if (u < -1 || u > 1) continue;
      const bas = py + longueur * 0.11 * (1 - u * u);
      if (y > bas || y < bord) continue;
      const lum = borne(0.7 + 0.35 * u * dirSoleil + 0.1 * (1 - (y - bord) / longueur), 0.35, 1.05);
      const o = (y * L + x) * 3;
      let rr = 0.07 * lum, gg = 0.048 * lum, bb = 0.038 * lum;
      if (y < bord + longueur * 0.024) {
        // Liston blanc.
        rr = 0.82 * lum, gg = 0.8 * lum, bb = 0.76 * lum;
      }
      img[o] += (rr - img[o]) * 0.95;
      img[o + 1] += (gg - img[o + 1]) * 0.95;
      img[o + 2] += (bb - img[o + 2]) * 0.95;
    }
  }

  // Grand-voile : triangle voûté derrière le mât.
  const coteGauche = dirSoleil > 0; // la voile gonfle côté opposé au soleil
  const sens = coteGauche ? -1 : 1;
  for (let y = Math.max(0, Math.floor(hautMat)); y <= Math.min(H - 1, Math.ceil(bord - 1)); y++) {
    const u = (bord - y) / (bord - hautMat); // 0 bas → 1 haut
    const largeur = demi * 1.0 * Math.pow(1 - u, 0.85) * (1 + 0.14 * Math.sin(u * 3.14));
    const x0 = px + sens * 1.5;
    const x1 = px + sens * (1.5 + largeur);
    const xa = Math.min(x0, x1), xb = Math.max(x0, x1);
    for (let x = Math.max(0, Math.floor(xa)); x <= Math.min(L - 1, Math.ceil(xb)); x++) {
      const v = Math.abs(x - x0) / Math.max(1, largeur); // 0 au guindant → 1 à la chute
      const gonfle = 1 + 0.22 * Math.sin(v * 3.14) * (1 - u * 0.4);
      const lum = borne(0.55 + 0.45 * gonfle - 0.3 * u + 0.18 * v * -sens * dirSoleil, 0.45, 1.2);
      const o = (y * L + x) * 3;
      const rr = 0.86 * lum, gg = 0.845 * lum, bb = 0.8 * lum;
      const al = 0.96;
      img[o] += (rr - img[o]) * al;
      img[o + 1] += (gg - img[o + 1]) * al;
      img[o + 2] += (bb - img[o + 2]) * al;
    }
  }

  // Foc : triangle avant (entre mât et proue).
  const p0x = px, p0y = hautMat + longueur * 0.04;
  const p1x = px + demi * 0.92, p1y = bord - 2;
  const p2x = px + sens * 1, p2y = bord - longueur * 0.1;
  const minY = Math.floor(Math.min(p0y, p1y, p2y));
  const maxY = Math.ceil(Math.max(p0y, p1y, p2y));
  for (let y = Math.max(0, minY); y <= Math.min(H - 1, maxY); y++) {
    for (let x = Math.max(0, Math.floor(Math.min(p0x, p1x, p2x))); x <= Math.min(L - 1, Math.ceil(Math.max(p0x, p1x, p2x))); x++) {
      // Coordonnées barycentriques du triangle (p0, p1, p2).
      const denom = (p1y - p2y) * (p0x - p2x) + (p2x - p1x) * (p0y - p2y);
      if (Math.abs(denom) < 1e-6) continue;
      const a = ((p1y - p2y) * (x - p2x) + (p2x - p1x) * (y - p2y)) / denom;
      const b = ((p2y - p0y) * (x - p2x) + (p0x - p2x) * (y - p2y)) / denom;
      const c = 1 - a - b;
      if (a < 0 || b < 0 || c < 0) continue;
      const lum = borne(0.66 + 0.28 * b + 0.1 * dirSoleil * (x - px) / demi, 0.45, 1.1);
      const o = (y * L + x) * 3;
      const rr = 0.88 * lum, gg = 0.855 * lum, bb = 0.81 * lum;
      img[o] += (rr - img[o]) * 0.95;
      img[o + 1] += (gg - img[o + 1]) * 0.95;
      img[o + 2] += (bb - img[o + 2]) * 0.95;
    }
  }

  // Mât + vrille.
  tracerSegment(img, L, H, px, bord, px, hautMat, 2.4, 0.16, 0.14, 0.12, 1);

  // Reflet : coque sombre déformée + strie claire des voiles.
  const y0r = Math.min(H - 1, Math.floor(py + 2));
  const y1r = Math.min(H - 1, Math.floor(py + longueur * 0.22));
  for (let y = y0r; y <= y1r; y++) {
    const t = (y - py) / (longueur * 0.22);
    const n = (bruit.valeur2D(11.7, y * 0.3 + temps * 2.2) - 0.5) * 10;
    const cx = px + n;
    const demiR = demi * (1 - t * 0.45);
    for (let x = Math.max(0, Math.floor(cx - demiR)); x <= Math.min(L - 1, Math.ceil(cx + demiR)); x++) {
      const masque = 1 - Math.abs(x - cx) / demiR;
      const o = (y * L + x) * 3;
      const al = 0.3 * masque * (1 - t);
      img[o] *= 1 - al * 0.7; // coque sombre réfléchie
      img[o + 1] *= 1 - al * 0.7;
      img[o + 2] *= 1 - al * 0.7;
    }
  }
}

/* ================================================================== */
/* Ours analytique (it.153b — sujet animal rendu)                      */
/* ================================================================== */

/**
 * Dessine un OURS vu de profil (croupe, torse, bossage d'épaule, tête,
 * museau, oreilles, 4 pattes), fourrure par traits aléatoires
 * déterministes, lumière de contour côté soleil et ombre de contact sur
 * la neige. Aucune primitive externe : disques + segments du moteur.
 */
function dessinerOurs(
  img: Float32Array, L: number, H: number,
  px: number, yBase: number, taille: number,
  dirSoleil: number, nuit: boolean, lumiere: number,
  bruit: Bruit, rng: () => number,
): void {
  const s = Math.max(24, taille);
  const lum = borne(0.42 + 0.58 * lumiere, 0.3, 1.08);
  // MÉMOIRE VISUELLE (it.154) : la fourrure est échantillonnée dans les
  // couleurs dominantes de PHOTOS RÉELLES d'ours (palettes k-means issues
  // d'animals10 — data/memoire-visuelle/). Les tons intermédiaires (ni
  // neige blanche, ni noir pur) sont les vrais tons de fourrure ; la
  // graine choisit parmi eux → chaque ours rendu varie comme dans la
  // nature, mais reste dans les couleurs réellement observées.
  let baseCorps: [number, number, number] = [122, 84, 50];
  let baseFonce: [number, number, number] = [82, 54, 30];
  let baseClair: [number, number, number] = [150, 108, 66];
  const paletteOurs = PALETTES_VISUELLES_IT154.ours;
  if (paletteOurs) {
    const tons = paletteOurs.couleurs
      .filter((c) => {
        const l = (c.rgb[0] + c.rgb[1] + c.rgb[2]) / 765;
        // ni neige/ciel (trop clair) ni noir ; et FAMILLE BRUNE uniquement
        // (R ≥ G ≥ B) — les photos contiennent beaucoup de fond vert de
        // forêt, qui n'est pas de la fourrure (it.154b).
        return l > 0.08 && l < 0.72 && c.poids >= 0.05
          && c.rgb[0] >= c.rgb[1] && c.rgb[1] >= c.rgb[2] - 10;
      })
      .slice(0, 4);
    if (tons.length >= 2) {
      const i0 = Math.floor(rng() * tons.length);
      const i1 = (i0 + 1 + Math.floor(rng() * (tons.length - 1))) % tons.length;
      baseCorps = tons[i0].rgb;
      baseFonce = tons[i1].rgb.map((c) => Math.round(c * 0.72)) as [number, number, number];
      baseClair = tons[i0].rgb.map((c) => Math.min(255, Math.round(c * 1.22))) as [number, number, number];
    }
  }
  const colCorps = srgbVersLin(baseCorps).map((c) => c * lum) as RGB;
  const colFonce = srgbVersLin(baseFonce).map((c) => c * lum) as RGB;
  const colClair = srgbVersLin(baseClair).map((c) => c * lum) as RGB;
  const colMuseau = srgbVersLin(baseClair).map((c) => c * 1.08) as RGB;
  const colNoir = srgbVersLin([28, 20, 16]);
  const colOmbreNeige = srgbVersLin([142, 158, 182]);

  // Ombre de contact : nappe écrasée sous l'animal (la neige la teinte en bleu).
  tracerDisque(img, L, H, px - 0.02 * s, yBase + 0.005 * s, 0.52 * s,
    colOmbreNeige[0], colOmbreNeige[1], colOmbreNeige[2], 0.34);
  tracerDisque(img, L, H, px + 0.05 * s, yBase + 0.005 * s, 0.36 * s,
    colOmbreNeige[0], colOmbreNeige[1], colOmbreNeige[2], 0.3);

  // SILHOUETTE PAR COLONNES (it.153b v3) : les disques à fondu doux
  // produisaient une masse translucide ; un remplissage par colonne avec
  // profil paramétrique (dos, bossage, cou, tête, museau) donne un bord
  // net et une anatomie lisible — même technique que le phare.
  const xGauche = px - 0.56 * s;
  const largeur = 1.2 * s;
  const PROFIL_HAUT: ReadonlyArray<readonly [number, number]> = [
    [0.0, 0.3], [0.1, 0.44], [0.3, 0.48], [0.5, 0.51],
    [0.62, 0.57], [0.72, 0.54], [0.8, 0.58], [0.9, 0.54], [1.0, 0.44],
  ];
  const PROFIL_BAS: ReadonlyArray<readonly [number, number]> = [
    [0.0, 0.14], [0.15, 0.07], [0.55, 0.06], [0.75, 0.1], [0.88, 0.2], [1.0, 0.3],
  ];
  const profil = (
    points: ReadonlyArray<readonly [number, number]>,
    t: number,
  ): number => {
    if (t <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      if (t <= points[i][0]) {
        const [t0, v0] = points[i - 1];
        const [t1, v1] = points[i];
        const u = (t - t0) / (t1 - t0);
        return v0 + (v1 - v0) * u * u * (3 - 2 * u);
      }
    }
    return points[points.length - 1][1];
  };

  const x0c = Math.max(0, Math.floor(xGauche));
  const x1c = Math.min(L - 1, Math.ceil(xGauche + largeur));
  for (let x = x0c; x <= x1c; x++) {
    const t = (x - xGauche) / largeur;
    const haut = yBase - profil(PROFIL_HAUT, t) * s;
    const bas = yBase - profil(PROFIL_BAS, t) * s;
    const yy0 = Math.max(0, Math.ceil(haut));
    const yy1 = Math.min(H - 1, Math.floor(bas));
    for (let y = yy0; y <= yy1; y++) {
      const profondeur = (y - haut) / Math.max(1, bas - haut); // 0 dos → 1 ventre
      const fourrure = 0.8 + 0.4 * bruit.valeur2D(x * 0.35, y * 0.35);
      const lisere = profondeur < 0.1 ? 1.22 : 1; // lumière de contour sur le dos
      const lumCol = borne(
        (0.62 + 0.55 * (1 - profondeur)) * fourrure * lisere * (0.72 + 0.38 * lumiere),
        0.25,
        1.18,
      );
      const o = (y * L + x) * 3;
      img[o] += (borne(colCorps[0] * lumCol, 0, 1) - img[o]) * 0.9;
      img[o + 1] += (borne(colCorps[1] * lumCol, 0, 1) - img[o + 1]) * 0.9;
      img[o + 2] += (borne(colCorps[2] * lumCol, 0, 1) - img[o + 2]) * 0.9;
    }
  }

  // Oreilles + œil + truffe par-dessus la silhouette (le museau est dans
  // le profil : extrémité effilée vers t = 1).
  tracerDisque(img, L, H, px + 0.4 * s, yBase - 0.64 * s, 0.05 * s,
    colFonce[0], colFonce[1], colFonce[2], 1);
  tracerDisque(img, L, H, px + 0.48 * s, yBase - 0.63 * s, 0.05 * s,
    colFonce[0], colFonce[1], colFonce[2], 1);
  tracerDisque(img, L, H, px + 0.53 * s, yBase - 0.5 * s, 0.017 * s,
    colNoir[0], colNoir[1], colNoir[2], 1);
  tracerDisque(img, L, H, px + 0.62 * s, yBase - 0.44 * s, 0.024 * s,
    colNoir[0], colNoir[1], colNoir[2], 1);

  // Pattes courtes et trapues : colonnes verticales fuselées (cuisse
  // large → pied étroit), peintes PAR-DESSUS le corps, ancrées sous le
  // ventre — l'ancien tracerSegment s'élargissait vers le pied (poire).
  const pattesX: ReadonlyArray<readonly [number, number]> = [
    [px - 0.42 * s, px - 0.28 * s],
    [px - 0.22 * s, px - 0.11 * s],
    [px + 0.06 * s, px + 0.17 * s],
    [px + 0.24 * s, px + 0.36 * s],
  ];
  // Neige soufflée DERRIÈRE les pattes (déborde plus large que le pied).
  const colNeige = srgbVersLin([236, 241, 249]);
  for (const [xa, xb] of pattesX) {
    const eclat = 0.4 + 0.25 * bruit.valeur2D(xa * 0.1, yBase * 0.1);
    tracerDisque(img, L, H, xa - 0.03 * s, yBase + 0.01 * s, 0.04 * s,
      colNeige[0], colNeige[1], colNeige[2], eclat);
    tracerDisque(img, L, H, xb + 0.03 * s, yBase + 0.01 * s, 0.04 * s,
      colNeige[0], colNeige[1], colNeige[2], eclat);
  }
  for (const [xa, xb] of pattesX) {
    const p0 = Math.max(0, Math.floor(xa));
    const p1 = Math.min(L - 1, Math.ceil(xb));
    const yHaut = Math.max(0, Math.floor(yBase - 0.22 * s));
    const yBas = Math.min(H - 1, Math.floor(yBase));
    const xc = (xa + xb) / 2;
    const demi = (xb - xa) / 2;
    for (let y = yHaut; y <= yBas; y++) {
      const v = (y - yHaut) / Math.max(1, yBas - yHaut); // 0 cuisse → 1 pied
      // Rétrécissement continu vers le pied + pied arrondi (2 dernières
      // rangées resserrées) — supprime l'effet « planches ».
      const retrec = 1 - 0.42 * v - (v > 0.88 ? 0.35 * (v - 0.88) / 0.12 : 0);
      const demiLigne = Math.max(0.8, demi * retrec);
      const xaL = Math.max(0, Math.floor(xc - demiLigne));
      const xbL = Math.min(L - 1, Math.ceil(xc + demiLigne));
      const lumP = borne(
        (0.78 + 0.42 * bruit.valeur2D(xc * 0.3, y * 0.3))
          * (0.6 + 0.32 * lumiere) * (v > 0.9 ? 0.8 : 1),
        0.2,
        1.05,
      );
      for (let x = xaL; x <= xbL; x++) {
        const o = (y * L + x) * 3;
        img[o] += (borne(colFonce[0] * lumP, 0, 1) - img[o]) * 0.92;
        img[o + 1] += (borne(colFonce[1] * lumP, 0, 1) - img[o + 1]) * 0.92;
        img[o + 2] += (borne(colFonce[2] * lumP, 0, 1) - img[o + 2]) * 0.92;
      }
    }
  }

  // Fourrure : quelques traits sur le dos pour la texture (le grain fin
  // est porté par le bruit par colonne ci-dessus).
  const nbTraits = 70;
  for (let i = 0; i < nbTraits; i++) {
    const cx = px + (rng() - 0.62) * 0.95 * s;
    const cy = yBase - (0.14 + rng() * 0.34) * s;
    const dx = (rng() - 0.5) * 0.09 * s;
    const dy = (rng() - 0.5) * 0.05 * s;
    const c = rng() < 0.4 ? colClair : colFonce;
    tracerSegment(img, L, H, cx, cy, cx + dx, cy + dy, 1.2,
      c[0], c[1], c[2], 0.14);
  }
}

/* ================================================================== */
/* Fleurs au premier plan                                              */
/* ================================================================== */

/** Bouquet de fleurs analytiques (tiges + pétales) en bas du cadre. */
function dessinerFleurs(
  img: Float32Array, L: number, H: number,
  graine: number, rng: () => number, bruit: Bruit,
): void {
  const PALETTE_FLEURS: ReadonlyArray<RGB> = [
    srgbVersLin([232, 96, 120]), srgbVersLin([244, 200, 92]),
    srgbVersLin([238, 238, 230]), srgbVersLin([168, 110, 200]),
    srgbVersLin([240, 140, 70]),
  ];
  const nb = 5 + Math.floor(rng() * 4);
  const cote = rng() < 0.5 ? 0.18 : 0.78; // coin du cadre
  for (let i = 0; i < nb; i++) {
    const fx = (cote + (rng() - 0.5) * 0.3) * L + (rng() - 0.5) * L * 0.16;
    const hauteurFleur = H * (0.16 + rng() * 0.1);
    const teteY = H - hauteurFleur;
    const sway = (bruit.valeur2D(i * 5.3, graine * 0.01) - 0.5) * L * 0.02;
    const colTige = [0.07, 0.16, 0.04] as RGB;
    tracerSegment(img, L, H, fx, H - 2, fx + sway, teteY, 3.2, colTige[0], colTige[1], colTige[2], 1);
    // Feuille sur la tige.
    tracerDisque(img, L, H, fx + sway * 0.5 + 5, H - hauteurFleur * 0.45, 5.5, colTige[0], colTige[1], colTige[2], 0.9);
    const colFleur = PALETTE_FLEURS[Math.floor(rng() * PALETTE_FLEURS.length)];
    const rp = Math.max(2.6, H * 0.014 + rng() * H * 0.01);
    const nbPetales = 5 + Math.floor(rng() * 2);
    for (let k = 0; k < nbPetales; k++) {
      const ang = (k / nbPetales) * Math.PI * 2 + rng() * 0.4;
      const petX = fx + sway + Math.cos(ang) * rp * 0.85;
      const petY = teteY + Math.sin(ang) * rp * 0.85;
      tracerDisque(img, L, H, petX, petY, rp * 0.72, colFleur[0] * 1.05, colFleur[1] * 1.05, colFleur[2] * 1.05, 0.95);
    }
    tracerDisque(img, L, H, fx + sway, teteY, rp * 0.5, 0.42, 0.3, 0.06, 1);
  }
}

/* ================================================================== */
/* MOTEUR PRINCIPAL                                                    */
/* ================================================================== */

/** Couche de relief (parallaxe) : ligne de crête précalculée par colonne. */
interface CoucheRelief {
  h: Float32Array; // y de la crête pour chaque colonne (screen coords)
  pente: Float32Array; // h[x+1] - h[x-1]
  colHaut: RGB; // couleur à la crête (déjà fondue dans la brume)
  colBas: RGB; // couleur à la base (déjà fondue dans la brume)
  amp: number;
  neige: number; // 0..1 quantité de neige au sommet
  texture: number; // 0 = lisse (loin), 1 = roche (proche)
  lumPente: number; // force de l'ombrage par pente
}

/** Bâtiment du skyline (cadre ville). */
interface Batiment {
  x0: number;
  x1: number;
  topY: number;
  id: number;
}

export function rendrePhotoreal(
  scene: ScenePhotoreal,
  options: OptionsPhotoreal = {},
): ResultatPhotoreal {
  const debut = performance.now();
  const L = Math.max(16, Math.floor(scene.largeur));
  const H = Math.max(16, Math.floor(scene.hauteur));
  const graine = Math.floor(scene.graine) | 0;
  const temps = options.temps ?? 0.35;
  const grainInt = options.intensiteGrain ?? 1;
  const avecAberration = options.aberrationChromatique !== false;
  const scn = normaliserScene(scene);
  const calques: string[] = [];
  const rng = mulberry32(creerGraine(graine, 0x53ce4e));
  const bruit = new Bruit(graine);

  /* ---------------- météo ---------------- */
  let couverture = 0.16;
  let pluie = 0;
  let brouillard = 0;
  let neige = 0;
  let orage = false;
  let vent = 0.4;
  for (const m of scn.meteos) {
    if (m === "nuages") { couverture = Math.max(couverture, 0.62); vent = Math.max(vent, 0.6); }
    else if (m === "pluie") { couverture = Math.max(couverture, 0.85); pluie = 1; vent = Math.max(vent, 0.8); }
    else if (m === "orage") { couverture = Math.max(couverture, 0.95); orage = true; pluie = 1; vent = 1; }
    else if (m === "neige") { couverture = Math.max(couverture, 0.7); neige = 1; vent = Math.max(vent, 0.5); }
    else if (m === "brouillard") { brouillard = 1; couverture = Math.max(couverture, 0.45); }
  }
  if (scn.cadre === "desert") { brouillard = Math.min(brouillard, 0.15); neige = 0; }
  const assombrissement = orage ? 0.34 : pluie > 0 ? 0.55 : neige > 0 ? 0.8 : 1;

  /* ---------------- palette du moment ---------------- */
  const base = PALETTES[scn.moment] ?? PALETTES.midi;
  const zenit: RGB = [base.zenit[0] * assombrissement, base.zenit[1] * assombrissement, base.zenit[2] * assombrissement];
  const horizonC: RGB = [base.horizon[0] * assombrissement, base.horizon[1] * assombrissement, base.horizon[2] * assombrissement];
  const soleilC: RGB = [base.soleil[0] * assombrissement, base.soleil[1] * assombrissement, base.soleil[2] * assombrissement];
  const lueurC: RGB = [base.lueur[0] * assombrissement, base.lueur[1] * assombrissement, base.lueur[2] * assombrissement];
  const bandeC: RGB = [base.bande[0] * assombrissement, base.bande[1] * assombrissement, base.bande[2] * assombrissement];
  let nuageClairC: RGB = [base.nuageClair[0] * assombrissement, base.nuageClair[1] * assombrissement, base.nuageClair[2] * assombrissement];
  let nuageOmbreC: RGB = [base.nuageOmbre[0] * assombrissement, base.nuageOmbre[1] * assombrissement, base.nuageOmbre[2] * assombrissement];
  if (orage) {
    nuageClairC = [0.11, 0.115, 0.13];
    nuageOmbreC = [0.045, 0.048, 0.06];
    // Ciel d'orage : soleil masqué, horizon et zénith tirent vers le gris
    // sombre (fini le dégradé coucher de soleil sous la pluie).
    zenit[0] += (0.06 - zenit[0]) * 0.5;
    zenit[1] += (0.065 - zenit[1]) * 0.5;
    zenit[2] += (0.085 - zenit[2]) * 0.5;
    horizonC[0] += (0.16 - horizonC[0]) * 0.6;
    horizonC[1] += (0.15 - horizonC[1]) * 0.6;
    horizonC[2] += (0.17 - horizonC[2]) * 0.6;
    bandeC[0] *= 0.3; bandeC[1] *= 0.3; bandeC[2] *= 0.3;
  }
  if (neige > 0) {
    // Ciel laiteux, nuages clairs désaturés.
    nuageClairC = [0.62, 0.64, 0.68];
    nuageOmbreC = [0.38, 0.4, 0.45];
  }
  const iLueur = base.iLueur * (orage ? 0.4 : 1);
  const nuit = scn.moment === "nuit";
  const ambient = base.ambient * (orage ? 0.45 : 1);

  /* ---------------- géométrie ---------------- */
  let fracHorizon = 0.58;
  switch (scn.cadre) {
    case "ocean": fracHorizon = 0.575; break;
    case "plage": fracHorizon = 0.52; break;
    case "montagne": fracHorizon = 0.6; break;
    case "foret": fracHorizon = 0.585; break;
    case "campagne": fracHorizon = 0.6; break;
    case "desert": fracHorizon = 0.585; break;
    case "lac": fracHorizon = 0.55; break;
    case "ville": fracHorizon = 0.62; break;
    case "ciel": fracHorizon = 1.0; break;
    case "espace": fracHorizon = 1.0; break;
    default: fracHorizon = 0.58; break;
  }
  const horizonY = Math.round(H * fracHorizon);
  const cielExiste = scn.cadre !== "espace";
  const terrain = scn.cadre !== "ciel" && scn.cadre !== "espace";

  const soleilX = (0.2 + 0.6 * rng()) * L;
  const elev = base.elevationSoleil + (rng() - 0.5) * 0.03;
  const soleilY = horizonY - elev * horizonY * 0.85;
  const soleilVisible = !nuit && !orage && elev > 0;
  const rayonSoleil = H * 0.017;
  const luneX = (0.15 + 0.7 * rng()) * L;
  const luneY = (0.08 + 0.22 * rng()) * H;
  const dirSign = soleilX >= L * 0.5 ? 1 : -1; // +1 : soleil à droite
  const ventPx = (30 + 130 * vent) * temps * (0.8 + rng() * 0.4);

  // Voie lactée : axe aléatoire traversant le haut du ciel.
  const mwAng = 0.3 + rng() * 0.9;
  const mwCx = L * 0.5;
  const mwCy = H * 0.3;
  const mwCos = Math.cos(mwAng);
  const mwSin = Math.sin(mwAng);
  const mwSigma = H * 0.17;

  const grEtoiles = creerGraine(graine, 0xe701a5);
  const grFenetres = creerGraine(graine, 0x9e7e55);
  const grGrain = creerGraine(graine, 0x67a117);
  void grFenetres;

  /* ---------------- précalcul du ciel par ligne ---------------- */
  const cielR = new Float32Array(H);
  const cielG = new Float32Array(H);
  const cielB = new Float32Array(H);
  const kGrad = base.kGradient;
  const sigmaBande = Math.max(8, horizonY * 0.14);
  for (let y = 0; y < Math.min(horizonY + 1, H); y++) {
    const t = horizonY > 0 ? y / horizonY : 1;
    const pGrad = Math.pow(t, kGrad);
    let r = zenit[0] + (horizonC[0] - zenit[0]) * pGrad;
    let g = zenit[1] + (horizonC[1] - zenit[1]) * pGrad;
    let b = zenit[2] + (horizonC[2] - zenit[2]) * pGrad;
    const dB = horizonY - y;
    const forceB = base.forceBande * Math.exp(-(dB * dB) / (2 * sigmaBande * sigmaBande));
    r += bandeC[0] * forceB;
    g += bandeC[1] * forceB;
    b += bandeC[2] * forceB;
    cielR[y] = r;
    cielG[y] = g;
    cielB[y] = b;
  }

  /* ---------------- réflexion de l'eau (miroir compressé par ligne) --- */
  const refletR = new Float32Array(H);
  const refletG = new Float32Array(H);
  const refletB = new Float32Array(H);
  for (let y = horizonY + 1; y < H; y++) {
    const sy = horizonY - (y - horizonY) * 0.42;
    const idx = borne(Math.round(sy), 0, horizonY);
    refletR[y] = cielR[idx];
    refletG[y] = cielG[idx];
    refletB[y] = cielB[idx];
  }

  /* ---------------- couches de relief (parallaxe) ---------------- */
  const couches: CoucheRelief[] = [];
  const colBrume: RGB = [
    borne01(horizonC[0] * 1.05 + 0.02),
    borne01(horizonC[1] * 1.05 + 0.02),
    borne01(horizonC[2] * 1.05 + 0.03),
  ];
  {
    const cadre = scn.cadre;
    const oceanSansSujet = cadre === "ocean" || cadre === "plage";
    const nCouches =
      cadre === "montagne" ? 4
      : cadre === "lac" ? 3
      : cadre === "desert" ? 3
      : cadre === "foret" || cadre === "campagne" ? 2
      : 1;
    const ilePresente = oceanSansSujet && scn.sujet?.type !== "phare" && rng() < 0.45;
    for (let i = 0; i < nCouches; i++) {
      const profF = nCouches === 1 ? 0.6 : i / (nCouches - 1); // 0 = loin
      // Fréquences basses : grands massifs, pas de créneaux colonne par colonne.
      // Pour l'océan (couche unique) : crêtes basses, à peine émergées.
      const amp = oceanSansSujet && nCouches === 1
        ? H * 0.075
        : H * (0.06 + 0.3 * Math.pow(profF, 1.25));
      const off = 7.3 + i * 13.7;
      const lisse = cadre === "desert" || cadre === "foret" || cadre === "campagne";
      const h = new Float32Array(L);
      // Fréquence des crêtes : plus haute pour les plans proches (pics),
      // basse pour les massifs lointains. L'enveloppe de MASSIFS est exprimée
      // en cycles par largeur (~3 massifs par scène) — sinon le skyline
      // devient un peigne régulier.
      const freqCrete = 0.0038 + 0.0018 * profF;
      const freqEnv = 3.2 / L;
      for (let x = 0; x < L; x++) {
        const env = bruit.fbm2D(x * freqEnv + off, 4.7, 3);
        const detail = lisse
          ? bruit.fbm2D(x * freqCrete + off, 1.7 + i * 2.3, 3)
          : bruit.ridgedUniforme2D(x * freqCrete + off, 0.9 + i * 3.1, 5);
        let val: number;
        if (oceanSansSujet && nCouches === 1) {
          // Océan : houle à peine émergée — la plupart des colonnes restent
          // sous la ligne d'horizon (pas de bande continue de « rocher »).
          val = Math.max(0, detail * (0.5 + 0.5 * env) - 0.52) * 2.4;
        } else if (lisse) {
          val = Math.pow(Math.max(0, detail * (0.5 + 0.5 * env) - 0.18), 1.4);
        } else {
          // Sans cap : val peut dépasser 1 (pics hauts) — un cap créerait
          // des mesas à sommet plat.
          val = Math.pow(0.6 * env + 0.4 * detail, 1.2);
        }
        h[x] = horizonY - amp * val;
      }
        // Île lointaine pour l'océan sans phare : crête locale autour d'un cap,
        // fondue en douceur (un couperet dur découpait un rectangle dans la
        // silhouette des montagnes).
        if (ilePresente && i === 0) {
          const ileX = (rng() < 0.5 ? 0.16 : 0.84) * L;
          const ampIle = H * (0.05 + rng() * 0.06);
          const larIle = L * (0.1 + rng() * 0.12);
          for (let x = 0; x < L; x++) {
            const d = Math.exp(-Math.pow((x - ileX) / larIle, 2) * 2.2);
            const n = 0.7 + 0.6 * bruit.ridgedUniforme2D(x * 0.006 + 3.3, 5.5, 3);
            const crete = horizonY - ampIle * d * n;
            const mel = doux(0.02, 0.3, d);
            const cible = Math.min(h[x], crete);
            h[x] = h[x] + (cible - h[x]) * mel;
          }
        }
      // Lissage léger de la crête (moyenne glissante courte) : supprime le
      // scintillement colonne par colonne sans aplatir les sommets.
      const hLisse = new Float32Array(L);
      for (let x = 0; x < L; x++) {
        let s = 0;
        let c = 0;
        for (let k = -3; k <= 3; k++) {
          const xx = borne(x + k, 0, L - 1);
          s += h[xx];
          c++;
        }
        hLisse[x] = s / c;
      }
      // Pente sur la version lissée, échantillonnée large (±6 px).
      const pente = new Float32Array(L);
      for (let x = 0; x < L; x++) {
        const xa = borne(x - 30, 0, L - 1);
        const xb = borne(x + 30, 0, L - 1);
        pente[x] = (hLisse[xb] - hLisse[xa]) / 60;
      }
      // Couleurs par profondeur + fog de distance.
      let haut: RGB, bas: RGB;
      if (cadre === "desert") {
        haut = srgbVersLin([222 - profF * 20, 176 - profF * 16, 118 - profF * 12]);
        bas = srgbVersLin([196 - profF * 20, 148 - profF * 16, 96 - profF * 12]);
      } else if (cadre === "campagne") {
        haut = srgbVersLin([140 - profF * 40, 150 - profF * 32, 104 - profF * 30]);
        bas = srgbVersLin([80 - profF * 20, 100 - profF * 26, 52 - profF * 16]);
      } else if (oceanSansSujet) {
        haut = srgbVersLin([96 - profF * 20, 106 - profF * 22, 100 - profF * 20]);
        bas = srgbVersLin([70 - profF * 16, 82 - profF * 18, 76 - profF * 16]);
      } else {
        const ro = 150 - profF * 55, ve = 160 - profF * 62, bl = 176 - profF * 72;
        haut = srgbVersLin([ro, ve, bl]);
        bas = srgbVersLin([ro - 42, ve - 52, bl - 60]);
      }
      const fog = borne01((0.52 - 0.34 * profF + brouillard * 0.38) * (nuit ? 0.5 : 1));
      // Le relief suit aussi la lumière ambiante (nuit sombre, jour clair).
      const lumRelief = 0.3 + ambient * 0.7;
      const neigeCouche = neige > 0 ? 0.62 + 0.33 * (1 - profF) : cadre === "montagne" ? 0.62 * (1 - profF) + 0.25 : 0;
      const melange = (c: RGB): RGB => [
        borne01((c[0] * lumRelief) + (colBrume[0] - c[0] * lumRelief) * fog),
        borne01((c[1] * lumRelief) + (colBrume[1] - c[1] * lumRelief) * fog),
        borne01((c[2] * lumRelief) + (colBrume[2] - c[2] * lumRelief) * fog),
      ];
      couches.push({
        h: hLisse,
        pente,
        colHaut: melange(haut),
        colBas: melange(bas),
        amp,
        neige: neigeCouche,
        texture: profF > 0.5 ? 0.8 : profF > 0.25 ? 0.4 : 0.15,
        lumPente: 0.4 + 0.5 * profF,
      });
    }
    // Ordre de parcours : du PLUS PROCHE au PLUS LOIN (premier succès gagne).
    couches.reverse();
  }

  /* ---------------- rivage (plage) ---------------- */
  const shoreY = new Float32Array(L);
  const estPlage = scn.cadre === "plage";
  if (estPlage) {
    const baseRivage = horizonY + (H - horizonY) * 0.46;
    for (let x = 0; x < L; x++) {
      shoreY[x] = baseRivage + (bruit.fbm2D(x * 0.006, 3.3, 3) - 0.5) * H * 0.07;
    }
  }

  /* ---------------- hauteur du reflet du relief (lac calme) ------------- */
  const refletReliefHauteur = new Float32Array(L);
  if (scn.cadre === "lac" && couches.length > 0) {
    for (let x = 0; x < L; x++) {
      let haut = horizonY;
      for (const c of couches) {
        if (c.h[x] < haut) haut = c.h[x];
      }
      refletReliefHauteur[x] = (horizonY - haut) * 0.5;
    }
  }

  /* ---------------- eau : couleurs propres ---------------- */
  const facteurNuitEau = nuit ? 0.16 : 1;
  const eauProfonde: RGB =
    orage ? [0.006, 0.022, 0.032]
    : scn.cadre === "lac" ? [0.008, 0.035, 0.04]
    : estPlage ? [0.008, 0.07, 0.1]
    : [0.006, 0.03, 0.045];
  const eauClaire: RGB =
    orage ? [0.012, 0.05, 0.07]
    : scn.cadre === "lac" ? [0.02, 0.075, 0.07]
    : estPlage ? [0.03, 0.2, 0.24]
    : [0.015, 0.1, 0.12];
  eauProfonde[0] *= facteurNuitEau; eauProfonde[1] *= facteurNuitEau; eauProfonde[2] *= facteurNuitEau;
  eauClaire[0] *= facteurNuitEau; eauClaire[1] *= facteurNuitEau; eauClaire[2] *= facteurNuitEau;

  /* ---------------- skyline (ville) ---------------- */
  const batiments: Batiment[] = [];
  const batimentAt = new Int16Array(L).fill(-1);
  if (scn.cadre === "ville") {
    const nbBat = 13 + Math.floor(rng() * 8);
    let x = -10;
    for (let i = 0; i < nbBat && x < L; i++) {
      const w = L * (0.04 + rng() * 0.08);
      const topY = horizonY - H * (0.1 + rng() * rng() * 0.36);
      batiments.push({ x0: x, x1: x + w, topY, id: i });
      for (let bx = Math.max(0, Math.floor(x)); bx < Math.min(L, Math.ceil(x + w)); bx++) {
        batimentAt[bx] = i;
      }
      x += w + L * (0.004 + rng() * 0.02);
    }
  }

  /* ---------------- tampon image (linéaire HDR) ---------------- */
  const img = new Float32Array(L * H * 3);
  const seuilNuage2 = (0.6 - 0.3 * couverture) + (nuit ? 0.05 : 0);
  const seuilNuage1 = 0.58 - 0.2 * couverture;
  const nuageAlpha = nuit ? 0.7 : 0.96;
  const dirNuageX = dirSign * 26;
  const dirNuageY = 8;

  calques.push("ciel-rayleigh");
  if (soleilVisible) calques.push("soleil-halo");
  if (nuit) calques.push("etoiles-voie-lactee-lune");
  if (couverture > 0.2) calques.push("nuages-fbm-warpe");
  if (couches.length > 0) calques.push("relief-parallaxe");
  if (scn.cadre === "ocean" || scn.cadre === "plage" || scn.cadre === "lac") calques.push("eau-fresnel-glitter");
  if (scn.cadre === "ville") calques.push("skyline-fenetres");

  /* =================== BOUCLE PRINCIPALE =================== */
  for (let y = 0; y < H; y++) {
    const dansCiel = y <= horizonY || !terrain;
    if (dansCiel) {
      const cR = cielR[Math.min(y, horizonY)];
      const cG = cielG[Math.min(y, horizonY)];
      const cB = cielB[Math.min(y, horizonY)];
      for (let x = 0; x < L; x++) {
        const o = (y * L + x) * 3;
        /* --- couche de relief la plus proche couvrant ce pixel ? --- */
        let couche = -1;
        if (terrain && y <= horizonY) {
          for (let i = 0; i < couches.length; i++) {
            if (y >= couches[i].h[x]) { couche = i; break; }
          }
        }
        if (couche >= 0) {
          const c = couches[couche];
          const t = borne01((y - c.h[x]) / Math.max(1, horizonY - c.h[x]));
          let r = c.colHaut[0] + (c.colBas[0] - c.colHaut[0]) * t;
          let g = c.colHaut[1] + (c.colBas[1] - c.colHaut[1]) * t;
          let b = c.colHaut[2] + (c.colBas[2] - c.colHaut[2]) * t;
          // Texture rocheuse : granulé + strates verticales (faces rocheuses).
          if (c.texture > 0) {
            const nTex = bruit.fbm2D(x * 0.008, y * 0.01, 3);
            const nStrat = bruit.valeur2D(x * 0.045, y * 0.006);
            const f = 1 + (nTex - 0.5) * 0.22 * c.texture + (nStrat - 0.5) * 0.14;
            r *= f; g *= f; b *= f;
          }
          // Ombrage par pente (fenêtre large : éclairage de massif, pas de
          // bandes verticales).
          const lum = borne(1 + c.pente[x] * dirSign * c.lumPente * 1.1, 0.7, 1.3);
          r *= lum; g *= lum; b *= lum;
          if (c.neige > 0) {
            const alt = 1 - t;
            const sn = doux(0.22, 0.55, alt) * c.neige;
            // La neige renvoie beaucoup de ciel : plus lumineuse que le
            // relief environnant, même à l'aube.
            const lumN = Math.max(ambient * 1.15, 0.7);
            const sr = 0.85 * lumN, sg = 0.87 * lumN, sb = 0.92 * lumN;
            r += (sr - r) * sn;
            g += (sg - g) * sn;
            b += (sb - b) * sn;
          }
          // Brouillard de base près de l'horizon : adoucit la jonction avec
          // l'eau / le ciel (perspective aérienne).
          const fogBase = doux(0.62, 1, t) * 0.3;
          r += (colBrume[0] - r) * fogBase;
          g += (colBrume[1] - g) * fogBase;
          b += (colBrume[2] - b) * fogBase;
          img[o] = r; img[o + 1] = g; img[o + 2] = b;
          continue;
        }
        /* --- bâtiments (ville) --- */
        if (scn.cadre === "ville") {
          const bi = batimentAt[x];
          if (bi >= 0) {
            const bat = batiments[bi];
            if (y >= bat.topY) {
              const nuitVille = nuit;
              const ratioLit = nuitVille ? 0.3 : 0.05;
              const wx = Math.floor((x - bat.x0) / 6.5);
              const wy = Math.floor((y - bat.topY) / 9);
              const fx = (x - bat.x0) % 6.5;
              const fy = (y - bat.topY) % 9;
              const allume = fx >= 1 && fx <= 5 && fy >= 2 && fy <= 6 && y < horizonY - 2 &&
                bruitBlanc3D(wx, wy, bat.id, grFenetres) < ratioLit;
              if (allume) {
                img[o] = 1.35; img[o + 1] = 1.05; img[o + 2] = 0.62;
              } else {
                const tc = borne01((horizonY - y) / Math.max(1, horizonY - bat.topY));
                const fac = nuitVille ? 0.045 : 0.13;
                const f = fac * (0.75 + 0.45 * tc);
                img[o] = f; img[o + 1] = f * 1.03; img[o + 2] = f * 1.12;
              }
              continue;
            }
          }
        }
        /* --- ciel --- */
        let r = cR, g = cG, b = cB;
        if (nuit) {
          // Voie lactée.
          const ux = (x - mwCx) * mwCos + (y - mwCy) * mwSin;
          const vx = -(x - mwCx) * mwSin + (y - mwCy) * mwCos;
          const bande = Math.exp(-(vx * vx) / (2 * mwSigma * mwSigma));
          if (bande > 0.02) {
            const neb = bruit.fbm2D(ux * 0.004 + 11, vx * 0.01, 4);
            const poussiere = bruit.fbm2D(ux * 0.009 + 7, vx * 0.016 + 3, 3);
            const mw = bande * Math.pow(neb, 2.6) * (1 - doux(0.5, 0.8, poussiere) * 0.75) * 0.5;
            r += 0.3 * mw; g += 0.33 * mw; b += 0.42 * mw;
          }
          // Étoiles (une par cellule 16×16, éclat et teinte hachés).
          const cx = x >> 4;
          const cy = y >> 4;
          const h1 = bruitBlanc2D(cx, cy, grEtoiles);
          if (h1 < 0.12) {
            const h2 = bruitBlanc2D(cx + 57, cy + 13, grEtoiles);
            const h3 = bruitBlanc2D(cx + 91, cy + 41, grEtoiles);
            const h4 = bruitBlanc2D(cx + 5, cy + 77, grEtoiles);
            const fx = cx * 16 + 1 + h2 * 14;
            const fy = cy * 16 + 1 + h3 * 14;
            const dx = x - fx;
            const dy = y - fy;
            const d2 = dx * dx + dy * dy;
            const rayon = 0.55 + h4 * 1.1;
            if (d2 < rayon * rayon * 5) {
              const scintille = 0.72 + 0.28 * Math.sin(temps * 20 + h4 * 40);
              const eclat = (0.22 + 1.15 * h4 * h4 * h4) * scintille;
              const dC = Math.sqrt(d2);
              const a = dC < rayon ? 1 : Math.max(0, 1 - (dC - rayon) / (rayon * 1.3));
              r += eclat * a * (0.72 + 0.28 * h2);
              g += eclat * a * (0.78 + 0.16 * h2);
              b += eclat * a * (0.88 + 0.1 * (1 - h2));
            }
          }
          // Lune : disque + halo.
          const dmx = x - luneX;
          const dmy = y - luneY;
          const dm = Math.sqrt(dmx * dmx + dmy * dmy);
          const rLune = H * 0.013;
          if (dm < rLune * 8) {
            const fenetre = doux(rLune * 8, rLune * 2, dm); // fondu avant la coupure
            const halo = Math.exp(-dm / (rLune * 2.8)) * 0.22 * fenetre;
            r += 0.5 * halo; g += 0.55 * halo; b += 0.66 * halo;
            if (dm < rLune) {
              const al = doux(rLune, rLune * 0.7, dm);
              const cratere = 0.82 + 0.18 * bruit.valeur2D(x * 0.35, y * 0.35);
              const lr = 1.3 * cratere;
              r += (lr - r) * al;
              g += (lr - g) * al;
              b += (lr * 0.97 - b) * al;
            }
          }
        } else if (soleilVisible) {
          const dsx = x - soleilX;
          const dsy = y - soleilY;
          const ds = Math.sqrt(dsx * dsx + dsy * dsy);
          const halo1 = iLueur * Math.exp(-ds / (H * 0.12));
          const halo2 = iLueur * 0.42 * Math.exp(-ds / (H * 0.4));
          const gl = halo1 * 0.9 + halo2;
          r += lueurC[0] * gl; g += lueurC[1] * gl; b += lueurC[2] * gl;
          if (ds < rayonSoleil * 1.4 && soleilY < horizonY) {
            const disque = doux(rayonSoleil * 1.15, rayonSoleil * 0.82, ds);
            r += soleilC[0] * disque * 13;
            g += soleilC[1] * disque * 13;
            b += soleilC[2] * disque * 13;
          }
        }
        /* --- nuages : cirrus hauts puis couche principale warpée --- */
        const xc1 = x + ventPx * 0.45;
        const n1 = bruit.fbm2D(xc1 * 0.0016, y * 0.011, 3);
        const d1 = doux(seuilNuage1, seuilNuage1 + 0.14, n1) * 0.45;
        if (d1 > 0.005) {
          const lum = 0.75 + 0.5 * n1;
          r += (nuageClairC[0] * lum - r) * d1;
          g += (nuageClairC[1] * lum - g) * d1;
          b += (nuageClairC[2] * lum - b) * d1;
        }
        const xc2 = x + ventPx;
        const n2 = bruit.fbmWarpe2D(xc2 * 0.0029, y * 0.0068, 0.5, 5);
        const d2 = doux(seuilNuage2, seuilNuage2 + 0.17, n2);
        if (d2 > 0.005) {
          // Silver lining : plus clair sur l'arête tournée vers le soleil.
          const n2s = bruit.fbm2D((xc2 + dirNuageX) * 0.0029, (y + dirNuageY) * 0.0068, 2);
          const gainEdge = 1 + iLueur * 0.35;
          const edge = borne01((n2 - n2s) * 7 * gainEdge);
          // Structure fine : creuse et granule l'intérieur des nuages.
          const fin = bruit.fbm2D(xc2 * 0.012, y * 0.028, 2);
          const al = d2 * (0.7 + 0.6 * fin) * nuageAlpha;
          if (al > 0.005) {
            const mixLum = borne01(0.22 + 0.78 * edge + (n2 - seuilNuage2) * 0.6);
            const cr = nuageOmbreC[0] + (nuageClairC[0] - nuageOmbreC[0]) * mixLum;
            const cg = nuageOmbreC[1] + (nuageClairC[1] - nuageOmbreC[1]) * mixLum;
            const cb2 = nuageOmbreC[2] + (nuageClairC[2] - nuageOmbreC[2]) * mixLum;
            const alC = Math.min(1, al);
            r += (cr - r) * alC;
            g += (cg - g) * alC;
            b += (cb2 - b) * alC;
          }
        }
        img[o] = r; img[o + 1] = g; img[o + 2] = b;
      }
      continue;
    }

    /* =================== SOUS L'HORIZON : eau / sol / sable =================== */
    const profMax = Math.max(1, H - horizonY);
    const profY = y - horizonY;
    const tEau = profY / profMax;
    for (let x = 0; x < L; x++) {
      const o = (y * L + x) * 3;
      if (estPlage && y > shoreY[x]) {
        /* --- sable --- */
        const n1 = bruit.fbm2D(x * 0.005, y * 0.008, 3);
        const n2 = bruit.fbm2D(x * 0.045, y * 0.045, 2);
        let r = 0.66 * (0.82 + 0.3 * n1 + 0.14 * (n2 - 0.5));
        let g = 0.55 * (0.82 + 0.3 * n1 + 0.14 * (n2 - 0.5));
        let b = 0.4 * (0.82 + 0.3 * n1 + 0.14 * (n2 - 0.5));
        const rip = Math.sin(x * 0.045 + n1 * 8) * 0.05;
        r *= 1 + rip; g *= 1 + rip; b *= 1 + rip;
        const distRivage = y - shoreY[x];
        const humide = 1 - doux(3, 26, distRivage);
        r *= 1 - humide * 0.32; g *= 1 - humide * 0.32; b *= 1 - humide * 0.32;
        img[o] = r; img[o + 1] = g; img[o + 2] = b;
        continue;
      }
      if (scn.cadre === "ocean" || scn.cadre === "plage" || scn.cadre === "lac") {
        /* --- eau --- */
        let r = refletR[y] * 0.85, g = refletG[y] * 0.85, b = refletB[y] * 0.85;
        const cosV = 0.05 + 0.9 * Math.pow(tEau, 1.8);
        const fres = 0.06 + 0.94 * Math.pow(1 - cosV, 5);
        const nPatch = bruit.fbm2D(x * 0.004, y * 0.012, 2);
        const pT2 = Math.pow(tEau, 1.6);
        let er = eauProfonde[0] + (eauClaire[0] - eauProfonde[0]) * pT2;
        let eg = eauProfonde[1] + (eauClaire[1] - eauProfonde[1]) * pT2;
        let eb = eauProfonde[2] + (eauClaire[2] - eauProfonde[2]) * pT2;
        const fPatch = 0.8 + 0.4 * nPatch;
        er *= fPatch; eg *= fPatch; eb *= fPatch;
        r = er + (r - er) * fres;
        g = eg + (g - eg) * fres;
        b = eb + (b - eb) * fres;
        // Lignes de vagues (phase temporelle) + déformation fbm.
        const ph = bruit.fbm2D(x * 0.02 + ventPx * 0.02, y * 0.09 - temps * 1.3, 3);
        const mod = 1 + (ph - 0.5) * 0.22 * (0.6 + vent);
        r *= mod; g *= mod; b *= mod;
        // Sun glitter : scintillement fin haute fréquence sous le soleil.
        if (soleilVisible) {
          const dx = x - soleilX;
          const largeur = H * 0.035 + profY * 0.4;
          if (Math.abs(dx) < largeur * 2.4) {
            const gfall = Math.exp(-(dx * dx) / (largeur * largeur));
            const nG = bruit.fbm2D(x * 0.3, y * 0.34 - temps * 6, 2);
            let sp = doux(0.6, 0.97, nG);
            sp *= sp;
            const iGlitter = (0.45 + 1.5 * borne01(1 - elev * 1.15)) * (1 - couverture * 0.65);
            const intens = (sp * 3.6 + 0.14) * gfall * (0.3 + fres * 1.3) * iGlitter;
            r += soleilC[0] * intens;
            g += soleilC[1] * intens;
            b += soleilC[2] * intens;
          }
        }
        // Glitter de lune la nuit (chemin argenté sous la lune).
        if (nuit) {
          const dx = x - luneX;
          const largeur = H * 0.02 + profY * 0.3;
          if (Math.abs(dx) < largeur * 2.4) {
            const gfall = Math.exp(-(dx * dx) / (largeur * largeur));
            const nG = bruit.fbm2D(x * 0.3, y * 0.34 - temps * 5, 2);
            let sp = doux(0.62, 0.97, nG);
            sp *= sp;
            const intens = (sp * 0.6 + 0.06) * gfall * (0.3 + fres * 1.2) * 0.9;
            r += 0.62 * intens;
            g += 0.66 * intens;
            b += 0.72 * intens;
          }
        }
        // Écume (whitecaps) quand le vent se lève — éparses, jamais un tapis.
        if (vent > 0.55) {
          const nW = bruit.fbm2D(x * 0.11, y * 0.24 - temps * 2.6, 2);
          const wcap = doux(0.72, 0.92, nW) * (vent - 0.55) * 0.8;
          if (wcap > 0.01) {
            r += (0.8 - r) * wcap * 0.5;
            g += (0.84 - g) * wcap * 0.5;
            b += (0.86 - b) * wcap * 0.5;
          }
        }
        // Voile atmosphérique juste sous l'horizon (adoucit la ligne).
        const brumeH = doux(profMax * 0.035, 0, profY) * 0.4;
        r += (colBrume[0] - r) * brumeH;
        g += (colBrume[1] - g) * brumeH;
        b += (colBrume[2] - b) * brumeH;
        // Reflet du relief dans un plan d'eau calme (lac) : crête inversée,
        // étirée, modulée par des vaguelettes.
        if (scn.cadre === "lac" && profY < refletReliefHauteur[x] && couches.length > 0) {
          const wob = (bruit.valeur2D(x * 0.08, y * 0.3 + temps * 1.5) - 0.5) * 6;
          const hauteurLocale = refletReliefHauteur[x] + wob;
          if (profY < hauteurLocale) {
            const al = 0.45 * (1 - profY / Math.max(1, hauteurLocale));
            const c0 = couches[0];
            const base = c0.colHaut;
            r += (base[0] * 0.5 - r) * al;
            g += (base[1] * 0.5 - g) * al;
            b += (base[2] * 0.5 - b) * al;
          }
        }
        // Écume au rivage (plage) : bande blanche bruitée le long du bord.
        if (estPlage) {
          const distR = shoreY[x] - y; // > 0 côté eau
          if (distR > -14 && distR < 26) {
            const nF = bruit.fbm2D(x * 0.09, y * 0.22 - temps * 1.8, 2);
            const bandeF = doux(24, 2, distR) * doux(-6, 2, -distR);
            const foam = bandeF * (0.3 + 0.7 * doux(0.42, 0.68, nF));
            r += (0.92 - r) * foam * 0.85;
            g += (0.94 - g) * foam * 0.85;
            b += (0.96 - b) * foam * 0.85;
          }
        }
        img[o] = r; img[o + 1] = g; img[o + 2] = b;
        continue;
      }
      if (scn.cadre === "ville") {
        /* --- rue (bitume + reflets de fenêtres la nuit) --- */
        const n2 = bruit.fbm2D(x * 0.03, y * 0.05, 2);
        let f = 0.05 * (0.8 + 0.4 * n2);
        if (nuit) {
          const lueurRue = Math.exp(-profY / (H * 0.14)) * 0.35;
          f += lueurRue * 0.3;
        }
        img[o] = f; img[o + 1] = f; img[o + 2] = f * 1.08;
        continue;
      }
      /* --- sol (herbe / terre / sable du désert / neige) --- */
      const desert = scn.cadre === "desert";
      // Le sol n'est pas émissif : il suit la lumière ambiante de la scène
      // (0.16 la nuit → 1 à midi), sinon les scènes nocturnes restent éclatantes.
      const lumSol = 0.25 + ambient * 0.75;
      let r: number, g: number, b: number;
      if (desert) {
        // Dunes : champs fbm étirés + ombrage directionnel marqué des
        // flancs (face au soleil claire, côté opposé dans l'ombre).
        const n1 = bruit.fbm2D(x * 0.005, y * 0.011, 4);
        const n1b = bruit.fbm2D((x + 7 * dirSign) * 0.005, y * 0.011, 4);
        const lum = borne(1 + (n1b - n1) * 7 * dirSign, 0.5, 1.4);
        // Crêtes de dunes traversantes : ligne claire côté soleil,
        // ombre portée de l'autre côté.
        let lumC = 1;
        for (let k = 0; k < 3; k++) {
          const cy = horizonY + profMax * (0.24 + k * 0.3) +
            (bruit.fbm2D(x * 0.004 + k * 9.1, 2.7 + k * 3.3, 3) - 0.5) * profMax * 0.3;
          const dist = y - cy;
          if (Math.abs(dist) < profMax * 0.1) {
            lumC *= 1 + (dist < 0 ? 0.28 : -0.42) * dirSign * Math.exp(-(dist * dist) / Math.pow(profMax * 0.05, 2));
          }
        }
        const v = 0.44 * (0.72 + 0.5 * n1) * lum * lumC * lumSol;
        r = v * 1.7; g = v * 1.3; b = v * 0.85;
      } else {
        const n1 = bruit.fbm2D(x * 0.0035, y * 0.005, 3);
        const n2 = bruit.fbm2D(x * 0.045, y * 0.06, 3);
        const sel = doux(0.4, 0.72, n1);
        const colA = scn.cadre === "foret" ? [0.05, 0.1, 0.03] as RGB : [0.1, 0.16, 0.045] as RGB;
        const colB = scn.cadre === "foret" ? [0.08, 0.13, 0.045] as RGB : [0.22, 0.21, 0.08] as RGB;
        const baseR = colA[0] + (colB[0] - colA[0]) * sel;
        const baseG = colA[1] + (colB[1] - colA[1]) * sel;
        const baseB = colA[2] + (colB[2] - colA[2]) * sel;
        const f = 0.75 + 0.5 * n2;
        r = baseR * f * lumSol; g = baseG * f * lumSol; b = baseB * f * lumSol;
      }
      // Perspective aérienne : le sol lointain se fond dans la brume.
      const haze = (1 - doux(0, H * 0.14, profY)) * (0.35 + brouillard * 0.45 + neige * 0.1);
      r += (colBrume[0] - r) * borne01(haze);
      g += (colBrume[1] - g) * borne01(haze);
      b += (colBrume[2] - b) * borne01(haze);
      if (neige > 0) {
        // Neige : blanc froid avec modelé doux (vals + ombres bleutées).
        const nN = bruit.fbm2D(x * 0.006, y * 0.01, 4);
        const nN2 = bruit.fbm2D(x * 0.03, y * 0.05, 2);
        const relief = 0.82 + 0.36 * nN + 0.12 * (nN2 - 0.5);
        const cibleR = 0.72 * ambient * relief * 3;
        const cibleG = 0.75 * ambient * relief * 3;
        const cibleB = 0.83 * ambient * relief * 3;
        const sn = 0.9 * neige;
        r += (cibleR - r) * sn;
        g += (cibleG - g) * sn;
        b += (cibleB - b) * sn;
      }
      img[o] = r; img[o + 1] = g; img[o + 2] = b;
    }
  }

    /* ---------------- arbres (bandes de profondeur) ---------------- */
  const profMaxH = Math.max(1, H - horizonY);
  interface BandeArbres {
    yBase: number;
    taille: number;
    nb: number;
    brume: number;
    type: "feuillu" | "conifere" | "palmier";
  }
  const bandes: BandeArbres[] = [];
  if (scn.cadre === "foret") {
    bandes.push(
      { yBase: horizonY + profMaxH * 0.06, taille: profMaxH * 0.18, nb: Math.round(L / 26), brume: 0.42, type: "conifere" },
      { yBase: horizonY + profMaxH * 0.28, taille: profMaxH * 0.32, nb: Math.round(L / 44), brume: 0.2, type: "conifere" },
      { yBase: horizonY + profMaxH * 0.68, taille: profMaxH * 0.68, nb: Math.round(L / 110), brume: 0.06, type: rng() < 0.5 ? "feuillu" : "conifere" },
    );
    calques.push("foret-arbres");
  } else if (scn.cadre === "campagne") {
    bandes.push(
      { yBase: horizonY + profMaxH * 0.12, taille: profMaxH * 0.14, nb: Math.round(L / 55), brume: 0.35, type: "feuillu" },
      { yBase: horizonY + profMaxH * 0.75, taille: profMaxH * 0.5, nb: Math.round(L / 300), brume: 0.05, type: "feuillu" },
    );
    calques.push("campagne-arbres");
  } else if (scn.cadre === "montagne") {
    bandes.push({ yBase: horizonY + profMaxH * 0.16, taille: profMaxH * 0.24, nb: Math.round(L / 40), brume: 0.3, type: "conifere" });
    calques.push("foret-arbres");
  } else if (scn.cadre === "plage") {
    bandes.push({ yBase: horizonY + profMaxH * 0.85, taille: profMaxH * 0.62, nb: 3 + Math.floor(rng() * 2), brume: 0.03, type: "palmier" });
    calques.push("palmiers");
  }
  for (const bande of bandes) {
    for (let i = 0; i < bande.nb; i++) {
      const x = ((i + rng() * 1.3) / bande.nb) * L;
      const jitter = rng();
      const taille = bande.taille * (0.6 + rng() * 0.8);
      const yBase = bande.yBase + (rng() - 0.5) * bande.taille * 0.35;
      const dirSoleilArbre = x < soleilX ? 1 : -1;
      const teinteBase: RGB =
        bande.type === "palmier"
          ? [0.05 + rng() * 0.04, 0.2 + rng() * 0.1, 0.04]
          : [0.045 + rng() * 0.04, 0.14 + rng() * 0.09, 0.03 + rng() * 0.02];
      const teinte: RGB = [
        teinteBase[0] * (0.4 + ambient * 0.7),
        teinteBase[1] * (0.4 + ambient * 0.7),
        teinteBase[2] * (0.4 + ambient * 0.7),
      ];
      if (bande.brume < 0.2) {
        ombreArbre(img, L, H, x, yBase, taille, -dirSoleilArbre, 0.7 + 1.4 * borne01(1 - elev * 1.3), 0.26);
      }
      dessinerArbre({
        img, L, H, x, yBase, taille,
        type: bande.type,
        teinte,
        dirSoleil: dirSoleilArbre,
        lumiere: ambient,
        bruit,
        jitter,
        alpha: 0.96,
        colBrume,
        forceBrume: bande.brume * (0.5 + brouillard),
      });
    }
  }

  /* ---------------- sujet principal ---------------- */
  const sujet = scn.sujet;
  if (sujet) {
    switch (sujet.type) {
      case "phare": {
        const ampR = H * 0.085;
        const px = (0.25 + 0.5 * rng()) * L;
        const pyBase = horizonY - ampR * 0.75;
        dessinerPhare(
          img, L, H, px, pyBase, 1,
          nuit, brouillard > 0.25 || orage,
          soleilX > px ? 1 : -1, temps, bruit,
          horizonY - 1,
        );
        calques.push("phare");
        break;
      }
      case "voilier": {
        if (scn.cadre === "ocean" || scn.cadre === "plage" || scn.cadre === "lac") {
          const px = (0.3 + 0.4 * rng()) * L;
          const py = horizonY + profMaxH * (0.42 + 0.2 * rng());
          const longueur = Math.min(L * 0.26, Math.max(L * 0.12, profMaxH * 0.85));
          dessinerVoilier(img, L, H, px, py, longueur, soleilX > px ? 1 : -1, temps, bruit);
          calques.push("voilier");
        }
        break;
      }
      case "arbre":
      case "palmier": {
        const px = (0.3 + 0.4 * rng()) * L;
        const yBase = scn.cadre === "plage"
          ? horizonY + profMaxH * 0.85
          : horizonY + profMaxH * 0.62;
        const taille = profMaxH * (scn.cadre === "plage" ? 0.55 : 0.72);
        const type: "feuillu" | "palmier" = scn.cadre === "plage" || sujet.type === "palmier" ? "palmier" : "feuillu";
        ombreArbre(img, L, H, px, yBase, taille, soleilX > px ? -1 : 1, 0.8 + borne01(1 - elev * 1.3), 0.28);
        dessinerArbre({
          img, L, H, x: px, yBase, taille,
          type,
          teinte: type === "palmier"
            ? [0.07, 0.26, 0.05]
            : [0.07 + rng() * 0.03, 0.18 + rng() * 0.08, 0.04],
          dirSoleil: soleilX > px ? 1 : -1,
          lumiere: ambient,
          bruit,
          jitter: rng(),
          alpha: 1,
          colBrume,
          forceBrume: 0.02 + brouillard * 0.1,
        });
        calques.push("arbre-sujet");
        break;
      }
      case "ours": {
        // it.153b — sujet animal : l'ours se place AU PREMIER PLAN (clairière
        // droite), grand, sur le sol de la scène.
        const pxOurs = (0.52 + 0.26 * rng()) * L;
        const yBaseOurs = horizonY + profMaxH * (0.86 + 0.06 * rng());
        const tailleOurs = Math.max(H * 0.22, Math.min(H * 0.40, profMaxH * 0.95));
        dessinerOurs(img, L, H, pxOurs, yBaseOurs, tailleOurs,
          soleilX > pxOurs ? 1 : -1, nuit, ambient, bruit, rng);
        calques.push("ours");
        break;
      }
      case "fleur": {
        dessinerFleurs(img, L, H, graine, rng, bruit);
        calques.push("fleurs-premier-plan");
        break;
      }
      default:
        // Honnêteté : sujet hors vocabulaire photoréaliste → pas dessiné.
        calques.push(`sujet-non-rendu:${sujet.type}`);
        break;
    }
  }

  /* ---------------- météo : pluie ---------------- */
  if (pluie > 0 && !neige) {
    calques.push("pluie-stries");
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < L; x++) {
        const xs1 = x + y * 0.14;
        const n1 = bruit.valeur2D(xs1 * 0.24 + ventPx, y * 0.006 - temps * 20);
        let add = doux(0.74, 0.87, n1) * 0.05;
        const xs2 = x + y * 0.1 + 500;
        const n2 = bruit.valeur2D(xs2 * 0.17 + ventPx * 1.7, y * 0.004 - temps * 26);
        add += doux(0.76, 0.88, n2) * 0.035;
        if (add > 0.005) {
          const o = (y * L + x) * 3;
          img[o] += 0.5 * add;
          img[o + 1] += 0.55 * add;
          img[o + 2] += 0.65 * add;
        }
      }
    }
  }

  /* ---------------- météo : neige (flocons) ---------------- */
  if (neige > 0) {
    calques.push("neige-flocons");
    const grNeige = creerGraine(graine, 0x4e3f21);
    const couchesFlocons: ReadonlyArray<readonly [number, number, number]> = [
      [26, 60, 0.5], // cellule, vitesse, alpha
      [15, 110, 0.4],
    ];
    for (const [cs, vitesse, alpha] of couchesFlocons) {
      for (let y = 0; y < H; y++) {
        const cy = Math.floor(y / cs);
        for (let x = 0; x < L; x++) {
          const cx = Math.floor(x / cs);
          const h1 = bruitBlanc2D(cx, cy, grNeige);
          if (h1 > 0.55) continue;
          const h2 = bruitBlanc2D(cx + 31, cy + 7, grNeige);
          const h3 = bruitBlanc2D(cx + 13, cy + 53, grNeige);
          const fx = cx * cs + h2 * cs + Math.sin(temps * 30 + h3 * 10) * 2;
          const fy = cy * cs + h3 * cs + temps * vitesse;
          const dx = x - fx;
          const dy = y - fy;
          const d2 = dx * dx + dy * dy;
          const rayon = 1 + h1 * 2.2;
          if (d2 > rayon * rayon * 4) continue;
          const dC = Math.sqrt(d2);
          const a = alpha * Math.max(0, 1 - dC / (rayon * 1.6));
          const o = (y * L + x) * 3;
          img[o] += (0.92 - img[o]) * a;
          img[o + 1] += (0.94 - img[o + 1]) * a;
          img[o + 2] += (0.97 - img[o + 2]) * a;
        }
      }
    }
  }

  /* ---------------- météo : orage (éclair déterministe) ---------------- */
  let flash = 0;
  if (orage) {
    const boltPresent = rng() < 0.85;
    if (boltPresent) {
      calques.push("eclair");
      const tracerFoudre = (pts: ReadonlyArray<readonly [number, number]>, intensite: number): void => {
        for (let s = 0; s < pts.length - 1; s++) {
          const [x0, y0] = pts[s];
          const [x1, y1] = pts[s + 1];
          const pas = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
          for (let i = 0; i <= pas; i++) {
            const t = i / pas;
            const px = x0 + (x1 - x0) * t;
            const py = y0 + (y1 - y0) * t;
            ajouterDisque(img, L, H, px, py, 6, 0.42, 0.48, 0.8, intensite * 0.22);
            ajouterDisque(img, L, H, px, py, 2.2, 0.72, 0.78, 1.0, intensite * 0.8);
          }
        }
      };
      const bx0 = (0.25 + rng() * 0.5) * L;
      const points: Array<[number, number]> = [[bx0, horizonY * 0.2]];
      let bx = bx0;
      let by = horizonY * 0.2;
      while (by < horizonY) {
        by += 10 + rng() * 16;
        bx += (rng() - 0.5) * 40;
        points.push([bx, by]);
      }
      tracerFoudre(points, 1.4);
      // Deux branches secondaires.
      for (let b = 0; b < 2; b++) {
        const depart = points[3 + Math.floor(rng() * Math.max(1, points.length - 5))];
        const branch: Array<[number, number]> = [[depart[0], depart[1]]];
        let cx2 = depart[0];
        let cy2 = depart[1];
        const dir = rng() < 0.5 ? -1 : 1;
        for (let s = 0; s < 4; s++) {
          cy2 += 12 + rng() * 14;
          cx2 += dir * (14 + rng() * 26);
          branch.push([cx2, cy2]);
        }
        tracerFoudre(branch, 0.7);
      }
      ajouterDisque(img, L, H, bx, horizonY, H * 0.05, 0.55, 0.6, 0.9, 0.25);
      flash = 0.2 + rng() * 0.1;
    }
  }

  /* ---------------- météo : voile de brouillard ---------------- */
  if (brouillard > 0.01) {
    calques.push("brouillard-profondeur");
    const sigmaFog = H * 0.24;
    for (let y = 0; y < H; y++) {
      const d = Math.abs(y - horizonY);
      const a = borne01(brouillard * (0.08 + 0.42 * Math.exp(-(d * d) / (2 * sigmaFog * sigmaFog))));
      if (a <= 0.005) continue;
      for (let x = 0; x < L; x++) {
        const o = (y * L + x) * 3;
        img[o] += (colBrume[0] - img[o]) * a;
        img[o + 1] += (colBrume[1] - img[o + 1]) * a;
        img[o + 2] += (colBrume[2] - img[o + 2]) * a;
      }
    }
  }

  /* ---------------- post-traitement ---------------- */
  calques.push("post-exposition-aces-vignette-grain");

  // Exposition automatique : luminance moyenne échantillonnée (linéaire).
  let somme = 0;
  let nE = 0;
  for (let i = 0; i + 2 < img.length; i += 15) {
    somme += 0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2];
    nE++;
  }
  const lumMoy = somme / Math.max(1, nE);
  // Borne d'exposition selon l'ambiance : la nuit on laisse plus sombre,
  // en orage on garde la charge dramatique sans surexposer.
  const borneExpose = orage ? 2.4 : nuit ? 4.5 : 6.5;
  const expose = borne(0.15 / Math.max(0.0015, lumMoy), 0.4, borneExpose) * (1 + flash * 0.5);

  const pixels = new Uint8Array(L * H * 3);
  const cx0 = L / 2;
  const cy0 = H / 2;
  const vignK = 0.42;
  let iPix = 0;
  for (let y = 0; y < H; y++) {
    const uy = (y + 0.5 - cy0) / H;
    for (let x = 0; x < L; x++) {
      const ux = (x + 0.5 - cx0) / L;
      const vig = 1 - vignK * (ux * ux + uy * uy);
      const o = iPix;
      const r = aces(img[o] * expose * vig);
      const g = aces(img[o + 1] * expose * vig);
      const b = aces(img[o + 2] * expose * vig);
      const pr = LUT_GAMMA[Math.min(2047, (r * 2047) | 0)];
      const pg = LUT_GAMMA[Math.min(2047, (g * 2047) | 0)];
      const pb = LUT_GAMMA[Math.min(2047, (b * 2047) | 0)];
      // Grain de film gaussien seedé (approximation triangulaire de 2 hachages).
      const gg1 = bruitBlanc2D(x, y, grGrain);
      const gg2 = bruitBlanc2D(x + 1013, y + 771, grGrain);
      const grain = (gg1 + gg2 - 1) * 0.05 * grainInt * 255;
      pixels[o] = borne(Math.round(pr + grain), 0, 255);
      pixels[o + 1] = borne(Math.round(pg + grain), 0, 255);
      pixels[o + 2] = borne(Math.round(pb + grain), 0, 255);
      iPix += 3;
    }
  }

  // Aberration chromatique radiale subtile vers les bords (optionnelle).
  if (avecAberration) {
    const copie = pixels.slice();
    for (let y = 0; y < H; y++) {
      const uy = (y + 0.5 - cy0) / H;
      for (let x = 0; x < L; x++) {
        const ux = (x + 0.5 - cx0) / L;
        const r2v = ux * ux + uy * uy;
        if (r2v <= 0.3) continue;
        const off = (r2v - 0.3) * 7;
        const dx = ux * off * 2.2;
        const dy = uy * off * 2.2;
        const xr = borne(Math.round(x + dx), 0, L - 1);
        const yr = borne(Math.round(y + dy), 0, H - 1);
        const xb = borne(Math.round(x - dx), 0, L - 1);
        const yb = borne(Math.round(y - dy), 0, H - 1);
        const o = (y * L + x) * 3;
        pixels[o] = copie[(yr * L + xr) * 3];
        pixels[o + 2] = copie[(yb * L + xb) * 3 + 2];
      }
    }
  }

  const tempsMs = performance.now() - debut;
  return {
    pixels,
    largeur: L,
    hauteur: H,
    meta: {
      calques,
      graine,
      tempsMs,
      scene: {
        sujet: scn.sujet ? scn.sujet.type : null,
        cadre: scn.cadre,
        moment: scn.moment,
        meteo: scn.meteos,
      },
    },
  };
}
