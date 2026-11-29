/**
 * PRODUCTEUR D'ARTEFACTS GEN3 pour la comparaison à grande échelle
 * (POST-MISSION) : texte (12 questions), image (6 prompts → PNG), audio
 * (3 prompts → WAV). Les artefacts sont écrits dans var/comparaison/ pour
 * que le script d'agrégation (scripts/comparaison-finale.ts) les joigne aux
 * réponses des MODÈLES EXTERNES (z-ai CLI : chat, image, tts) — aucune
 * simulation : chaque octet vient des moteurs réels.
 */

import { expect, it } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { genererVisuelNeuralBrut } from "@/lib/neural/media-service";
import { genererAudioScene } from "@/lib/neural/generation/audio-composition";
import { analyserScene } from "@/lib/neural/generation/scene-spec";
import { capturerSnapshot } from "@/lib/neural/generation/snapshot";

const DOSSIER = join(process.cwd(), "var", "comparaison");

const QUESTIONS_TEXTE = [
  "Qu'est-ce que la photosynthèse ?",
  "Qu'est-ce que le DNS ?",
  "Qu'est-ce que la chlorophylle ?",
  "À quoi sert la cryothérapie ?",
  "Qu'est-ce que la viticulture ?",
  "Qu'est-ce que le compost ?",
  "Qu'est-ce que la photosynthèse au sens large ?",
  "Qu'est-ce qu'un serveur ?",
  "Qu'est-ce que la marée ?",
  "Qu'est-ce que la luminothérapie ?",
  "Qu'est-ce que la pédologie ?",
  "Qu'est-ce que la télépathie numérique ?",
];

const PROMPTS_IMAGE = [
  "Un phare sur une falaise au coucher de soleil",
  "Une forêt sous la pluie",
  "Un désert en plein soleil",
  "Une ville la nuit sous la neige",
  "Un lac de montagne au lever du jour",
  "Une prairie au printemps",
];

const PROMPTS_AUDIO = [
  "bruit des vagues de la mer",
  "pluie sur les feuilles",
  "vent dans les montagnes",
];

it("COMPARAISON — production des artefacts gen3 (texte, image, audio)", { timeout: 300000 }, async () => {
  mkdirSync(join(DOSSIER, "texte"), { recursive: true });
  mkdirSync(join(DOSSIER, "image"), { recursive: true });
  mkdirSync(join(DOSSIER, "audio"), { recursive: true });

  const runtime = getNeuralRuntime();

  // 1. TEXTE — réponses réelles du moteur (orchestrateur en tête).
  const textes: Array<{ question: string; reponse: string; source: string; latenceMs: number }> = [];
  for (const question of QUESTIONS_TEXTE) {
    const debut = performance.now();
    const r = await runtime.engine.generate({ task: "chat", messages: [{ role: "user", content: question }] });
    textes.push({
      question,
      reponse: r.text,
      source: ((r.raw as { langage?: { source?: string } }).langage?.source) ?? "cortex",
      latenceMs: Math.round(performance.now() - debut),
    });
    expect(r.text.length).toBeGreaterThan(0);
  }
  writeFileSync(join(DOSSIER, "texte", "gen3.json"), JSON.stringify({ moteur: "gen3", horodatage: new Date().toISOString(), reponses: textes }, null, 2));

  // 2. IMAGE — PNG réels (moteur neural visuel).
  const images: Array<{ prompt: string; fichier: string; octets: number; largeur: number; hauteur: number; latenceMs: number }> = [];
  for (const prompt of PROMPTS_IMAGE) {
    const debut = performance.now();
    const visuel = await genererVisuelNeuralBrut({ prompt, ratio: "16:9" });
    const nom = `gen3-${images.length}.png`;
    writeFileSync(join(DOSSIER, "image", nom), visuel.image);
    images.push({
      prompt,
      fichier: nom,
      octets: visuel.image.length,
      largeur: visuel.width,
      hauteur: visuel.height,
      latenceMs: Math.round(performance.now() - debut),
    });
    expect(visuel.image.length).toBeGreaterThan(1000);
  }
  writeFileSync(join(DOSSIER, "image", "gen3.json"), JSON.stringify({ moteur: "gen3", horodatage: new Date().toISOString(), images }, null, 2));

  // 3. AUDIO — WAV réels (moteur neural audio, design sonore scénique).
  const audios: Array<{ prompt: string; fichier: string; octets: number; dureeSecondes: number }> = [];
  for (const prompt of PROMPTS_AUDIO) {
    const spec = analyserScene(prompt);
    const snapshot = capturerSnapshot(runtime.reseau, prompt);
    const rendu = genererAudioScene(prompt, 3, 22050, snapshot, spec);
    const nom = `gen3-${audios.length}.wav`;
    writeFileSync(join(DOSSIER, "audio", nom), Buffer.from(rendu.wav));
    audios.push({ prompt, fichier: nom, octets: rendu.wav.byteLength, dureeSecondes: 3 });
  }
  writeFileSync(join(DOSSIER, "audio", "gen3.json"), JSON.stringify({ moteur: "gen3", horodatage: new Date().toISOString(), audios }, null, 2));

  expect(textes).toHaveLength(12);
  expect(images).toHaveLength(6);
  expect(audios).toHaveLength(3);
});
