/**
 * ENCODEUR PNG PUR — module PUR (uniquement node:zlib, aucune dépendance
 * externe, aucun appel réseau).
 *
 * Implémentation manuelle du format PNG :
 *   - signature + chunks IHDR / IDAT / IEND,
 *   - CRC32 (polynôme IEEE 0xEDB88320) implémenté à la main avec table
 *     précalculée,
 *   - compression zlib via deflateSync (module intégré de Node),
 *   - filtre de ligne type 2 (Up) : chaque ligne est différenciée de la
 *     précédente — très efficace sur les images naturelles à dégradés
 *     verticaux (ciels, plans d'eau), coût O(1) par pixel.
 *
 * Convention du dépôt : noms et commentaires en français, TypeScript
 * strict, `any` interdit.
 */

import { deflateSync } from "node:zlib";

/* ------------------------------------------------------------------ */
/* CRC32                                                               */
/* ------------------------------------------------------------------ */

/** Table CRC32 précalculée une fois au chargement du module. */
const TABLE_CRC: Int32Array = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

/** CRC32 d'une plage d'octets [debut, fin) — valeur non signée 32 bits. */
function crc32(donnees: Uint8Array, debut: number, fin: number): number {
  let c = 0xffffffff;
  for (let i = debut; i < fin; i++) {
    c = TABLE_CRC[(c ^ donnees[i]) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/* ------------------------------------------------------------------ */
/* Écriture de chunks                                                  */
/* ------------------------------------------------------------------ */

/** Signature PNG (octets magiques). */
const SIGNATURE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Construit un chunk PNG complet : longueur | type | données | CRC. */
function chunkPng(type: string, donnees: Buffer): Buffer {
  const tamponType = Buffer.from(type, "ascii");
  const corps = Buffer.concat([tamponType, donnees]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corps, 0, corps.length), 0);
  const longueur = Buffer.alloc(4);
  longueur.writeUInt32BE(donnees.length, 0);
  return Buffer.concat([longueur, corps, crc]);
}

/* ------------------------------------------------------------------ */
/* Encodeur                                                            */
/* ------------------------------------------------------------------ */

/**
 * Encode un bitmap RGB 8 bits (entrelacé, 3 octets par pixel) en PNG.
 * AUCUNE validation coûteuse : la longueur attendue est
 * `largeur * hauteur * 3` — le fichier produit reste valide si l'appelant
 * respecte le contrat (documenté ici, vérifié par assertion légère).
 *
 * @param pixels  RGB entrelacé, ligne du haut vers le bas, gauche à droite.
 * @param largeur largeur en pixels (> 0)
 * @param hauteur hauteur en pixels (> 0)
 * @returns Buffer PNG complet prêt à écrire sur disque.
 */
export function encoderPng(
  pixels: Uint8Array,
  largeur: number,
  hauteur: number,
): Buffer {
  const attendu = largeur * hauteur * 3;
  if (largeur <= 0 || hauteur <= 0) {
    throw new Error(`encoderPng : dimensions invalides ${largeur}x${hauteur}`);
  }
  if (pixels.length < attendu) {
    throw new Error(
      `encoderPng : tampon trop court (${pixels.length} < ${attendu})`,
    );
  }

  /* IHDR : largeur, hauteur, profondeur 8 bits, type 2 (RGB), deflate,
   * filtre par ligne (nous choisissons Up), pas d'entrelacement. */
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largeur, 0);
  ihdr.writeUInt32BE(hauteur, 4);
  ihdr[8] = 8; // profondeur : 8 bits par canal
  ihdr[9] = 2; // type couleur : 2 = RGB (vraie couleur)
  ihdr[10] = 0; // compression : deflate
  ihdr[11] = 0; // méthode de filtre : par ligne (notre choix)
  ihdr[12] = 0; // entrelacement : aucun

  /* Données filtrées — filtre type 2 (Up) : octet de filtre + ligne
   * différenciée par rapport à la ligne précédente. La première ligne
   * (précédent = zéro) est l'identité, ce qui reste un choix PNG valide. */
  const stride = largeur * 3;
  const brut = new Uint8Array(hauteur * (1 + stride));
  for (let y = 0; y < hauteur; y++) {
    const oLigne = y * (1 + stride);
    brut[oLigne] = 2; // filtre Up
    const oPix = y * stride;
    if (y === 0) {
      for (let i = 0; i < stride; i++) {
        brut[oLigne + 1 + i] = pixels[i];
      }
    } else {
      const oPrec = oPix - stride;
      for (let i = 0; i < stride; i++) {
        brut[oLigne + 1 + i] = (pixels[oPix + i] - pixels[oPrec + i]) & 0xff;
      }
    }
  }

  const idat = deflateSync(brut, { level: 6 });
  return Buffer.concat([
    SIGNATURE_PNG,
    chunkPng("IHDR", ihdr),
    chunkPng("IDAT", idat),
    chunkPng("IEND", Buffer.alloc(0)),
  ]);
}
