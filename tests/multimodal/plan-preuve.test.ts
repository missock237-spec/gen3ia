/**
 * PREUVE DU PLAN D'AMÉLIORATION (audit PDF) — Phase 2/3/4 intégrées et
 * exécutées en conditions réelles :
 *   1. VIDÉO 10 s 16:9 AVEC SON : homme mangeant du poulet, « Je suis au
 *      restaurant » (storyboard → keyframes → Ken Burns → voix → mixage).
 *   2. IMAGE : ours polaire dans la neige (scene-spec → photoréalisme).
 *   3. IMAGE + SON : lion qui rugit dans la savane (scene-spec + DSP
 *      multi-pistes rugissement).
 *   4. VOIX LOCALE kokoro-82M (preuve du moteur vocal natif du plan).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { genererVideoStoryboard } from "@/lib/multimodal/video-storyboard";
import { professeurImage } from "@/lib/neural/professeur-media";
import { extraireSpec, compilerPromptPhoto } from "@/lib/multimodal/scene-spec";
import { genererWavMultiPistes, specRugissement } from "@/lib/multimodal/dsp";
import { genererVoix } from "@/lib/multimodal/voix-kokoro";

const DIR = join(process.cwd(), "var", "multimodal");
const persister = (nom: string, data: Buffer | Uint8Array): number => {
  writeFileSync(join(DIR, nom), data);
  return data.length;
};

it("VIDÉO 10 s 16:9 avec son — homme mange du poulet, « Je suis au restaurant »", { timeout: 480_000 }, async () => {
  const œuvre = await genererVideoStoryboard({
    demande: "Un homme qui mange du poulet au restaurant",
    texteVoix: "Je suis au restaurant, et je mange un délicieux poulet rôti.",
    ambiance: "restaurant",
    traceId: "plan-restaurant",
  });
  const octets = persister("video-plan-restaurant.mp4", œuvre.mp4);
  console.log("VIDÉO:", JSON.stringify({ octets, secondes: œuvre.seconds, dims: `${œuvre.largeur}×${œuvre.hauteur}`, moteur: œuvre.moteur, etapes: œuvre.etapes }));
  expect(œuvre.seconds).toBeCloseTo(10, 0);          // 10 s demandées
  expect(œuvre.largeur / œuvre.hauteur).toBeCloseTo(16 / 9, 2); // YouTube 16:9
  expect(œuvre.etapes.some((e) => e.includes("mixage"))).toBe(true); // piste son présente
  expect(octets).toBeGreaterThan(100_000);
});

it("IMAGE ours polaire dans la neige — scene-spec → photoréalisme", { timeout: 120_000 }, async () => {
  const spec = extraireSpec("Un ours polaire dans la neige", "16:9");
  const œuvre = await professeurImage({ prompt: compilerPromptPhoto(spec), ratio: "16:9" });
  const octets = persister("image-plan-ours-polaire.jpg", œuvre.buffer);
  console.log("OURS:", JSON.stringify({ octets, mime: œuvre.mime, prompt: compilerPromptPhoto(spec).slice(0, 160) }));
  expect(œuvre.buffer.length).toBeGreaterThan(50_000);
  expect(["image/jpeg", "image/png", "image/webp"]).toContain(œuvre.mime);
});

it("IMAGE lion qui rugit + RUGISSEMENT DSP multi-pistes", { timeout: 120_000 }, async () => {
  const spec = extraireSpec("Un lion qui rugit dans la savane", "16:9");
  const œuvre = await professeurImage({ prompt: compilerPromptPhoto(spec), ratio: "16:9" });
  const octetsImg = persister("image-plan-lion.jpg", œuvre.buffer);
  const rugissement = genererWavMultiPistes(specRugissement());
  const octetsSon = persister("audio-plan-rugissement.wav", rugissement);
  console.log("LION:", JSON.stringify({ img: octetsImg, son: octetsSon, pistesRugissement: specRugissement().pistes.length }));
  expect(œuvre.buffer.length).toBeGreaterThan(50_000);
  expect(octetsSon).toBeGreaterThan(100_000); // 2,2 s × 44100 × 4 octets stéréo
});

it("VOIX LOCALE kokoro-82M (moteur vocal natif du plan)", { timeout: 180_000 }, async () => {
  const voix = await genererVoix({ texte: "Hello, I am gen3, the local neural voice of the system.", langue: "en" });
  const octets = persister("audio-plan-kokoro-local.wav", voix.wav);
  console.log("KOKORO:", JSON.stringify({ moteur: voix.moteur, seconde: voix.seconde.toFixed(2), octets }));
  expect(voix.moteur).toBe("kokoro-local-82M");     // voix 100 % LOCALE
  expect(voix.seconde).toBeGreaterThan(2);
});
