/**
 * TEST DE ROBUSTESSE 4 — VIDÉO : storyboard scénique (SMIL) et animation v1.
 *
 * gen3 reçoit des demandes vidéo et MESURE :
 *   T4.1 vidéo scénique : scène reconnue → SMIL valide et animé
 *   T4.2 multi-scènes : « puis » déclenche le découpage en storyboard
 *   T4.3 déterminisme bit-à-bit du rendu
 *   T4.4 durées bornées et honnêtes (clamp 2..60 s)
 *   T4.5 sujet animé porté par le storyboard (méta honnête)
 *   T4.6 gatling : entrées pathologiques sans crash
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { capturerSnapshot } from "@/lib/neural/generation/snapshot";
import { genererVideoNeural } from "@/lib/neural/generation/video-engine";
import { genererVideoScene } from "@/lib/neural/generation/video-storyboard";
import { analyserScene, analyserScenesMultiples } from "@/lib/neural/generation/scene-spec";
import { lexiqueMultimodal } from "@/lib/neural/generation/lexique-serveur";

const OUT_DIR = "var/robustesse/test4";

/** Le SVG contient-il de vraies animations SMIL ? */
function compterAnimations(svg: string): number {
  return (svg.match(/<animate/g) ?? []).length;
}

describe("TEST 4 — vidéo", () => {
  it("T4.1 vidéo scénique : SMIL valide et animé", () => {
    const { reseau } = getNeuralRuntime();
    const prompt = "un voilier traverse l'océan au coucher du soleil";
    const snapshot = capturerSnapshot(reseau, prompt);
    const scenes = [analyserScene(prompt, lexiqueMultimodal())];
    const rendu = genererVideoScene(prompt, 8, snapshot, scenes);
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, "T4.1-voilier.svg"), rendu.svg);
    const verdict = {
      octets: rendu.svg.length,
      duree: rendu.dureeSecondes,
      animations: compterAnimations(rendu.svg),
      scenes: rendu.meta.scenes.map((s) => ({ sujet: s.sujet, cadre: s.cadre, moment: s.moment, animations: s.animations })),
    };
    writeFileSync(join(OUT_DIR, "T4.1-verdict.txt"), JSON.stringify(verdict, null, 2));
    expect(rendu.svg.startsWith("<svg")).toBe(true);
    expect(compterAnimations(rendu.svg)).toBeGreaterThan(0);
    expect(verdict.scenes.some((s) => s.cadre === "ocean")).toBe(true);
  });

  it("T4.2 multi-scènes : « puis » découpe en storyboard", () => {
    const { reseau } = getNeuralRuntime();
    const prompt =
      "un chat dort sur un canapé, puis un oiseau s'envole dans le ciel, puis la pluie tombe sur la ville";
    const snapshot = capturerSnapshot(reseau, prompt);
    const scenes = analyserScenesMultiples(prompt, lexiqueMultimodal());
    const rendu = genererVideoScene(prompt, 9, snapshot, scenes);
    writeFileSync(join(OUT_DIR, "T4.2-storyboard.svg"), rendu.svg);
    const nbScenes = rendu.meta.scenes.length;
    writeFileSync(
      join(OUT_DIR, "T4.2-verdict.txt"),
      JSON.stringify({ nbScenes, scenes: rendu.meta.scenes }, null, 2),
    );
    expect(nbScenes).toBeGreaterThan(1);
    expect(nbScenes).toBeLessThanOrEqual(4);
  });

  it("T4.3 déterminisme bit-à-bit", () => {
    const { reseau } = getNeuralRuntime();
    const prompt = "une montagne enneigée sous la lune";
    const a = genererVideoScene(prompt, 6, capturerSnapshot(reseau, prompt), analyserScenesMultiples(prompt, lexiqueMultimodal()));
    const b = genererVideoScene(prompt, 6, capturerSnapshot(reseau, prompt), analyserScenesMultiples(prompt, lexiqueMultimodal()));
    const identique = a.svg === b.svg;
    writeFileSync(join(OUT_DIR, "T4.3-determinisme.txt"), `identique=${identique} octets=${a.svg.length}`);
    expect(identique).toBe(true);
  });

  it("T4.4 durées bornées (clamp 2..60)", () => {
    const { reseau } = getNeuralRuntime();
    const prompt = "un phare dans la tempête";
    const snapshot = capturerSnapshot(reseau, prompt);
    const court = genererVideoNeural(prompt, 0, snapshot);
    const long = genererVideoNeural(prompt, 500, snapshot);
    writeFileSync(
      join(OUT_DIR, "T4.4-durees.txt"),
      `0s → ${court.dureeSecondes}s | 500s → ${long.dureeSecondes}s`,
    );
    expect(court.dureeSecondes).toBeGreaterThanOrEqual(2);
    expect(long.dureeSecondes).toBeLessThanOrEqual(60);
  });

  it("T4.5 sujet animé porté par le storyboard", () => {
    const { reseau } = getNeuralRuntime();
    const prompt = "un renard roux dans une forêt de brume";
    const snapshot = capturerSnapshot(reseau, prompt);
    const scenes = [analyserScene(prompt, lexiqueMultimodal())];
    const rendu = genererVideoScene(prompt, 6, snapshot, scenes);
    expect(scenes[0]?.sujet?.type).toBe("renard");
    expect(scenes[0]?.cadre).toBe("foret");
    expect(compterAnimations(rendu.svg)).toBeGreaterThan(0);
    writeFileSync(join(OUT_DIR, "T4.5-renard.svg"), rendu.svg);
    writeFileSync(join(OUT_DIR, "T4.5-verdict.txt"), `sujet=${scenes[0]?.sujet?.type} cadre=${scenes[0]?.cadre} animations=${compterAnimations(rendu.svg)} octets=${rendu.svg.length}`);
  });

  it("T4.6 gatling : entrées pathologiques sans crash", () => {
    mkdirSync(OUT_DIR, { recursive: true });
    const cas = ["", "   ", "🎬🎬", "vo".repeat(1500), "xyzzy flux"];
    const lignes: string[] = [];
    const { reseau } = getNeuralRuntime();
    for (const [i, prompt] of cas.entries()) {
      const effectif = prompt.trim().length === 0 ? `séquence ${i}` : prompt;
      const snapshot = capturerSnapshot(reseau, effectif);
      const rendu = genererVideoNeural(effectif, 4, snapshot);
      lignes.push(`cas ${i} (${JSON.stringify(prompt.slice(0, 15))}) → ${rendu.svg.length} octets, ${compterAnimations(rendu.svg)} animations`);
      expect(rendu.svg.length).toBeGreaterThan(200);
      expect(compterAnimations(rendu.svg)).toBeGreaterThan(0);
    }
    writeFileSync(join(OUT_DIR, "T4.6-gatling.txt"), lignes.join("\n"));
  });
});
