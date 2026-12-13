import { describe, expect, it, vi } from "vitest";
import { avecReessaisPhotoreal, verifierPngPhotoreal } from "./retry-photoreal";

function png512(): Buffer {
  const b = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(512, 16);
  b.writeUInt32BE(512, 20);
  return b;
}

describe("retry-photoreal", () => {
  it("retente une erreur transitoire puis livre un PNG 512×512", async () => {
    const operation = vi.fn()
      .mockRejectedValueOnce(new Error("temporarily unavailable"))
      .mockResolvedValueOnce(png512());
    const result = await avecReessaisPhotoreal(operation, { baseDelayMs: 0 });
    expect(result).toEqual(png512());
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("ne relance pas une erreur de poids ou de configuration", async () => {
    const operation = vi.fn().mockRejectedValue(new Error("poids SD-Turbo absents"));
    await expect(avecReessaisPhotoreal(operation, { maxAttempts: 3, baseDelayMs: 0 })).rejects.toThrow("poids SD-Turbo absents");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("rejette un PNG dont les dimensions ne correspondent pas au contrat", () => {
    const image = png512();
    image.writeUInt32BE(256, 16);
    expect(() => verifierPngPhotoreal(image)).toThrow("dimensions 256×512");
  });

  it("limite les tentatives à trois même si une valeur supérieure est configurée", async () => {
    const operation = vi.fn().mockRejectedValue(new Error("timeout"));
    await expect(avecReessaisPhotoreal(operation, { maxAttempts: 20, baseDelayMs: 0 })).rejects.toThrow("timeout");
    expect(operation).toHaveBeenCalledTimes(3);
  });
});
