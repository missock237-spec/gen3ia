/**
 * TESTS DE LA TRANSCRIPTION VOCALE LOCALE (audit 2026-12 — P0 ASR).
 * Les médias de test sont RÉELS : un WAV PCM 16 bits mono construit octet
 * par octet (le format réel de l'effecteur audio du cerveau). Le
 * transcriveur Whisper est INJECTÉ (aucun réseau, aucun modèle en test) —
 * seuls le décodage WAV honnête, le rééchantillonnage et les refus sont
 * testés réellement.
 */

import { describe, expect, it } from "vitest";

import { decoderWavPcm16, reechantillonner16kHz, transcrireAudioWav, type TranscripteurWhisper } from "./transcription-voix";

/** Construit un WAV PCM 16 bits mono RÉEL (même fabrique que LOT 6). */
function wavMono(sinusHz: number, dureeS = 0.2, sampleRate = 8_000, amplitude = 20_000): Buffer {
  const nbEch = Math.floor(dureeS * sampleRate);
  const tailleData = nbEch * 2;
  const buffer = Buffer.alloc(44 + tailleData);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + tailleData, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(tailleData, 40);
  for (let i = 0; i < nbEch; i++) {
    const t = i / sampleRate;
    const v = Math.round(amplitude * Math.sin(2 * Math.PI * sinusHz * t));
    buffer.writeInt16LE(v, 44 + i * 2);
  }
  return buffer;
}

describe("Audit 2026-12 — TRANSCRIPTION VOCALE (décodage honnête)", () => {
  it("un WAV PCM 16 bits réel est décodé : nombre d'échantillons et sampleRate exacts", () => {
    const wav = wavMono(440, 0.25, 8_000);
    const decode = decoderWavPcm16(wav);
    expect(decode.sampleRate).toBe(8_000);
    expect(decode.echantillons.length).toBe(2_000);
    // Normalisation [-1..1] : amplitude 20 000 / 32 768 ≈ 0.61.
    const max = Math.max(...decode.echantillons.slice(0, 100));
    expect(max).toBeGreaterThan(0.5);
    expect(max).toBeLessThanOrEqual(1);
  });

  it("un non-WAV est refusé honnêtement (jamais de fausse transcription)", () => {
    expect(() => decoderWavPcm16(Buffer.from("ceci n'est pas un wav"))).toThrow(/refus honnête/);
  });

  it("un WAV non PCM 16 bits est refusé honnêtement", () => {
    const wav = wavMono(440);
    wav.writeUInt16LE(8, 34); // 8 bits
    expect(() => decoderWavPcm16(wav)).toThrow(/non pris en charge/);
  });

  it("un sampleRate invalide est refusé honnêtement", () => {
    const wav = wavMono(440);
    wav.writeUInt32LE(0, 24);
    expect(() => decoderWavPcm16(wav)).toThrow(/sampleRate/);
  });
});

describe("Audit 2026-12 — TRANSCRIPTION VOCALE (rééchantillonnage 16 kHz)", () => {
  it("8 kHz → 16 kHz double la longueur (interpolation linéaire)", () => {
    const source = new Float32Array([0, 0.5, 1, 0.5, 0, -0.5, -1, -0.5]);
    const sortie = reechantillonner16kHz(source, 8_000);
    expect(sortie.length).toBe(16);
    // Pas de dérive : la sortie reste bornée dans [-1..1].
    for (const v of sortie) {
      expect(v).toBeLessThanOrEqual(1);
      expect(v).toBeGreaterThanOrEqual(-1);
    }
  });

  it("16 kHz → 16 kHz est l'identité (aucune copie inutile)", () => {
    const source = new Float32Array([0.1, 0.2, 0.3]);
    expect(reechantillonner16kHz(source, 16_000)).toBe(source);
  });

  it("48 kHz → 16 kHz réduit d'un facteur 3 avec bornes respectées", () => {
    const source = new Float32Array(48);
    source.fill(0.75);
    const sortie = reechantillonner16kHz(source, 48_000);
    expect(sortie.length).toBe(16);
    for (const v of sortie) expect(v).toBeCloseTo(0.75, 5);
  });
});

describe("Audit 2026-12 — TRANSCRIPTION VOCALE (pipeline Whisper local, injecté)", () => {
  it("transcrit un WAV réel via un transcriveur injecté et déclare le rééchantillonnage", async () => {
    const recus: Array<{ longueur: number; langue: string | null; modele: string }> = [];
    const faux: TranscripteurWhisper = async (audio, options) => {
      recus.push({ longueur: audio.length, langue: options.langue, modele: options.modele });
      return { texte: "Bonjour le monde", langueDetectee: "fr" };
    };
    const resultat = await transcrireAudioWav(wavMono(220, 0.5, 8_000), { langue: "fr", transcripteur: faux });
    expect(resultat.comprise).toBe(true);
    expect(resultat.moteur).toBe("whisper-local-onnx");
    expect(resultat.texte).toBe("Bonjour le monde");
    expect(resultat.dureeSecondes).toBeCloseTo(0.5, 2);
    expect(resultat.sampleRateSource).toBe(8_000);
    expect(resultat.reechantillonnage).toBe("16kHz-linéaire");
    expect(resultat.tronque).toBe(false);
    // Le signal a bien été rééchantillonné avant l'appel : 0,5 s × 16 kHz.
    expect(recus[0]?.longueur).toBe(8_000);
    expect(recus[0]?.langue).toBe("fr");
  });

  it("« auto » passe null au modèle (la langue n'est jamais inventée)", async () => {
    let langueRecue: string | null = "jamais-appelé";
    const faux: TranscripteurWhisper = async (_audio, options) => {
      langueRecue = options.langue;
      return { texte: "" };
    };
    await transcrireAudioWav(wavMono(220), { langue: "auto", transcripteur: faux });
    expect(langueRecue).toBeNull();
  });

  it("un enregistrement au-delà du plafond est TRONQUÉ et le tronquage DÉCLARÉ", async () => {
    const recus: number[] = [];
    const faux: TranscripteurWhisper = async (audio) => {
      recus.push(audio.length);
      return { texte: "début" };
    };
    const resultat = await transcrireAudioWav(wavMono(220, 2, 16_000), { dureeMaxSecondes: 1, transcripteur: faux });
    expect(resultat.tronque).toBe(true);
    expect(resultat.dureeSecondes).toBe(1);
    // 1 s × 16 kHz = 16 000 échantillons transmis (et pas 32 000).
    expect(recus[0]).toBe(16_000);
  });

  it("un non-WAV produit un refus honnête AVANT tout appel au modèle", async () => {
    let appele = false;
    const faux: TranscripteurWhisper = async () => {
      appele = true;
      return { texte: "" };
    };
    await expect(transcrireAudioWav(Buffer.from("pas un wav"), { transcripteur: faux })).rejects.toThrow(/refus honnête/);
    expect(appele).toBe(false);
  });
});

describe("Audit 2026-12 — surface de transcription", () => {
  it("déclare le moteur, le modèle et le format accepté", async () => {
    const { surfaceTranscription } = await import("./transcription-voix");
    const surface = surfaceTranscription();
    expect(surface.moteur).toBe("whisper-local-onnx");
    expect(surface.modele).toBe("Xenova/whisper-base");
    expect(surface.formatsAcceptes).toEqual(["wav-pcm16-mono"]);
  });
});
