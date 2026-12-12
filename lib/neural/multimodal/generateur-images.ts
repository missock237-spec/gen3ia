/**
 * GÉNÉRATEUR D'IMAGES — Gen3 multimodal.
 *
 * Deux niveaux de réalisme, assumés honnêtement :
 *  · STRUCTUREL LOCAL : compositeur déterministe écrit en TypeScript pur —
 *    ciel dégradé par éclairage, disque lumineux, horizon, silhouettes du
 *    sujet — et un ÉCRIVAIN PNG RÉEL (zlib + CRC32, octets conformes au
 *    format : tout décodeur PNG lit ces fichiers). Ce niveau prouve la
 *    chaîne de production image de bout en bout ; il N'EST PAS
 *    photoréaliste et ne le prétend pas.
 *  · PHOTORÉALISTE RÉSEAU : interface `FournisseurImages` — un moteur de
 *    diffusion réel (branches) reçoit le même plan de scène et renvoie le
 *    PNG ; la livraison est alors étiquetée « photoréaliste-réseau ».
 */

import { deflateSync } from "node:zlib";

import { detecterTypeSujet, type PlanScene, type TypeSujet } from "./encodeur-prompt-scene";

/** Table CRC32 (norme PNG). */
const TABLE_CRC: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(donnees: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < donnees.length; i++) c = TABLE_CRC[(c ^ donnees[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Un chunk PNG complet (longueur + type + données + CRC). */
function chunkPNG(type: string, donnees: Buffer): Buffer {
  const taille = Buffer.alloc(4);
  taille.writeUInt32BE(donnees.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, donnees])), 0);
  return Buffer.concat([taille, typeBuf, donnees, crc]);
}

/**
 * ÉCRIVAIN PNG RÉEL — signature + IHDR (RGB 8 bits) + IDAT (zlib des
 * scanlines filtrées 0) + IEND. Vérifié par décodage dans les tests.
 */
export function ecrirePNG(largeur: number, hauteur: number, pixels: Buffer): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largeur, 0);
  ihdr.writeUInt32BE(hauteur, 4);
  ihdr[8] = 8; // profondeur
  ihdr[9] = 2; // couleur RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filtre (méthode)
  ihdr[12] = 0; // entrelacement
  const brutes = Buffer.alloc(hauteur * (1 + largeur * 3));
  for (let y = 0; y < hauteur; y++) {
    const ligne = y * (1 + largeur * 3);
    brutes[ligne] = 0; // filtre « aucun »
    pixels.copy(brutes, ligne + 1, y * largeur * 3, (y + 1) * largeur * 3);
  }
  return Buffer.concat([signature, chunkPNG("IHDR", ihdr), chunkPNG("IDAT", deflateSync(brutes, { level: 6 })), chunkPNG("IEND", Buffer.alloc(0))]);
}

/** Couleur interpolée dans un dégradé vertical. */
function melanger(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
}

/** Options d'animation d'un cadre vidéo : décalage caméra (panoramique)
 * et zoom sujet (entrante) — t ∈ [0, 1] dans la scène. */
export interface OptionsCadre {
  decalageX?: number;
  zoom?: number;
}

export interface RenduImage {
  png: Buffer;
  largeur: number;
  hauteur: number;
  /** Étiquette honnête du niveau de réalisme effectif. */
  niveauRealisme: "structurel-local" | "photoréaliste-réseau" | "photoréaliste-local";
  fournisseur: string;
}

/**
 * COMPOSITEUR STRUCTUREL LOCAL : dégradé de ciel par éclairage, disque
 * lumineux (soleil/lune), horizon, silhouettes du sujet et des éléments
 * (proportions par cadrage), néons si éclairage néon. Déterministe :
 * même plan → octets PNG identiques.
 */
export function rendreStructurel(plan: PlanScene, largeur = 512, hauteur = 384): RenduImage {
  return { ...rendrePixelsStructurel(plan, largeur, hauteur), niveauRealisme: "structurel-local", fournisseur: "gen3-structurel-local" };
}

/** Compose UN cadre (image ou frame vidéo) — déterministe pour (plan, options). */
export function rendrePixelsStructurel(plan: PlanScene, largeur = 512, hauteur = 384, options: OptionsCadre = {}): { png: Buffer; pixels: Buffer; largeur: number; hauteur: number } {
  const decalageX = Math.round(options.decalageX ?? 0);
  const zoom = options.zoom ?? 1;
  const pixels = Buffer.alloc(largeur * hauteur * 3);
  const { palette, eclairage, cadrage } = plan;
  const horizon = Math.floor(hauteur * (cadrage === "plan-large" ? 0.62 : 0.7));
  // 1) Ciel en dégradé vertical (haut → bas).
  for (let y = 0; y < hauteur; y++) {
    const t = Math.min(1, y / Math.max(1, horizon));
    const couleur = y < horizon ? melanger(palette.cielHaut, palette.cielBas, t) : palette.sol;
    for (let x = 0; x < largeur; x++) {
      const i = (y * largeur + x) * 3;
      pixels[i] = couleur[0];
      pixels[i + 1] = couleur[1];
      pixels[i + 2] = couleur[2];
    }
  }
  // 2) Disque lumineux (soleil doré/plein jour, lune pâle la nuit, halo néon).
  const cx = Math.max(0, Math.min(largeur - 1, Math.floor(largeur * 0.68) - decalageX)); // panoramique : le soleil glisse
  const cy = Math.floor(horizon * 0.42);
  const rayon = Math.floor(largeur * (eclairage === "nuit" ? 0.05 : 0.09));
  for (let y = Math.max(0, cy - rayon * 2); y < Math.min(horizon, cy + rayon * 2); y++) {
    for (let x = Math.max(0, cx - rayon * 2); x < Math.min(largeur, cx + rayon * 2); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d < rayon) {
        const i = (y * largeur + x) * 3;
        pixels[i] = palette.lumiere[0];
        pixels[i + 1] = palette.lumiere[1];
        pixels[i + 2] = palette.lumiere[2];
      } else if (d < rayon * 2) {
        // Halo doux : mélange vers la lumière.
        const i = (y * largeur + x) * 3;
        const alpha = 1 - (d - rayon) / rayon;
        pixels[i] = Math.round(pixels[i] * (1 - alpha) + palette.lumiere[0] * alpha);
        pixels[i + 1] = Math.round(pixels[i + 1] * (1 - alpha) + palette.lumiere[1] * alpha);
        pixels[i + 2] = Math.round(pixels[i + 2] * (1 - alpha) + palette.lumiere[2] * alpha);
      }
    }
  }
  // 3) Silhouettes TYPÉES — la forme suit le prompt (bug réel : « un homme »
  //    rendait le même trapèze qu'une tour). Formes canoniques déterministes
  //    par type de sujet ; éléments typés par leur propre mot.
  const hauteurSujet = Math.floor(hauteur * (cadrage === "gros-plan" ? 0.5 : cadrage === "plan-moyen" ? 0.34 : 0.2) * zoom);
  const largeurSujet = Math.floor(largeur * (cadrage === "gros-plan" ? 0.16 : 0.1) * zoom);
  const baseSujetY = horizon + Math.floor(hauteur * 0.06);
  const sombre: [number, number, number] = eclairage === "nuit" ? [4, 5, 12] : [22, 18, 20];
  const dansImage = (x: number, y: number): boolean => x >= 0 && x < largeur && y >= 0 && y < hauteur;
  // TOUTES les primitives bornent en entiers : un index fractionnaire de
  // buffer est silencieusement ignoré par Node (bug réel : les jambes d'une
  // personne disparaissaient quand u = h/7 produisait des y flottants).
  const pleinRect = (x0: number, y0: number, l: number, h: number, couleur: [number, number, number]) => {
    const dx = Math.round(x0), dy = Math.round(y0), dl = Math.max(0, Math.round(l)), dh = Math.max(0, Math.round(h));
    for (let y = dy; y < dy + dh; y++) {
      for (let x = dx; x < dx + dl; x++) {
        if (!dansImage(x, y)) continue;
        const i = (y * largeur + x) * 3;
        pixels[i] = couleur[0]; pixels[i + 1] = couleur[1]; pixels[i + 2] = couleur[2];
      }
    }
  };
  const pleinCercle = (cx: number, cy: number, r: number, couleur: [number, number, number]) => {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if (!dansImage(x, y) || Math.hypot(x - cx, y - cy) > r) continue;
        const i = (y * largeur + x) * 3;
        pixels[i] = couleur[0]; pixels[i + 1] = couleur[1]; pixels[i + 2] = couleur[2];
      }
    }
  };
  const pleinTriangle = (sommetX: number, sommetY: number, baseY: number, demiBase: number, couleur: [number, number, number]) => {
    const sx = Math.round(sommetX), sy = Math.round(sommetY), by = Math.round(baseY), db = Math.max(0, Math.round(demiBase));
    const hT = Math.max(1, by - sy);
    for (let y = sy; y <= by; y++) {
      const demi = Math.round(db * ((y - sy) / hT));
      for (let x = sx - demi; x <= sx + demi; x++) {
        if (!dansImage(x, y)) continue;
        const i = (y * largeur + x) * 3;
        pixels[i] = couleur[0]; pixels[i + 1] = couleur[1]; pixels[i + 2] = couleur[2];
      }
    }
  };
  /** Trapèze générique (objet sans catégorie — comportement d'origine). */
  const tracerObjet = (x0: number, h: number, w: number, couleur: [number, number, number]) => {
    for (let y = baseSujetY - h; y < baseSujetY; y++) {
      const rel = (baseSujetY - y) / Math.max(1, h);
      const demi = Math.round(w / 2 * (1 - rel * 0.6));
      for (let x = x0 - demi; x <= x0 + demi; x++) {
        if (!dansImage(x, y)) continue;
        const i = (y * largeur + x) * 3;
        pixels[i] = couleur[0]; pixels[i + 1] = couleur[1]; pixels[i + 2] = couleur[2];
      }
    }
  };
  /** PERSONNE — canon debout (tête, torse, bras, jambes ou robe) ;
   *  gros-plan : buste (tête large + épaules). */
  const tracerPersonne = (x0: number, h: number, w: number, couleur: [number, number, number], robe: boolean) => {
    if (cadrage === "gros-plan") {
      // buste : tête r = w/3, épaules pleines jusqu'à la base
      const rTete = Math.max(3, Math.round(w / 3));
      pleinCercle(x0, baseSujetY - h + rTete, rTete, couleur);
      pleinTriangle(x0, baseSujetY - h + 2 * rTete, baseSujetY, Math.round(w * 0.75), couleur);
      return;
    }
    const u = h / 7; // canon 7 têtes
    const rTete = Math.max(2, Math.round(u * 0.5));
    const yTete = baseSujetY - h;
    pleinCercle(x0, yTete + rTete, rTete, couleur);
    // torse : épaules (≈ w/2) → taille (≈ w/3)
    const yEpaules = yTete + 2 * rTete;
    const yTaille = baseSujetY - 2 * u;
    pleinTriangle(x0, yEpaules, yTaille, Math.round(w / 2), couleur);
    pleinRect(x0 - Math.round(w / 4), yTaille - u, Math.round(w / 2), u, couleur);
    // bras : deux bandes le long du torse
    pleinRect(x0 - Math.round(w / 2), yEpaules, Math.max(2, Math.round(w * 0.1)), Math.max(2, yTaille - yEpaules), couleur);
    pleinRect(x0 + Math.round(w / 2) - Math.max(2, Math.round(w * 0.1)), yEpaules, Math.max(2, Math.round(w * 0.1)), Math.max(2, yTaille - yEpaules), couleur);
    if (robe) {
      // robe : triangle évasé taille → base (couvre les jambes)
      pleinTriangle(x0, yTaille, baseSujetY, Math.round(w * 0.7), couleur);
    } else {
      // jambes : deux rectangles avec écart central
      const lJambe = Math.max(2, Math.round(w * 0.14));
      const ecart = Math.max(1, Math.round(w * 0.08));
      pleinRect(x0 - lJambe - Math.floor(ecart / 2), yTaille, lJambe, 2 * u, couleur);
      pleinRect(x0 + Math.floor(ecart / 2), yTaille, lJambe, 2 * u, couleur);
    }
  };
  /** ANIMAL — quadrupède (corps, 4 pattes, tête, queue) ou oiseau (ailes). */
  const tracerAnimal = (x0: number, h: number, w: number, couleur: [number, number, number], oiseau: boolean) => {
    if (oiseau) {
      const r = Math.max(2, Math.round(h * 0.22));
      pleinCercle(x0, baseSujetY - r - 1, r, couleur);
      // ailes : triangles symétriques
      pleinTriangle(x0 - r, baseSujetY - r, baseSujetY - r + Math.round(r * 0.4), -Math.round(w * 0.45), couleur);
      pleinTriangle(x0 + r, baseSujetY - r, baseSujetY - r + Math.round(r * 0.4), Math.round(w * 0.45), couleur);
      return;
    }
    const hCorps = Math.max(3, Math.round(h * 0.35));
    const yCorps = baseSujetY - Math.round(h * 0.55);
    const demiCorps = Math.max(3, Math.round(w * 0.45));
    pleinRect(x0 - demiCorps, yCorps, 2 * demiCorps, hCorps, couleur);
    // pattes
    const lPatte = Math.max(2, Math.round(w * 0.1));
    for (const dx of [-demiCorps + lPatte, -Math.round(lPatte / 2), Math.round(lPatte / 2), demiCorps - lPatte]) {
      pleinRect(x0 + dx, yCorps + hCorps, lPatte, baseSujetY - (yCorps + hCorps), couleur);
    }
    // tête à l'avant + oreille + queue
    const rTete = Math.max(2, Math.round(h * 0.13));
    pleinCercle(x0 + demiCorps + rTete, yCorps + Math.round(hCorps / 2), rTete, couleur);
    pleinRect(x0 - demiCorps - lPatte, yCorps - Math.round(h * 0.12), lPatte, Math.round(h * 0.18), couleur); // queue
  };
  /** VÉHICULE — roues (caisse+cabine), coque (bateau), ailes (avion). */
  const tracerVehicule = (x0: number, h: number, w: number, couleur: [number, number, number], detail: string | undefined) => {
    if (detail === "coque") {
      // coque inversée + mât + voile
      pleinTriangle(x0, baseSujetY - Math.round(h * 0.3), baseSujetY, Math.round(w / 2), couleur);
      const inv = (y: number): number => baseSujetY - (y - (baseSujetY - Math.round(h * 0.3)));
      void inv;
      pleinRect(x0 - 1, baseSujetY - h, 2, h - Math.round(h * 0.3), couleur); // mât
      pleinTriangle(x0 + Math.round(w * 0.1), baseSujetY - h, baseSujetY - Math.round(h * 0.35), Math.round(w * 0.28), couleur); // voile
      return;
    }
    if (detail === "ailes") {
      // fuselage + ailes droites + empennage
      pleinRect(x0 - Math.round(w / 2), baseSujetY - Math.round(h * 0.45), w, Math.max(2, Math.round(h * 0.14)), couleur);
      pleinTriangle(x0, baseSujetY - h, baseSujetY - Math.round(h * 0.4), Math.round(w * 0.5), couleur);
      pleinRect(x0 - Math.round(w / 2), baseSujetY - h, Math.max(2, Math.round(w * 0.08)), Math.round(h * 0.4), couleur);
      return;
    }
    // roues : caisse + cabine + 2 roues
    const yCaisse = baseSujetY - Math.round(h * 0.42);
    pleinRect(x0 - Math.round(w / 2), yCaisse, w, Math.max(3, Math.round(h * 0.3)), couleur);
    pleinRect(x0 - Math.round(w * 0.28), yCaisse - Math.round(h * 0.24), Math.round(w * 0.56), Math.round(h * 0.24), couleur);
    const rRoue = Math.max(2, Math.round(h * 0.12));
    pleinCercle(x0 - Math.round(w * 0.3), baseSujetY - rRoue, rRoue, couleur);
    pleinCercle(x0 + Math.round(w * 0.3), baseSujetY - rRoue, rRoue, couleur);
  };
  /** BÂTIMENT — maison (murs+toit) ou tour pleine. */
  const tracerBatiment = (x0: number, h: number, w: number, couleur: [number, number, number]) => {
    if (/\b(maison|cabane|chalet)\b/i.test(plan.prompt)) {
      const yMurs = baseSujetY - Math.round(h * 0.55);
      pleinRect(x0 - Math.round(w / 2), yMurs, w, baseSujetY - yMurs, couleur);
      pleinTriangle(x0, baseSujetY - h, yMurs, Math.round(w * 0.6), couleur);
      return;
    }
    tracerObjet(x0, h, Math.round(w * 0.7), couleur); // tour : trapèze haut étroit
  };
  /** ARBRE — tronc + couronne feuillue (3 cercles empilés). */
  const tracerArbre = (x0: number, h: number, w: number, couleur: [number, number, number]) => {
    const lTronc = Math.max(2, Math.round(w * 0.16));
    const yTronc = baseSujetY - Math.round(h * 0.55);
    pleinRect(x0 - Math.floor(lTronc / 2), yTronc, lTronc, baseSujetY - yTronc, couleur);
    const rCouronne = Math.max(3, Math.round(w * 0.42));
    pleinCercle(x0, yTronc - rCouronne * 0.9, rCouronne, couleur);
    pleinCercle(x0 - rCouronne * 0.7, yTronc - rCouronne * 0.3, rCouronne * 0.75, couleur);
    pleinCercle(x0 + rCouronne * 0.7, yTronc - rCouronne * 0.3, rCouronne * 0.75, couleur);
  };
  /** FLEUR — tige + cœur + pétales. */
  const tracerFleur = (x0: number, h: number, w: number, couleur: [number, number, number]) => {
    const lTige = Math.max(2, Math.round(w * 0.1));
    pleinRect(x0 - Math.floor(lTige / 2), baseSujetY - h, lTige, h, couleur);
    const r = Math.max(2, Math.round(w * 0.3));
    const yFleur = baseSujetY - h;
    for (const [dx, dy] of [[-r, 0], [r, 0], [0, -r], [0, r]] as const) {
      pleinCercle(x0 + dx, yFleur + dy, r * 0.7, couleur);
    }
    pleinCercle(x0, yFleur, r * 0.6, couleur);
  };
  const tracerSujet = (x0: number, h: number, w: number, couleur: [number, number, number], type: TypeSujet, detail?: string) => {
    switch (type) {
      case "personne": tracerPersonne(x0, h, w, couleur, detail === "robe"); break;
      case "animal": tracerAnimal(x0, h, w, couleur, detail === "oiseau"); break;
      case "vehicule": tracerVehicule(x0, h, w, couleur, detail); break;
      case "batiment": tracerBatiment(x0, h, w, couleur); break;
      case "arbre": tracerArbre(x0, h, w, couleur); break;
      case "fleur": tracerFleur(x0, h, w, couleur); break;
      default: tracerObjet(x0, h, w, couleur);
    }
  };
  // sujet principal — panoramique : les sujets défilent
  tracerSujet(Math.max(-1, Math.floor(largeur * 0.3) - decalageX), hauteurSujet, largeurSujet, sombre, plan.typeSujet, plan.detailSujet);
  // éléments : typés par leur propre mot (« un homme et son chien » → 2
  // formes) ; sans catégorie reconnue → buisson bas (jamais une « tour »
  // générique pour un décor comme « champ » ou « jardin »)
  plan.elements.slice(0, 2).forEach((mot, k) => {
    const { type: tEl, detail: dEl } = detecterTypeSujet(mot);
    const xEl = Math.max(-1, Math.floor(largeur * (0.55 + k * 0.22)) - decalageX);
    if (tEl === "objet") {
      // buisson : trapèze bas et large ancré à l'horizon
      tracerObjet(xEl, Math.floor(hauteurSujet * 0.3), Math.floor(largeurSujet * 1.1), sombre);
    } else {
      tracerSujet(xEl, Math.floor(hauteurSujet * 0.8), Math.floor(largeurSujet * 0.75), sombre, tEl, dEl);
    }
  });
  // 4) Néons : lignes verticales lumineuses si éclairage néon.
  if (eclairage === "neon") {
    for (let k = 0; k < 5; k++) {
      const x = Math.floor(largeur * (0.08 + k * 0.18));
      for (let y = 0; y < horizon; y++) {
        const i = (y * largeur + x) * 3;
        pixels[i] = palette.lumiere[0];
        pixels[i + 1] = palette.lumiere[1];
        pixels[i + 2] = palette.lumiere[2];
      }
    }
  }
  return { png: ecrirePNG(largeur, hauteur, pixels), pixels, largeur, hauteur };
}

/** Contrat d'un moteur de diffusion RÉEL branché (photoréalisme réseau). */
export interface FournisseurImages {
  readonly nom: string;
  /** Dimensions effectives si le moteur les connaît. */
  readonly largeur?: number;
  readonly hauteur?: number;
  /** Nature réelle de la sortie, indépendante du nom d'implémentation. */
  readonly niveauRealisme?: "photoréaliste-local" | "photoréaliste-réseau";
  generer(plan: PlanScene): Promise<Buffer>;
}

/**
 * Livraison image : fournisseurs branchés d'abord (photoréaliste-réseau),
 * rendu structurel local en repli — l'étiquette est TOUJOURS honnête.
 */
export async function genererImage(plan: PlanScene, fournisseur?: FournisseurImages, largeur = 512, hauteur = 384): Promise<RenduImage> {
  if (fournisseur) {
    const png = await fournisseur.generer(plan);
    return {
      png,
      largeur: fournisseur.largeur ?? 0,
      hauteur: fournisseur.hauteur ?? 0,
      niveauRealisme: fournisseur.niveauRealisme ?? "photoréaliste-réseau",
      fournisseur: fournisseur.nom,
    };
  }
  return rendreStructurel(plan, largeur, hauteur);
}
