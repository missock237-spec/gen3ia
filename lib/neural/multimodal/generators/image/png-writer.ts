/**
 * GEN3-VISION — ÉCRIVAIN PNG RÉEL (plan §3.2, secours structurel conservé).
 *
 * PNG valide : signature, IHDR, IDAT (zlib deflate), IEND, CRC32.
 * Utilisé par le générateur natif pour émettre l'artefact final et par
 * le pipeline vidéo pour les frames.
 */

import { deflateSync } from "node:zlib";

/** CRC-32 (table précalculée). */
const TABLE_CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(donnees: Uint8Array): number {
  let c = 0xffffffff;
  for (const octet of donnees) c = TABLE_CRC[(c ^ octet) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function bloc(type: string, donnees: Uint8Array): Uint8Array {
  const taille = new Uint8Array(4);
  new DataView(taille.buffer).setUint32(0, donnees.length);
  const typeOctets = new Uint8Array([...type].map((c) => c.charCodeAt(0)));
  const corps = new Uint8Array(type.length + donnees.length);
  corps.set(typeOctets);
  corps.set(donnees, type.length);
  const crc = new Uint8Array(4);
  new DataView(crc.buffer).setUint32(0, crc32(corps));
  const total = new Uint8Array(taille.length + corps.length + crc.length);
  total.set(taille); total.set(corps, 4); total.set(crc, 4 + corps.length);
  return total;
}

/** Encode une image RGB ([0,1] ou [0,255]) en PNG (8 bits, couleur 2). */
export function ecrirePng(pixels: readonly number[], largeur: number, hauteur: number): Buffer {
  const brut = Buffer.alloc(hauteur * (1 + largeur * 3));
  let p = 0;
  for (let y = 0; y < hauteur; y++) {
    brut[p++] = 0; // filtre None
    for (let x = 0; x < largeur; x++) {
      for (let c = 0; c < 3; c++) {
        const v = pixels[(y * largeur + x) * 3 + c] ?? 0;
        brut[p++] = Math.max(0, Math.min(255, Math.round(v <= 1 ? v * 255 : v)));
      }
    }
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const vue = new DataView(ihdr.buffer);
  vue.setUint32(0, largeur); vue.setUint32(4, hauteur);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = deflateSync(brut, { level: 6 });
  return Buffer.concat([signature, bloc("IHDR", ihdr), bloc("IDAT", new Uint8Array(idat)), bloc("IEND", new Uint8Array(0))]);
}

/** Decodeur minimal de la SIGNATURE uniquement (vérification d'artefact). */
export function estPngValide(buffer: Buffer): boolean {
  const attendu = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return attendu.every((octet, i) => buffer[i] === octet) && buffer.includes(Buffer.from("IEND"));
}
