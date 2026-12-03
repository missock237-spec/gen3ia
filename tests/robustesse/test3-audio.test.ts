/**
 * TEST DE ROBUSTESSE 3 — AUDIO : synthèse de sons, musique et intention TTS.
 *
 * gen3 reçoit des demandes audio et MESURE :
 *   T3.1 intention audio correcte (voix / son / musique reconnus)
 *   T3.2 WAV scénique valide : échantillonnage, durée, énergie non nulle
 *   T3.3 sons distincts (pluie, mer, feu) → nappes différentes
 *   T3.4 musique : nappe non muette
 *   T3.5 gatling d'entrées difficiles : aucun crash, toujours un WAV
 *   T3.6 scène sonore : sons et chants d'oiseaux reconnus
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { capturerSnapshot } from "@/lib/neural/generation/snapshot";
import { genererAudioNeural } from "@/lib/neural/generation/audio-engine";
import { genererAudioScene, sceneSonore } from "@/lib/neural/generation/audio-composition";
import { analyserScene } from "@/lib/neural/generation/scene-spec";
import { lexiqueMultimodal } from "@/lib/neural/generation/lexique-serveur";
import { analyserIntentionAudio } from "@/lib/neural/audio-intention";

const OUT_DIR = "var/robustesse/test3";

interface MetaWav {
  echantillonnage: number;
  canaux: number;
  dureeSec: number;
  octets: number;
}

/** Parse l'en-tête WAV (PCM 16 bits mono) : sample rate + durée. */
function analyserWav(wav: Buffer): MetaWav {
  const canaux = wav.readUInt16LE(22);
  const echantillonnage = wav.readUInt32LE(24);
  const tailleDonnees = wav.readUInt32LE(40);
  const dureeSec = tailleDonnees / (echantillonnage * canaux * 2);
  return { echantillonnage, canaux, dureeSec, octets: wav.length };
}

/** Énergie RMS du signal (nappe muette = défaillance de synthèse). */
function rms(wav: Buffer): number {
  let somme = 0;
  let n = 0;
  for (let i = 44; i + 1 < wav.length; i += 2) {
    const echantillon = wav.readInt16LE(i);
    somme += echantillon * echantillon;
    n++;
  }
  return n === 0 ? 0 : Math.sqrt(somme / n);
}

/** Chemin de synthèse IDENTIQUE à media-service (scène sonore → v2, sinon v1). */
function synthetiser(prompt: string, duree = 6, frequence = 22050) {
  const { reseau } = getNeuralRuntime();
  const snapshot = capturerSnapshot(reseau, prompt);
  const scene = analyserScene(prompt, lexiqueMultimodal());
  const scenic = sceneSonore(scene);
  const rendu = scenic
    ? genererAudioScene(prompt, duree, frequence, snapshot, scene)
    : genererAudioNeural(prompt, duree, frequence, snapshot);
  return { rendu, moteur: scenic ? "v2-scene" : "v1-nappe", scene };
}

describe("TEST 3 — audio", () => {
  it("T3.1 intention audio correcte", () => {
    const cas: Array<[string, string]> = [
      ["Dis bonjour à tout le monde en voix off", "voix"],
      ["fais une voix grave qui raconte une histoire", "voix"],
      ["génère le son de la pluie qui tombe", "son"],
      ["bruits de mer et de vagues", "son"],
      ["un morceau de musique épique", "musique"],
    ];
    const lignes: string[] = [];
    for (const [prompt, attendu] of cas) {
      const intention = analyserIntentionAudio(prompt);
      const ok = intention.nature === attendu;
      lignes.push(`"${prompt}" → nature=${intention.nature} attendu=${attendu} OK=${ok}`);
      expect(ok).toBe(true);
    }
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, "T3.1-intention.txt"), lignes.join("\n"));
  });

  it("T3.2 WAV scénique valide (pluie)", () => {
    const { rendu, moteur } = synthetiser("son de pluie battante", 5);
    const meta = analyserWav(rendu.wav);
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, "T3.2-pluie.wav"), rendu.wav);
    writeFileSync(
      join(OUT_DIR, "T3.2-verdict.txt"),
      JSON.stringify({ moteur, meta, rms: Number(rms(rendu.wav).toFixed(1)) }, null, 2),
    );
    expect(meta.echantillonnage).toBeGreaterThan(8000);
    expect(meta.dureeSec).toBeGreaterThan(1);
    expect(rms(rendu.wav)).toBeGreaterThan(10);
  });

  it("T3.3 sons distincts (pluie, mer, feu) → nappes différentes", () => {
    const sons = [
      "son de pluie battante",
      "bruits de vagues de la mer",
      "crépitement du feu de cheminée",
    ];
    const lignes: string[] = [];
    const signatures: number[] = [];
    mkdirSync(OUT_DIR, { recursive: true });
    sons.forEach((s, i) => {
      const { rendu, moteur } = synthetiser(s, 5);
      const meta = analyserWav(rendu.wav);
      const energie = Number(rms(rendu.wav).toFixed(1));
      signatures.push(energie);
      lignes.push(`"${s}" → moteur=${moteur} ${meta.dureeSec.toFixed(1)}s @${meta.echantillonnage}Hz rms=${energie}`);
      writeFileSync(join(OUT_DIR, `T3.3-son${i}.wav`), rendu.wav);
      expect(rms(rendu.wav)).toBeGreaterThan(10);
    });
    const distinctes = new Set(signatures).size >= 2;
    lignes.push(`nappes distinctes=${distinctes}`);
    expect(distinctes).toBe(true);
    writeFileSync(join(OUT_DIR, "T3.3-sons.txt"), lignes.join("\n"));
  });

  it("T3.4 musique : nappe non muette", () => {
    const { rendu } = synthetiser("une mélodie musicale joyeuse et épique", 6);
    const meta = analyserWav(rendu.wav);
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, "T3.4-musique.wav"), rendu.wav);
    writeFileSync(
      join(OUT_DIR, "T3.4-verdict.txt"),
      JSON.stringify({ ...meta, rms: Number(rms(rendu.wav).toFixed(1)) }, null, 2),
    );
    expect(rms(rendu.wav)).toBeGreaterThan(10);
    expect(meta.dureeSec).toBeGreaterThan(1);
  });

  it("T3.5 gatling d'entrées difficiles : aucun crash, toujours un WAV", () => {
    mkdirSync(OUT_DIR, { recursive: true });
    const cas: Array<[string, number]> = [
      ["", 0],
      ["   ", 1],
      ["🎵🎵🎵", 2],
      ["x".repeat(2000), 3],
      ["voix", 4],
      ["!!?", 5],
    ];
    const lignes: string[] = [];
    for (const [entree, i] of cas) {
      const prompt = entree.trim().length === 0 ? `nappe neuronale ${i}` : entree;
      const { rendu } = synthetiser(prompt, 2);
      const meta = analyserWav(rendu.wav);
      lignes.push(
        `cas ${i} (${JSON.stringify(entree.slice(0, 20))}) → ${meta.octets} octets rms=${rms(rendu.wav).toFixed(1)}`,
      );
      expect(meta.octets).toBeGreaterThan(44);
    }
    writeFileSync(join(OUT_DIR, "T3.5-gatling.txt"), lignes.join("\n"));
  });

  it("T3.6 scène sonore : sons et chants d'oiseaux reconnus", () => {
    const cas: Array<[string, boolean]> = [
      ["son de pluie battante", true],
      ["bruits de vagues de la mer", true],
      ["feu de cheminée crépitant", true],
      ["chant d'oiseaux du matin", true],
      ["nappe neuronale abstraite", false],
    ];
    const lignes: string[] = [];
    for (const [prompt, attendu] of cas) {
      const scene = analyserScene(prompt, lexiqueMultimodal());
      const scenic = sceneSonore(scene);
      lignes.push(`"${prompt}" → sceneSonore=${scenic} attendu=${attendu} sons=[${scene.sons.join(",")}]`);
      expect(scenic).toBe(attendu);
    }
    writeFileSync(join(OUT_DIR, "T3.6-scene-sonore.txt"), lignes.join("\n"));
  });
});
