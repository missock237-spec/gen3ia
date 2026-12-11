/**
 * ANALYSE D'OBJETS ET DE PERSONNES — moteur de vision INTERNE gen3
 *
 * Segmentation réelle depuis les PIXELS (aucun modèle externe, aucun
 * fournisseur) : quantification des couleurs → composantes connexes →
 * régions objets (boîte englobante, centre, taille, couleur) ; détection
 * de tons chair → personnes POSSIBLES (étiquetage honnête : c'est une
 * heuristique, pas une reconnaissance faciale) ; densité de texte probable
 * par bandes. Intégrée au contexte média du chat et à la vision Live.
 */

export interface RegionObjet {
  /** % de la surface de l'image. */
  surfacePct: number;
  /** Boîte englobante en % (x, y, largeur, hauteur — origine haut-gauche). */
  boite: { xPct: number; yPct: number; lPct: number; hPct: number };
  /** Centre de masse en %. */
  centre: { xPct: number; yPct: number };
  couleur: string;
}

export interface AnalyseObjetsPersonnes {
  /** Objets = régions colorées cohérentes ≥ seuil de surface. */
  objets: RegionObjet[];
  /** Détection de tons chair : présence humaine POSSIBLE (heuristique). */
  personnesPossibles: number;
  ratioChairPct: number;
  /** Bandes horizontales avec forte densité de petits bords → texte probable. */
  texteProbable: boolean;
  /** Couleurs dominantes top 4 (nom + %). */
  palette: Array<{ nom: string; pct: number }>;
}

/** Noms de couleurs en français (roue RGB simplifiée). */
function nomCouleur(r: number, g: number, b: number): string {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  if (max - min < 24) return lum > 200 ? "blanc" : lum > 120 ? "gris" : lum > 55 ? "gris foncé" : "noir";
  if (r >= g && r >= b) return g > r * 0.6 ? "orange" : "rouge";
  if (g >= r && g >= b) return b > g * 0.85 ? "turquoise" : "vert";
  return r > b * 1.3 ? "violet" : "bleu";
}

/** Test de ton chair (règle RGB classique, prudente). */
function estTonChair(r: number, g: number, b: number): boolean {
  return r > 95 && g > 40 && b > 20 && maxMinOk(r, g, b) && r > g && r > b;
}
function maxMinOk(r: number, g: number, b: number): boolean {
  return Math.max(r, g, b) - Math.min(r, g, b) > 15 && Math.abs(r - g) > 15;
}

/**
 * Analyse la répartition d'objets et de personnes POSSIBLES dans l'image.
 * Échantillonnage borné (96 px max) → coût constant, sûr sur mobile.
 */
export async function analyserObjetsEtPersonnes(buffer: Buffer): Promise<AnalyseObjetsPersonnes | null> {
  let data: Buffer;
  let width = 0;
  let height = 0;
  try {
    const mod = await import("sharp");
    const sharp = mod.default;
    const brut = await sharp(buffer)
      .clone()
      .resize({ width: 96, height: 96, fit: "inside" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    data = brut.data;
    width = brut.info.width;
    height = brut.info.height;
  } catch {
    return null;
  }
  if (!width || !height) return null;

  const pixel = (x: number, y: number): [number, number, number] => {
    const i = (y * width + x) * 3;
    return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0];
  };

  // 1) Palette : quantification 5 bits par canal → bins peuplés.
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  let nbChair = 0;
  const total = width * height;
  const quantifie = new Uint16Array(total); // clés > 255 (quantification 5 bits × 3 canaux)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      if (estTonChair(r, g, b)) nbChair += 1;
      const cle = ((r >> 5) << 10) | ((g >> 5) << 5) | (b >> 5);
      const bin = bins.get(cle) ?? { n: 0, r: 0, g: 0, b: 0 };
      bin.n += 1;
      bin.r += r;
      bin.g += g;
      bin.b += b;
      bins.set(cle, bin);
      quantifie[y * width + x] = cle;
    }
  }
  const palette = [...bins.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 4)
    .map(([cle, bin]) => ({
      nom: nomCouleur(Math.round(bin.r / bin.n), Math.round(bin.g / bin.n), Math.round(bin.b / bin.n)),
      pct: Math.round((bin.n / total) * 100),
      cle,
    }));

  // 2) Objets : composantes connexes des bins dominants (BFS itératif).
  const seuilSurface = Math.max(30, Math.floor(total * 0.015));
  const visite = new Uint8Array(total);
  const objets: RegionObjet[] = [];
  const pile: number[] = [];
  for (let depart = 0; depart < total; depart++) {
    if (visite[depart]) continue;
    const cle = quantifie[depart];
    let surface = 0;
    let sx = 0;
    let sy = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    pile.length = 0;
    pile.push(depart);
    visite[depart] = 1;
    while (pile.length > 0) {
      const idx = pile.pop() as number;
      const x = idx % width;
      const y = (idx - x) / width;
      surface += 1;
      sx += x;
      sy += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      // 4-connexité, même couleur quantifiée.
      if (x > 0 && !visite[idx - 1] && quantifie[idx - 1] === cle) {
        visite[idx - 1] = 1;
        pile.push(idx - 1);
      }
      if (x < width - 1 && !visite[idx + 1] && quantifie[idx + 1] === cle) {
        visite[idx + 1] = 1;
        pile.push(idx + 1);
      }
      if (y > 0 && !visite[idx - width] && quantifie[idx - width] === cle) {
        visite[idx - width] = 1;
        pile.push(idx - width);
      }
      if (y < height - 1 && !visite[idx + width] && quantifie[idx + width] === cle) {
        visite[idx + width] = 1;
        pile.push(idx + width);
      }
    }
    if (surface >= seuilSurface) {
      const bin = bins.get(cle);
      objets.push({
        surfacePct: Math.round((surface / total) * 100),
        boite: {
          xPct: Math.round((minX / width) * 100),
          yPct: Math.round((minY / height) * 100),
          lPct: Math.round(((maxX - minX + 1) / width) * 100),
          hPct: Math.round(((maxY - minY + 1) / height) * 100),
        },
        centre: { xPct: Math.round((sx / surface / width) * 100), yPct: Math.round((sy / surface / height) * 100) },
        couleur: bin ? nomCouleur(Math.round(bin.r / bin.n), Math.round(bin.g / bin.n), Math.round(bin.b / bin.n)) : "indéterminée",
      });
    }
  }
  objets.sort((a, b) => b.surfacePct - a.surfacePct);

  // 3) Régions de chair → personnes POSSIBLES : composantes connexes des
  //    pixels chair, surfaces ≥ 0.5 % — étiquetage honnête (heuristique).
  const seuilChair = Math.max(12, Math.floor(total * 0.005));
  const chairVu = new Uint8Array(total);
  let personnesPossibles = 0;
  const pileChair: number[] = [];
  for (let depart = 0; depart < total; depart++) {
    if (chairVu[depart]) continue;
    const [r, g, b] = pixel(depart % width, Math.floor(depart / width));
    if (!estTonChair(r, g, b)) continue;
    let surface = 0;
    pileChair.length = 0;
    pileChair.push(depart);
    chairVu[depart] = 1;
    while (pileChair.length > 0) {
      const idx = pileChair.pop() as number;
      surface += 1;
      const x = idx % width;
      const y = (idx - x) / width;
      const voisins = [
        x > 0 ? idx - 1 : -1,
        x < width - 1 ? idx + 1 : -1,
        y > 0 ? idx - width : -1,
        y < height - 1 ? idx + width : -1,
      ];
      for (const v of voisins) {
        if (v < 0 || chairVu[v]) continue;
        const [vr, vg, vb] = pixel(v % width, Math.floor(v / width));
        if (estTonChair(vr, vg, vb)) {
          chairVu[v] = 1;
          pileChair.push(v);
        }
      }
    }
    if (surface >= seuilChair) personnesPossibles += 1;
  }

  // 4) Texte probable : bandes horizontales avec beaucoup de petits bords
  //    alternés (gradients verticaux serrés) — heuristique structurelle.
  let texteProbable = false;
  for (let bande = 0; bande < height; bande += Math.max(4, Math.floor(height / 12))) {
    let transitions = 0;
    let echantillons = 0;
    const fin = Math.min(height, bande + Math.max(4, Math.floor(height / 12)));
    for (let y = bande + 1; y < fin; y += 2) {
      for (let x = 1; x < width; x += 1) {
        const [r1, g1, b1] = pixel(x - 1, y);
        const [r2, g2, b2] = pixel(x, y);
        const lum1 = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
        const lum2 = 0.299 * r2 + 0.587 * g2 + 0.114 * b2;
        if (Math.abs(lum1 - lum2) > 60) transitions += 1;
        echantillons += 1;
      }
    }
    if (echantillons > 0 && transitions / echantillons > 0.28) {
      texteProbable = true;
      break;
    }
  }

  return {
    objets: objets.slice(0, 6),
    personnesPossibles,
    ratioChairPct: Math.round((nbChair / total) * 100),
    texteProbable,
    palette: palette.map(({ nom, pct }) => ({ nom, pct })),
  };
}

/** Bloc texte honnête pour le contexte média du chat. */
export function blocObjetsEtPersonnes(a: AnalyseObjetsPersonnes): string {
  const lignes: string[] = ["Objets et personnes (segmentation interne, mesures réelles des pixels) :"];
  if (a.objets.length > 0) {
    for (const o of a.objets.slice(0, 4)) {
      lignes.push(
        `  • région de couleur ${o.couleur} — ${o.surfacePct} % de l'image, centrée à (${o.centre.xPct} %, ${o.centre.yPct} %)`,
      );
    }
  } else {
    lignes.push("  • aucune région cohérente d'au moins 1,5 % de l'image (image uniforme ou très bruitée)");
  }
  lignes.push(
    `  • présence humaine POSSIBLE : ${a.personnesPossibles} région(s) de tons chair (${a.ratioChairPct} % de l'image) — heuristique de segmentation, pas une reconnaissance de visages`,
  );
  if (a.texteProbable) lignes.push("  • texte probable détecté : bandes à haute densité de bords (lire le contenu exact nécessite un moteur OCR)");
  return lignes.join("\n");
}
