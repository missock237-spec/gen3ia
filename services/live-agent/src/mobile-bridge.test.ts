/**
 * Tests du pont mobile ADB — spawn SANS réel adb (mocké), PNG de synthèse
 * pour le décodeur, mapping des actions (tap/swipe/text/keyevent).
 */
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SpawnCall = { file: string; args: string[] };

const spawns: SpawnCall[] = [];
let reponseParCommande: (call: SpawnCall) => { stdout?: Buffer; stderr?: string; code?: number; erreur?: Error } = () => ({ stdout: Buffer.alloc(0), code: 0 });

vi.mock("node:child_process", () => {
  return {
    spawn: vi.fn((file: string, args: string[]) => {
      spawns.push({ file, args });
      const ecouteurs: Record<string, Array<(...a: unknown[]) => void>> = {};
      const enfant = {
        stdout: { on: (_e: string, cb: (c: Buffer) => void) => {
          const reponse = reponseParCommande({ file, args });
          if (reponse.stdout?.length) cb(reponse.stdout);
        } },
        stderr: { on: (_e: string, cb: (c: Buffer) => void) => {
          const reponse = reponseParCommande({ file, args });
          if (reponse.stderr) cb(Buffer.from(reponse.stderr));
        } },
        on: (e: string, cb: (...a: unknown[]) => void) => {
          (ecouteurs[e] ??= []).push(cb);
          if (e === "close") setTimeout(() => cb(reponseParCommande({ file, args }).code ?? 0), 0);
          return enfant;
        },
        kill: () => {},
      };
      return enfant;
    }),
  };
});

import { decoderPng, executerActionMobile, listerAppareils, type EtatMobile } from "./mobile-bridge.js";

function etatTest(): EtatMobile {
  return { serie: "emu-5554", dernierX: null, dernierY: null, width: 1080, height: 2400 };
}

/** PNG de synthèse : RGBA 8 bits, filtre donné, pixels connus. */
function pngSynthese(width: number, height: number, filtre: number): Buffer {
  const crcTable = (() => {
    const table: number[] = [];
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();
  const crc32 = (donnees: Buffer) => {
    let c = 0xffffffff;
    for (const octet of donnees) c = crcTable[(c ^ octet) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const morceau = (type: string, data: Buffer) => {
    const longueur = Buffer.alloc(4);
    longueur.writeUInt32BE(data.length);
    const corps = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(corps));
    return Buffer.concat([longueur, corps, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // profondeur
  ihdr[9] = 6; // RGBA
  // Lignes : filtre puis RGBA connu (dégradé stable).
  const lignes: number[] = [];
  for (let y = 0; y < height; y += 1) {
    lignes.push(filtre);
    for (let x = 0; x < width; x += 1) {
      const brut = { r: (x * 3) % 256, g: (y * 5) % 256, b: 128, a: 255 };
      if (filtre === 0) lignes.push(brut.r, brut.g, brut.b, brut.a);
      else if (filtre === 1) {
        // Sub conforme : soustraction du pixel BRUT précédent (canal par canal).
        const precR = x > 0 ? ((x - 1) * 3) % 256 : 0;
        const precG = x > 0 ? ((y * 5) % 256) : 0;
        const precB = x > 0 ? 128 : 0;
        lignes.push((brut.r - precR + 256) % 256, (brut.g - precG + 256) % 256, (brut.b - precB + 256) % 256, brut.a);
      }
      else if (filtre === 2) {
        // Up : diff avec la ligne précédente (ici ligne 0 = zéros) — simplifié pour height=2.
        const precedent = y > 0 ? { r: (x * 3) % 256, g: (y - 1) * 5 % 256, b: 128 } : { r: 0, g: 0, b: 0 };
        lignes.push((brut.r - precedent.r + 256) % 256, (brut.g - precedent.g + 256) % 256, (brut.b - precedent.b + 256) % 256, brut.a);
      }
    }
  }
  const idat = deflateSync(Buffer.from(lignes));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    morceau("IHDR", ihdr),
    morceau("IDAT", idat),
    morceau("IEND", Buffer.alloc(0)),
  ]);
}

beforeEach(() => {
  spawns.length = 0;
  reponseParCommande = () => ({ stdout: Buffer.alloc(0), code: 0 });
});
afterEach(() => vi.restoreAllMocks());

describe("listerAppareils", () => {
  it("retient uniquement les appareils autorisés (state=device)", async () => {
    reponseParCommande = ({ args }) =>
      args.includes("devices")
        ? { stdout: Buffer.from("* daemon started\nList of devices attached\nemu-5554\tdevice usb:123 product:x\nSERIE-BAD\toffline\n012345\tunauthorized\n") }
        : { stdout: Buffer.alloc(0), code: 0 };
    const appareils = await listerAppareils();
    expect(appareils).toEqual(["emu-5554"]);
    expect(spawns[0].file).toBe("adb");
  });
});

describe("decoderPng", () => {
  it("décode un PNG RGBA sans filtre", () => {
    const png = pngSynthese(3, 2, 0);
    const image = decoderPng(png);
    expect(image.width).toBe(3);
    expect(image.height).toBe(2);
    expect(image.rgba[0]).toBe(0); // x=0 → (0*3)%256
    expect(image.rgba[4]).toBe(3); // x=1 → 3
    expect(image.rgba[5]).toBe(0); // y=0 → (0*5)%256
    expect(image.rgba[3]).toBe(255);
  });

  it("décode un PNG avec filtre Sub (1)", () => {
    const png = pngSynthese(4, 1, 1);
    const image = decoderPng(png);
    expect(image.width).toBe(4);
    expect(image.rgba[0]).toBe(0);
    expect(image.rgba[4]).toBe(3);
    expect(image.rgba[8]).toBe(6);
  });

  it("décode un PNG avec filtre Up (2)", () => {
    const png = pngSynthese(2, 2, 2);
    const image = decoderPng(png);
    expect(image.rgba[8]).toBe(0); // ligne 1, x=0 : r = 0*3 %256 après diff ligne 0 (0)
    expect(image.rgba[9]).toBe(5); // ligne 1, x=0 : g = 1*5
  });

  it("refuse un PNG invalide", () => {
    expect(() => decoderPng(Buffer.from("pas un png"))).toThrow(/PNG invalide/);
  });
});

describe("executerActionMobile", () => {
  it("tap : envoie input tap aux coordonnées explicites", async () => {
    const etat = etatTest();
    await executerActionMobile(etat, { type: "mouse.click", x: 540, y: 1200 });
    const call = spawns[0];
    expect(call.args).toEqual(["-s", "emu-5554", "shell", "input", "tap", "540", "1200"]);
  });

  it("tap : réutilise la dernière position du move", async () => {
    const etat = etatTest();
    await executerActionMobile(etat, { type: "mouse.move", x: 300, y: 500 });
    await executerActionMobile(etat, { type: "mouse.click" });
    expect(spawns[0].args.slice(-2)).toEqual(["300", "500"]);
  });

  it("tap sans position connue : erreur explicite", async () => {
    await expect(executerActionMobile(etatTest(), { type: "mouse.click" })).rejects.toThrow(/coordonnée/i);
  });

  it("hors écran : refus", async () => {
    await expect(executerActionMobile(etatTest(), { type: "mouse.click", x: 5000, y: 100 })).rejects.toThrow(/hors écran/);
  });

  it("drag : input swipe avec durée bornée", async () => {
    await executerActionMobile(etatTest(), { type: "mouse.drag", fromX: 100, fromY: 200, toX: 800, toY: 2000, durationMs: 10 });
    expect(spawns[0].args.slice(-5)).toEqual(["100", "200", "800", "2000", "80"]);
  });

  it("scroll down : swipe inverse du doigt", async () => {
    const etat = etatTest();
    await executerActionMobile(etat, { type: "mouse.scroll", direction: "down", amount: 2 });
    const sw = spawns[0].args.slice(spawns[0].args.indexOf("swipe") + 1);
    const de = sw.slice(0, 2);
    const vers = sw.slice(2, 4);
    expect(de[0]).toBe("540"); // centre X
    expect(Number(de[1])).toBeGreaterThan(Number(vers[1])); // doigt part plus bas
  });

  it("keyboard.type : espace → %s, apostrophe échappée", async () => {
    await executerActionMobile(etatTest(), { type: "keyboard.type", text: "bonjour gen3 l'agent" });
    const texte = spawns[0].args[spawns[0].args.length - 1];
    expect(texte).toContain("%s");
    expect(texte).toContain("\\'");
  });

  it("keyboard.key : Enter → keyevent 66 ; touche inconnue → erreur", async () => {
    await executerActionMobile(etatTest(), { type: "keyboard.key", key: "Enter" });
    expect(spawns[0].args.slice(-1)).toEqual(["66"]);
    await expect(executerActionMobile(etatTest(), { type: "keyboard.key", key: "F13" })).rejects.toThrow(/non disponible/);
  });

  it("combo : touche sans keycode → erreur explicite après la première", async () => {
    await expect(executerActionMobile(etatTest(), { type: "keyboard.combo", keys: ["Control", "S"] })).rejects.toThrow(/non disponible/);
    // Control envoyé (keyevent 129), S stoppe la séquence (lettres sans keycode Android générique).
    expect(spawns).toHaveLength(1);
    expect(spawns[0].args[spawns[0].args.length - 1]).toBe("129");
  });

  it("file.read/write : refus net sur Android", async () => {
    await expect(executerActionMobile(etatTest(), { type: "file.read", path: "/tmp/x" })).rejects.toThrow(/indisponible/);
  });

  it("wait : respecte le plafond", async () => {
    const debut = Date.now();
    await executerActionMobile(etatTest(), { type: "wait", ms: 60 });
    expect(Date.now() - debut).toBeGreaterThanOrEqual(55);
  });
});
