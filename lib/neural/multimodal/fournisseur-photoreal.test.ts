import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ecrirePngPhotoreal,
  floatVersHalf,
  halfVersFloat,
  modelesPhotorealPresents,
  rngGaussien,
  traduirePromptFrEn,
  verifierDisponibilitePhotoreal,
  FournisseurPhotorealLocal,
} from "./fournisseur-photoreal";

const dirsTmp: string[] = [];
function dirModeles(): string {
  const d = mkdtempSync(path.join(tmpdir(), "photoreal-test-"));
  dirsTmp.push(d);
  process.env.GEN3_MODELES_PHOTOREAL = d;
  return d;
}
afterEach(() => {
  for (const d of dirsTmp) rmSync(d, { recursive: true, force: true });
  dirsTmp.length = 0;
  delete process.env.GEN3_MODELES_PHOTOREAL;
  delete process.env.GEN3_PHOTOREAL;
  delete process.env.GEN3_PHOTOREAL_UNET;
});

describe("traduirePromptFrEn", () => {
  it("traduit le sujet FR en EN (lexique)", () => {
    const t = traduirePromptFrEn("un homme souriant dans une rue");
    expect(t).toContain("man");
    expect(t).toContain("smiling");
    expect(t).toContain("street");
    expect(t).not.toMatch(/\b(un|une|le|la)\b/);
  });
  it("ajoute le suffixe qualité photographique", () => {
    expect(traduirePromptFrEn("un chat")).toContain("photograph, realistic photo");
  });
  it("reste borné (380 caractères max)", () => {
    expect(traduirePromptFrEn("arbre ".repeat(200)).length).toBeLessThanOrEqual(380);
  });
  it("les mots inconnus passent tels quels", () => {
    expect(traduirePromptFrEn("zyxwv")).toContain("zyxwv");
  });
});

describe("half ↔ float", () => {
  it("aller-retour fidèle sur valeurs normales", () => {
    const vals = new Float32Array([0, 1, -1, 0.5, 3.14159, 14.6146, -0.0031, 1024]);
    const retour = halfVersFloat(floatVersHalf(vals));
    for (let i = 0; i < vals.length; i++) {
      expect(Math.abs(retour[i] - vals[i])).toBeLessThanOrEqual(Math.abs(vals[i]) * 1e-3 + 1e-6);
    }
  });
  it("gère les cas spéciaux (0, infini)", () => {
    expect(halfVersFloat(floatVersHalf(new Float32Array([0])))[0]).toBe(0);
    const inf = halfVersFloat(floatVersHalf(new Float32Array([Infinity])));
    expect(inf[0]).toBe(Infinity);
    expect(floatVersHalf(new Float32Array([-Infinity]))[0] & 0x8000).toBe(0x8000);
  });
});

describe("rngGaussien", () => {
  it("déterministe pour une même graine", () => {
    const a = rngGaussien(42), b = rngGaussien(42);
    for (let i = 0; i < 10; i++) expect(a()).toBe(b());
  });
  it("varie entre graines différentes", () => {
    const a = rngGaussien(1), b = rngGaussien(2);
    const seqA = [a(), a(), a()], seqB = [b(), b(), b()];
    expect(seqA).not.toEqual(seqB);
  });
});

describe("ecrirePngPhotoreal", () => {
  it("produit un PNG valide (signature, IHDR, IEND)", () => {
    const L = 8;
    const png = ecrirePngPhotoreal(L, L, Buffer.alloc(L * L * 3, 128));
    expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(png.readUInt32BE(16)).toBe(L); // largeur IHDR
    expect(png.readUInt32BE(20)).toBe(L); // hauteur IHDR
    expect(png.readUInt32BE(png.length - 12)).toBe(0); // longueur IEND = 0
    expect(png.subarray(png.length - 8, png.length - 4).toString("ascii")).toBe("IEND");
    expect(png.readUInt32BE(png.length - 4)).toBe(0xae426082); // CRC normatif de IEND
    expect(png.length).toBeGreaterThan(0);
  });
});

describe("modelesPhotorealPresents", () => {
  const TOUCHES = ["unet_fp16.onnx", "vae_fp32.onnx", "tokenizer/tokenizer.json", "scheduler/scheduler_config.json"];
  function remplir(base: string): void {
    for (const f of TOUCHES) {
      mkdirSync(path.dirname(path.join(base, f)), { recursive: true });
      writeFileSync(path.join(base, f), "x");
    }
  }
  it("false quand le dossier est vide", () => {
    dirModeles();
    expect(modelesPhotorealPresents()).toBe(false);
  });
  it("accepte clip_q8.onnx seul", () => {
    const d = dirModeles();
    remplir(d);
    writeFileSync(path.join(d, "clip_q8.onnx"), "q8");
    expect(modelesPhotorealPresents()).toBe(true);
  });
  it("accepte clip_fp32.onnx + .onnx.data (données externes)", () => {
    const d = dirModeles();
    remplir(d);
    writeFileSync(path.join(d, "clip_fp32.onnx"), "graph");
    writeFileSync(path.join(d, "clip_fp32.onnx.data"), "poids");
    expect(modelesPhotorealPresents()).toBe(true);
  });
  it("accepte clip_fp16.onnx + .onnx.data (repli export fp16)", () => {
    const d = dirModeles();
    remplir(d);
    writeFileSync(path.join(d, "clip_fp16.onnx"), "graph");
    writeFileSync(path.join(d, "clip_fp16.onnx.data"), "poids");
    expect(modelesPhotorealPresents()).toBe(true);
  });
  it("accepte clip_fp32.onnx SEUL (conversion réelle : poids intégrés, sans .data — artefact VPS 2026-12-13)", () => {
    const d = dirModeles();
    remplir(d);
    writeFileSync(path.join(d, "clip_fp32.onnx"), "graph");
    expect(modelesPhotorealPresents()).toBe(true);
  });
  it("refuse clip_fp16.onnx sans son .data (format fp16 = données externes)", () => {
    const d = dirModeles();
    remplir(d);
    rmSync(path.join(d, "clip_fp32.onnx"), { force: true });
    writeFileSync(path.join(d, "clip_fp16.onnx"), "graph");
    expect(modelesPhotorealPresents()).toBe(false);
  });
  it("refuse si un fichier requis est vide ou absent", () => {
    const d = dirModeles();
    remplir(d);
    writeFileSync(path.join(d, "clip_q8.onnx"), "q8");
    writeFileSync(path.join(d, "unet_fp16.onnx"), ""); // vide
    expect(modelesPhotorealPresents()).toBe(false);
    rmSync(path.join(d, "unet_fp16.onnx"));
    expect(modelesPhotorealPresents()).toBe(false);
  });
});

 
describe("verifierDisponibilitePhotoreal", () => {
  it("exige l'export fp32 (sémantique main : défaut actif, garde par poids sur disque)", async () => {
    delete process.env.GEN3_PHOTOREAL;
    await expect(verifierDisponibilitePhotoreal()).resolves.toEqual({
      ok: false,
      raison: "Le mode CPU strict exige GEN3_PHOTOREAL_UNET=unet_fp32.onnx.",
    });
  });
  it("refuse le mode strict si les poids ne sont pas présents", async () => {
    process.env.GEN3_PHOTOREAL = "1";
    process.env.GEN3_PHOTOREAL_UNET = "unet_fp32.onnx";
    process.env.GEN3_MODELES_PHOTOREAL = mkdtempSync(path.join(tmpdir(), "photoreal-empty-"));
    dirsTmp.push(process.env.GEN3_MODELES_PHOTOREAL);
    await expect(verifierDisponibilitePhotoreal()).resolves.toEqual({
      ok: false,
      raison: "Les poids SD-Turbo/ONNX requis sont absents ou incomplets.",
    });
  });
});

describe("manifest UNet exporté", () => {
  function remplirBundleFp32(base: string): void {
    for (const fichier of [
      "clip_q8.onnx",
      "unet_fp32.onnx",
      "vae_fp32.onnx",
      "tokenizer/tokenizer.json",
      "scheduler/scheduler_config.json",
    ]) {
      mkdirSync(path.dirname(path.join(base, fichier)), { recursive: true });
      writeFileSync(path.join(base, fichier), "x");
    }
  }

  it("accepte un hash SHA-256 correct pour le UNet FP32 CPU", async () => {
    const d = dirModeles();
    remplirBundleFp32(d);
    process.env.GEN3_PHOTOREAL = "1";
    process.env.GEN3_PHOTOREAL_UNET = "unet_fp32.onnx";
    writeFileSync(path.join(d, "model_manifest.json"), JSON.stringify({
      file: "unet_fp32.onnx",
      sha256: "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881",
    }));
    await expect(verifierDisponibilitePhotoreal()).resolves.toEqual({ ok: true });
  });

  it("refuse un hash qui ne correspond pas au UNet FP32", async () => {
    const d = dirModeles();
    remplirBundleFp32(d);
    process.env.GEN3_PHOTOREAL = "1";
    process.env.GEN3_PHOTOREAL_UNET = "unet_fp32.onnx";
    writeFileSync(path.join(d, "model_manifest.json"), JSON.stringify({
      file: "unet_fp32.onnx",
      sha256: "0000000000000000000000000000000000000000000000000000000000000000",
    }));
    await expect(verifierDisponibilitePhotoreal()).resolves.toMatchObject({
      ok: false,
      raison: "L'empreinte SHA-256 du modèle UNet ne correspond pas au manifeste.",
    });
  });

  it("refuse les anciens UNet FP16 dans le mode strict CPU", async () => {
    process.env.GEN3_PHOTOREAL = "1";
    process.env.GEN3_PHOTOREAL_UNET = "unet_fp16.onnx";
    await expect(verifierDisponibilitePhotoreal()).resolves.toMatchObject({
      ok: false,
      raison: "Le mode CPU strict exige GEN3_PHOTOREAL_UNET=unet_fp32.onnx.",
    });
  });
});

describe("FournisseurPhotorealLocal metadata", () => {
  it("exposes its native output size and local realism label", () => {
    const fournisseur = new FournisseurPhotorealLocal();
    expect(fournisseur.largeur).toBe(512);
    expect(fournisseur.hauteur).toBe(512);
    expect(fournisseur.niveauRealisme).toBe("photoréaliste-local");
  });
});
