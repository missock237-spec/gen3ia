/**
 * Réessais bornés pour le moteur photoréaliste CPU.
 *
 * Les réessais servent uniquement aux erreurs transitoires. Les erreurs de
 * configuration, de poids, de licence ou de mémoire ne sont pas relancées.
 * Le contrôle PNG valide le conteneur et le flux RGB décodé, PAS le photoréalisme.
 */
import { inflateSync } from "node:zlib";

export interface OptionsReessaiPhotoreal {
  maxAttempts?: number;
  baseDelayMs?: number;
  wait?: (ms: number) => Promise<void>;
}

const attendre = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function messageErreur(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function estTransitoire(error: unknown): boolean {
  const message = messageErreur(error).toLowerCase();
  if (/out of memory|oom|allocation failed|insufficient memory|poids.*absent|manifest|sha-?256|configuration|tokenizer/.test(message)) {
    return false;
  }
  return /timeout|timed out|temporarily unavailable|resource busy|eagain|eintr|connection reset|socket hang up|temporarily interrupted/.test(message);
}

const SIGNATURE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TABLE_CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buffer) c = TABLE_CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Vérifie le PNG RGB 8 bits réellement émis par le fournisseur : chunks,
 * CRC, ordre IHDR/IDAT/IEND, flux zlib décodable et taille des pixels.
 * Cela prouve l'intégrité du fichier, jamais son réalisme visuel.
 */
export function verifierPngPhotoreal(buffer: Buffer): void {
  const invalide = (raison: string): never => {
    throw new Error(`GEN3_PHOTOREAL_INVALID_PNG: ${raison}`);
  };
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE_PNG)) {
    invalide("signature PNG invalide.");
  }

  let offset = 8;
  let vuIhdr = false;
  let vuIdat = false;
  let vuIend = false;
  let idatTermine = false;
  let largeur = 0;
  let hauteur = 0;
  const idat: Buffer[] = [];

  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) invalide("chunk tronqué.");
    const longueur = buffer.readUInt32BE(offset);
    const fin = offset + 12 + longueur;
    if (fin > buffer.length) invalide("données de chunk tronquées.");
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const donnees = buffer.subarray(offset + 8, offset + 8 + longueur);
    const crcLu = buffer.readUInt32BE(offset + 8 + longueur);
    const crcCalcule = crc32(buffer.subarray(offset + 4, offset + 8 + longueur));
    if (crcLu !== crcCalcule) invalide(`CRC incorrect pour ${type}.`);

    if (!vuIhdr) {
      if (type !== "IHDR" || longueur !== 13) invalide("IHDR absent ou invalide.");
      largeur = donnees.readUInt32BE(0);
      hauteur = donnees.readUInt32BE(4);
      if (largeur !== 512 || hauteur !== 512) invalide(`dimensions ${largeur}×${hauteur}, 512×512 attendues.`);
      if (donnees[8] !== 8 || donnees[9] !== 2 || donnees[10] !== 0 || donnees[11] !== 0 || donnees[12] !== 0) {
        invalide("format attendu : RGB 8 bits, compression/filtre standard, sans entrelacement.");
      }
      vuIhdr = true;
    } else if (type === "IHDR") {
      invalide("IHDR dupliqué.");
    }

    if (type === "IDAT") {
      if (idatTermine) invalide("chunks IDAT non contigus.");
      vuIdat = true;
      idat.push(donnees);
    } else if (vuIdat && type !== "IEND") {
      idatTermine = true;
    }

    if (type === "IEND") {
      if (longueur !== 0 || !vuIdat) invalide("IEND invalide ou IDAT absent.");
      vuIend = true;
      offset = fin;
      break;
    }
    offset = fin;
  }

  if (!vuIhdr || !vuIdat || !vuIend || offset !== buffer.length) invalide("structure PNG incomplète ou données après IEND.");
  let pixels: Buffer;
  try {
    pixels = inflateSync(Buffer.concat(idat));
  } catch {
    return invalide("flux image zlib illisible.");
  }
  const tailleAttendue = hauteur * (largeur * 3 + 1);
  if (pixels.length !== tailleAttendue) invalide(`flux décodé de ${pixels.length} octets, ${tailleAttendue} attendus.`);
  for (let y = 0; y < hauteur; y++) {
    if (pixels[y * (largeur * 3 + 1)] > 4) invalide(`filtre PNG invalide à la ligne ${y}.`);
  }
}

export async function avecReessaisPhotoreal(
  operation: () => Promise<Buffer>,
  options: OptionsReessaiPhotoreal = {},
): Promise<Buffer> {
  const maxAttempts = Math.max(1, Math.min(3, Math.floor(options.maxAttempts ?? 2)));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 350);
  const wait = options.wait ?? attendre;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let image: Buffer;
    try {
      image = await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !estTransitoire(error)) throw error;
      await wait(baseDelayMs * attempt);
      continue;
    }

    try {
      verifierPngPhotoreal(image);
      return image;
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts) throw error;
      // Une sortie PNG invalide peut être régénérée, même sans erreur réseau.
      await wait(baseDelayMs * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(messageErreur(lastError));
}
