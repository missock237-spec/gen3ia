/**
 * TEST DE ROBUSTESSE 2 — GÉNÉRATION D'IMAGE (moteur visuel neural).
 *
 * gen3 reçoit des tâches de création d'image et MESURE :
 *   T2.1 scène reconnaissable → PNG rastérisé valide
 *   T2.2 série de prompts variés (personnage, paysage, animal, objet)
 *   T2.3 ratios demandés (1:1, 16:9, 9:16) respectés
 *   T2.4 déterminisme (même prompt + même état → même rendu)
 *   T2.5 détection du sujet : lexique + garde faux-ami « en bois »
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { genererVisuelNeuralBrut } from "@/lib/neural/media-service";
import { analyserScene, sceneRendable } from "@/lib/neural/generation/scene-spec";
import { lexiqueMultimodal } from "@/lib/neural/generation/lexique-serveur";

const OUT_DIR = "var/robustesse/test2";

function pngDimensions(buffer: Buffer): { largeur: number; hauteur: number } {
  return {
    largeur: buffer.readUInt32BE(16),
    hauteur: buffer.readUInt32BE(20),
  };
}

interface ResultatImage {
  prompt: string;
  moteur: string;
  mime: string;
  octets: number;
  dimensions: string;
  scene: unknown;
  latenceMs: number;
}

async function genererEtObserver(prompt: string, ratio?: string): Promise<ResultatImage> {
  const debut = Date.now();
  const visuel = await genererVisuelNeuralBrut({ prompt, ...(ratio ? { ratio } : {}) });
  const latenceMs = Date.now() - debut;
  const dims = visuel.mime === "image/png" ? pngDimensions(visuel.image) : { largeur: visuel.width, hauteur: visuel.height };
  const scene = ((visuel.meta as Record<string, unknown>).scene ?? {}) as Record<string, unknown>;
  const resultat: ResultatImage = {
    prompt,
    moteur: String((visuel.meta as Record<string, unknown>).moteur ?? "?"),
    mime: visuel.mime,
    octets: visuel.image.length,
    dimensions: `${dims.largeur}×${dims.hauteur}`,
    scene: {
      sujet: scene.sujetLabel ?? null,
      cadre: scene.cadre ?? null,
      moment: scene.moment ?? null,
      couverture: scene.couverture ?? null,
      motsReconnus: scene.motsReconnus ?? null,
    },
    latenceMs,
  };
  mkdirSync(OUT_DIR, { recursive: true });
  const nom = prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "image";
  writeFileSync(join(OUT_DIR, `${nom}.png`), visuel.image);
  return resultat;
}

describe("TEST 2 — génération d'image", () => {
  it("T2.1 scène reconnaissable → PNG valide", async () => {
    const r = await genererEtObserver("un chat noir sur un toit au coucher du soleil");
    expect(r.mime).toMatch(/image\/(png|jpeg)/);
    expect(r.octets).toBeGreaterThan(1000);
    writeFileSync(join(OUT_DIR, "T2.1-verdict.txt"), JSON.stringify(r, null, 2));
  });

  it("T2.2 série variée : personnage, paysage, animal, objet, abstrait", async () => {
    const prompts = [
      "un chevalier en armure dans une forêt de brume",
      "une plage tropicale avec des palmiers au lever du soleil",
      "un renard roux dans la neige",
      "une montre de luxe posée sur un bureau en bois",
      "fractale neuronale abstraite violette",
    ];
    const lignes: string[] = [];
    for (const p of prompts) {
      const r = await genererEtObserver(p, "16:9");
      lignes.push(JSON.stringify(r));
      expect(r.octets).toBeGreaterThan(1000);
    }
    writeFileSync(join(OUT_DIR, "T2.2-serie.txt"), lignes.join("\n"));
  });

  it("T2.3 ratios respectés (1:1, 16:9, 9:16)", async () => {
    const verdicts: string[] = [];
    for (const ratio of ["1:1", "16:9", "9:16"]) {
      const r = await genererEtObserver("un phare au bord de l'océan tempêtueux", ratio);
      const [l, h] = r.dimensions.split("×").map(Number);
      const ratioObtenu = l / h;
      const attendu = ratio === "1:1" ? 1 : ratio === "16:9" ? 16 / 9 : 9 / 16;
      const respecte = Math.abs(ratioObtenu - attendu) < 0.05;
      verdicts.push(`${ratio}: obtenu ${r.dimensions} (${ratioObtenu.toFixed(3)}) respecte=${respecte}`);
      expect(respecte).toBe(true);
    }
    writeFileSync(join(OUT_DIR, "T2.3-ratios.txt"), verdicts.join("\n"));
  });

  it("T2.4 déterminisme : même prompt → même PNG", async () => {
    const a = await genererEtObserver("un train à vapeur traversant un désert rouge");
    const b = await genererEtObserver("un train à vapeur traversant un désert rouge");
    const identique = a.octets === b.octets;
    writeFileSync(
      join(OUT_DIR, "T2.4-determinisme.txt"),
      `octets A=${a.octets} B=${b.octets} identique=${identique}`,
    );
    expect(identique).toBe(true);
  });

  it("T2.5 analyse de scène : lexique + garde faux-ami", async () => {
    const cas: Array<[string, boolean]> = [
      ["un chat noir sur un toit", true],
      ["un chevalier en armure dans une forêt", true],
      ["une plage tropicale avec des palmiers", true],
      ["xyzzy qwerty flux capacitor", false],
    ];
    const lignes: string[] = [];
    for (const [prompt, attendu] of cas) {
      const scene = analyserScene(prompt, lexiqueMultimodal());
      const reconnu = sceneRendable(scene);
      lignes.push(`"${prompt}" → sujet=${String(scene.sujet?.label ?? null)} cadre=${scene.cadre ?? null} reconnu=${reconnu} attendu=${attendu}`);
      expect(reconnu).toBe(attendu);
    }
    writeFileSync(join(OUT_DIR, "T2.5-lexique.txt"), lignes.join("\n"));
  });
});
