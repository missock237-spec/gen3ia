/**
 * Réessais bornés pour le moteur photoréaliste CPU.
 *
 * Les réessais servent uniquement aux erreurs transitoires. Les erreurs de
 * configuration, de poids, de licence ou de mémoire ne sont pas relancées.
 * La validation PNG contrôle l'intégrité du conteneur, PAS le photoréalisme.
 */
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

/** Vérifie signature PNG et dimensions 512×512 attendues par ce runtime. */
export function verifierPngPhotoreal(buffer: Buffer): void {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature) || buffer.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("GEN3_PHOTOREAL_INVALID_PNG: signature ou en-tête PNG invalide.");
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width !== 512 || height !== 512) {
    throw new Error(`GEN3_PHOTOREAL_INVALID_PNG: dimensions ${width}×${height}, 512×512 attendues.`);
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
    try {
      const image = await operation();
      try {
        verifierPngPhotoreal(image);
      } catch (error) {
        lastError = error;
        if (attempt >= maxAttempts) throw error;
        await wait(baseDelayMs * attempt);
        continue;
      }
      return image;
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !estTransitoire(error)) throw error;
      await wait(baseDelayMs * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(messageErreur(lastError));
}
