import { describe, expect, it, vi } from "vitest";
import { ecrirePngPhotoreal } from "./fournisseur-photoreal";
import { avecReessaisPhotoreal, verifierPngPhotoreal } from "./retry-photoreal";

function png512(): Buffer {
  return ecrirePngPhotoreal(512, 512, Buffer.alloc(512 * 512 * 3, 128));
}

describe("retry-photoreal", () => {
  it("retente une erreur transitoire puis livre un PNG RGB réellement décodable", async () => {
    const operation = vi.fn()
      .mockRejectedValueOnce(new Error("temporarily unavailable"))
      .mockResolvedValueOnce(png512());
    const result = await avecReessaisPhotoreal(operation, { baseDelayMs: 0 });
    expect(result).toEqual(png512());
    expect(operation).toHaveBeenCalledTimes(2);
    expect(() => verifierPngPhotoreal(result)).not.toThrow();
  });

  it("ne relance pas une erreur de poids ou de configuration", async () => {
    const operation = vi.fn().mockRejectedValue(new Error("poids SD-Turbo absents"));
    await expect(avecReessaisPhotoreal(operation, { maxAttempts: 3, baseDelayMs: 0 })).rejects.toThrow("poids SD-Turbo absents");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("rejette un PNG dont les dimensions ne correspondent pas au contrat", () => {
    const image = ecrirePngPhotoreal(256, 512, Buffer.alloc(256 * 512 * 3, 128));
    expect(() => verifierPngPhotoreal(image)).toThrow("dimensions 256×512");
  });

  it("rejette le faux PNG de 24 octets sans IDAT ni IEND", () => {
    const fake = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(fake);
    fake.write("IHDR", 12, "ascii");
    fake.writeUInt32BE(512, 16);
    fake.writeUInt32BE(512, 20);
    expect(() => verifierPngPhotoreal(fake)).toThrow("GEN3_PHOTOREAL_INVALID_PNG");
  });

  it("rejette un PNG dont le CRC est altéré", () => {
    const image = png512();
    image[image.length - 1] ^= 0xff;
    expect(() => verifierPngPhotoreal(image)).toThrow("CRC incorrect");
  });

  it("relance une génération qui retourne un PNG invalide puis accepte le PNG valide", async () => {
    const invalide = ecrirePngPhotoreal(256, 512, Buffer.alloc(256 * 512 * 3, 128));
    const operation = vi.fn().mockResolvedValueOnce(invalide).mockResolvedValueOnce(png512());
    const result = await avecReessaisPhotoreal(operation, { baseDelayMs: 0 });
    expect(() => verifierPngPhotoreal(result)).not.toThrow();
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("limite les tentatives à trois même si une valeur supérieure est configurée", async () => {
    const operation = vi.fn().mockRejectedValue(new Error("timeout"));
    await expect(avecReessaisPhotoreal(operation, { maxAttempts: 20, baseDelayMs: 0 })).rejects.toThrow("timeout");
    expect(operation).toHaveBeenCalledTimes(3);
  });
});
