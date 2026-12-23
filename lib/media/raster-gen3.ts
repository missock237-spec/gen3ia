/**
 * RASTER GEN3 — rendu PIXEL de la composition visuelle gen3 et écriture PNG
 * (encodeur maison : zlib + CRC32, aucune dépendance externe). Chaque
 * octet du fichier produit est calculé par gen3.
 *
 * La scène est la MÊME filerie que genererVisuelFlux (constellation depuis
 * des synapses réelles, halo du poids moyen appris) ; quand le prompt
 * correspond à une classe d'images RÉELLES apprise (priors Kaggle), la
 * palette utilise les teintes dominantes observées → couleurs plus
 * photoréalistes. Aucune IA externe.
 */

import { deflateSync } from "node:zlib";

import { priorImagePourPrompt } from "./priors-gen3";
import type { NeuralSnapshot } from "../neural/generation/snapshot";

/** HSL→RGB (entrée h degrés, s/l 0..1) — conversions exactes standard. */
export function hslVersRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (h % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/** Teinte du prompt — même règle que le moteur visuel (hash 32 bits). */
function teinteDuPrompt(prompt: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < prompt.length; i++) {
    hash ^= prompt.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

interface NoeudPixel {
  x: number;
  y: number;
  r: number;
  couleur: [number, number, number];
  alpha: number;
}

export interface OptionsScene {
  width: number;
  height: number;
  /** Index d'image (vidéo) : rotation/évolution déterministe de la scène. */
  frame?: number;
}

/** Construit la scène (fond, arêtes, nœuds, halo) pour un instant donné. */
function construireScene(prompt: string, snapshot: NeuralSnapshot, opts: OptionsScene) {
  const w = opts.width;
  const h = opts.height;
  const frame = opts.frame ?? 0;
  const teinte = teinteDuPrompt(prompt) % 360;
  const prior = priorImagePourPrompt(prompt);

  // Palette : prior photoréaliste (teintes réellement observées) sinon teinte du texte.
  const teintesPrior = prior?.prior.teintes_deg ?? [];
  const coul1 = teintesPrior.length > 0
    ? hslVersRgb(teintesPrior[0]!, 0.62, 0.55)
    : hslVersRgb(teinte, 0.72, 0.58);
  const coul2 = teintesPrior.length > 1
    ? hslVersRgb(teintesPrior[1]!, 0.6, 0.5)
    : hslVersRgb(teinte + 40, 0.68, 0.52);
  const coulArete = teintesPrior.length > 2
    ? hslVersRgb(teintesPrior[2]!, 0.55, 0.6)
    : hslVersRgb(teinte - 55, 0.6, 0.6);
  const lumi = prior?.prior.luminosite_moy ?? 0.5;
  const fondCentre = hslVersRgb(teinte, 0.5, 0.14 + lumi * 0.05);
  const fondBord: [number, number, number] = [5, 5, 15];

  const cx = w / 2;
  const cy = h / 2;
  const rayonMax = Math.min(w, h) * 0.42;
  const rotation = frame * 0.012; // évolution déterministe par frame
  const totalNoeuds = 24;
  const pas = Math.max(1, Math.floor(snapshot.echantillonSynapses.length / totalNoeuds));
  const noeuds: NoeudPixel[] = [];
  const xy: Array<[number, number]> = [];
  for (let i = 0; i < totalNoeuds && i * pas < snapshot.echantillonSynapses.length; i++) {
    const [src, , poids] = snapshot.echantillonSynapses[i * pas]!;
    const t = (i + (src % 7) / 7) / totalNoeuds;
    const angleOr = Math.PI * (3 - Math.sqrt(5));
    const angle = t * Math.PI * 2 * (1 + (src % 5) * 0.15) + angleOr + rotation;
    const r = rayonMax * Math.sqrt(t) * (0.72 + ((src % 11) / 11) * 0.28);
    const energie = snapshot.energies[i % Math.max(1, snapshot.energies.length)]?.[1] ?? 0;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    xy.push([x, y]);
    noeuds.push({
      x,
      y,
      r: Math.max(2, (2.2 + poids * 7.5 + energie * 2.4) * 0.44),
      couleur: i % 2 === 0 ? coul1 : coul2,
      alpha: 0.55 + poids * 0.4,
    });
  }

  // Arêtes réelles (source et cible dans la constellation) + anneau.
  const indexParId = new Map<number, number>();
  for (let i = 0; i < totalNoeuds && i * pas < snapshot.echantillonSynapses.length; i++) {
    indexParId.set(snapshot.echantillonSynapses[i * pas]![0], i);
  }
  const aretes: Array<{ a: [number, number]; b: [number, number]; alpha: number; epais: number }> = [];
  let nb = 0;
  const borne = Math.min(snapshot.echantillonSynapses.length, 300);
  for (let i = 0; i < borne && nb < 32; i++) {
    const [src, tgt, poids] = snapshot.echantillonSynapses[i]!;
    const ia = indexParId.get(src);
    const ib = indexParId.get(tgt);
    if (ia === undefined || ib === undefined || ia === ib) continue;
    aretes.push({ a: xy[ia]!, b: xy[ib]!, alpha: 0.12 + poids * 0.25, epais: poids > 0.5 ? 1.2 : 0.7 });
    nb++;
  }
  for (let i = 0; i < totalNoeuds && nb < 32; i++) {
    aretes.push({ a: xy[i]!, b: xy[(i + 1) % totalNoeuds]!, alpha: 0.18, epais: 0.8 });
    nb++;
  }

  return {
    w,
    h,
    fondCentre,
    fondBord,
    noeuds,
    aretes,
    coulArete,
    halo: Math.min(w, h) * (0.1 + (snapshot.poidsMoyen ?? 0) * 0.16),
  };
}

/** Rasterise la scène → buffer RGB8. */
function rasteriser(scene: ReturnType<typeof construireScene>): Uint8Array {
  const { w, h, fondCentre, fondBord, noeuds, aretes, coulArete, halo } = scene;
  const img = new Uint8Array(w * h * 3);
  // 1) fond : dégradé radial (précalcul du facteur par pixel).
  const dxMax = Math.sqrt(cx2(w, h));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.sqrt(dx2(x, y, w, h)) / dxMax;
      const t = Math.min(1, d * 1.15);
      const i = (y * w + x) * 3;
      img[i] = fondCentre[0] + (fondBord[0] - fondCentre[0]) * t;
      img[i + 1] = fondCentre[1] + (fondBord[1] - fondCentre[1]) * t;
      img[i + 2] = fondCentre[2] + (fondBord[2] - fondCentre[2]) * t;
    }
  }
  // 2) arêtes : lignes à alpha (épaisseur par distances).
  for (const { a, b, alpha, epais } of aretes) {
    const pas = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    const n = Math.max(1, Math.round(pas));
    for (let i = 0; i <= n; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / n;
      const y = a[1] + ((b[1] - a[1]) * i) / n;
      remplirDisque(img, w, h, x, y, epais, coulArete, alpha);
    }
  }
  // 3) halo (anneau du poids moyen appris).
  const cx = w / 2;
  const cy = h / 2;
  for (let a = 0; a < 360 * 2; a++) {
    const ang = (a / (360 * 2)) * Math.PI * 2;
    remplirDisque(img, w, h, cx + halo * Math.cos(ang), cy + halo * Math.sin(ang), 1.0, coulArete, 0.35);
  }
  // 4) nœuds (au-dessus).
  for (const n of noeuds) remplirDisque(img, w, h, n.x, n.y, n.r, n.couleur, n.alpha);
  return img;
}

function dx2(x: number, y: number, w: number, h: number): number {
  const dx = x - w / 2;
  const dy = y - h / 2;
  return dx * dx + dy * dy;
}
function cx2(w: number, h: number): number {
  const dx = w / 2;
  const dy = h / 2;
  return dx * dx + dy * dy;
}

function remplirDisque(
  img: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  coul: [number, number, number],
  alpha: number,
): void {
  const x0 = Math.max(0, Math.floor(x - r - 1));
  const x1 = Math.min(w - 1, Math.ceil(x + r + 1));
  const y0 = Math.max(0, Math.floor(y - r - 1));
  const y1 = Math.min(h - 1, Math.ceil(y + r + 1));
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const d = Math.sqrt((xx - x) ** 2 + (yy - y) ** 2);
      const couverture = Math.max(0, Math.min(1, r + 0.5 - d));
      if (couverture <= 0) continue;
      const i = (yy * w + xx) * 3;
      const a = alpha * couverture;
      img[i] = img[i] * (1 - a) + coul[0] * a;
      img[i + 1] = img[i + 1] * (1 - a) + coul[1] * a;
      img[i + 2] = img[i + 2] * (1 - a) + coul[2] * a;
    }
  }
}

// ── Encodeur PNG (CRC32 + chunks IHDR/IDAT/IEND) ─────────────────────
const TABLE_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const octet of data) c = TABLE_CRC[(c ^ octet) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunkPNG(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Encode un buffer RGB8 en PNG 8 bits (sans filtrage, deflate niveau 6). */
export function encoderPNG(w: number, h: number, rgb: Uint8Array): Buffer {
  const brut = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    brut[y * (w * 3 + 1)] = 0; // filtre None
    Buffer.from(rgb.buffer, y * w * 3, w * 3).copy(brut, y * (w * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // profondeur
  ihdr[9] = 2; // couleur RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunkPNG("IHDR", ihdr),
    chunkPNG("IDAT", deflateSync(brut, { level: 6 })),
    chunkPNG("IEND", Buffer.alloc(0)),
  ]);
}

/** Composition gen3 → PNG prêt à écrire. Déterministe (prompt, snapshot, frame). */
export function composerPNGGen3(prompt: string, snapshot: NeuralSnapshot, opts: OptionsScene): Buffer {
  const scene = construireScene(prompt, snapshot, opts);
  return encoderPNG(opts.width, opts.height, rasteriser(scene));
}
