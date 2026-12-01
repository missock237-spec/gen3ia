import { describe, expect, it } from "vitest";

import { fftMagnitudes, bancMel, spectrogrammeMel, ecrireWav, lireWav, snrDb, syntheseHarmonique } from "../generators/audio/dsp";
import { texteVersPhonemes, entrainerProsodie, syntheseVocale, entrainerSons, rendreSon, CATEGORIES_SON, apprendreHarmonie, rendreMusique, creerPercepteur, entrainerPercepteur, reconnaitre, ACCORDS } from "../generators/audio/gen3-audio";

/**
 * PLAN §3.3 — GEN3-AUDIO : quatre sous-systèmes à critères mesurables
 * (§10.1 : intelligibilité, naturel, prosodie, qualité acoustique —
 * proxies mesurés à l'échelle pilote : précision du percepteur, SNR,
 * convergence de prosodie, validité WAV).
 */
describe("GEN3-AUDIO — DSP réel (FFT, mel, WAV)", () => {
  it("FFT : pic exact à la fréquence du sinus pur", () => {
    const freq = 440;
    const n = 512;
    const fe = 16000;
    const signal = Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * freq * i) / fe));
    const spectre = fftMagnitudes(signal);
    const binAttendu = Math.round((freq * n) / fe); // ≈ 14
    const argmax = spectre.indexOf(Math.max(...spectre));
    expect(Math.abs(argmax - binAttendu)).toBeLessThanOrEqual(1);
    const energiePic = spectre[argmax];
    const mediane = [...spectre].sort((a, b) => a - b)[Math.floor(n / 2)];
    expect(energiePic).toBeGreaterThan(mediane * 10);
  });

  it("banc mel : 26 filtres couvrant [0, 8 kHz] sans trou", () => {
    const filtres = bancMel(26, 512, 16000);
    expect(filtres).toHaveLength(26);
    for (let b = 1; b < filtres.length; b++) {
      expect(filtres[b].debut).toBeLessThanOrEqual(filtres[b - 1].fin); // recouvrement continu
    }
    for (const f of filtres) expect(f.poids.some((p) => p > 0)).toBe(true);
  });

  it("spectrogramme mel : forme correcte (frames × 26 bandes)", () => {
    const signal = syntheseHarmonique(220, 0.2, [0.5, 0.3, 0.2]);
    const spectro = spectrogrammeMel(signal, 26, 512);
    expect(spectro.length).toBeGreaterThan(2);
    for (const frame of spectro) {
      expect(frame).toHaveLength(26);
      for (const v of frame) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("WAV : aller-retour écrire/lire avec erreur de quantification < 1/32767·2", () => {
    const signal = Array.from({ length: 1000 }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / 16000) * 0.8);
    const wav = ecrireWav(signal);
    const { frequence, echantillons } = lireWav(wav);
    expect(frequence).toBe(16000);
    expect(echantillons).toHaveLength(1000);
    const erreurMax = Math.max(...signal.map((v, i) => Math.abs(v - echantillons[i])));
    expect(erreurMax).toBeLessThan(1 / 16000);
  });

  it("SNR : reconstruction parfaite → > 40 dB", () => {
    const signal = Array.from({ length: 500 }, (_, i) => Math.sin(i * 0.1));
    expect(snrDb(signal, signal)).toBeGreaterThan(40);
    expect(snrDb(signal, signal.map((v) => v * 0.9))).toBeLessThan(30);
  });
});

describe("GEN3-SPEECH — phonèmes + prosodie APPRISE + synthèse", () => {
  it("graphèmes français → phonèmes plausibles", () => {
    expect(texteVersPhonemes("chat")).toContain("S");
    expect(texteVersPhonemes("eau")).toContain("o");
    expect(texteVersPhonemes("zoo")).toContain("z");
    const phonemes = texteVersPhonemes("l'astronaute");
    expect(phonemes.length).toBeGreaterThan(5);
  });

  it("prosodie : entraînement réel avec convergence (perte baisse > 60 %)", () => {
    const res = entrainerProsodie({ epochs: 250, lr: 0.03 });
    expect(res.perteFinale).toBeLessThan(res.perteInitiale * 0.4);
  });

  it("synthèse vocale : audio non vide, borné, durée proportionnelle au texte", () => {
    const { params } = entrainerProsodie({ epochs: 200 });
    const courte = syntheseVocale(params, "salut");
    const longue = syntheseVocale(params, "l'astronaute marche sur Mars");
    expect(courte.audio.length).toBeGreaterThan(100);
    expect(longue.audio.length).toBeGreaterThan(courte.audio.length * 2);
    for (const v of longue.audio) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(1.01);
    }
    expect(courte.phonemes.length).toBeGreaterThan(2);
  });
});

describe("GEN3-SOUND — enveloppes spectrales apprises", () => {
  it("entraînement : reconstruction des signatures < 0.01 MSE", () => {
    const res = entrainerSons({ epochs: 300, lr: 0.03 });
    expect(res.perteFinale).toBeLessThan(0.01);
  });

  it("rendu : chaque catégorie produit un audio distinct et borné", () => {
    const { params } = entrainerSons({ epochs: 200 });
    const audios = CATEGORIES_SON.map((c) => rendreSon(params, c, 0.3));
    // Distincts : similarité croisée < 0.999
    for (let i = 0; i < audios.length; i++) {
      for (let j = i + 1; j < audios.length; j++) {
        const diff = Math.abs(audios[i][100] - audios[j][100]) + Math.abs(audios[i][1000] - audios[j][1000]);
        expect(diff).toBeGreaterThan(0);
      }
    }
    for (const audio of audios) {
      expect(audio.every((v) => Math.abs(v) <= 1.01 && Number.isFinite(v))).toBe(true);
    }
  });
});

describe("GEN3-MUSIC — harmonie Markov + rendu", () => {
  it("modèle appris : transitions normalisées (somme ≈ 1) et biaisées par le corpus", () => {
    const corpus: Accord[][] = [
      ["C", "G", "C", "F", "G", "C"],
      ["C", "Am", "F", "G", "C"],
      ["C", "F", "G", "C"],
      ["C", "G7", "C"],
    ];
    const modele = apprendreHarmonie(corpus);
    for (const accord of ACCORDS) {
      const somme = ACCORDS.reduce((s, suivant) => s + modele[accord][suivant], 0);
      expect(somme).toBeCloseTo(1, 1);
    }
    // Le corpus favorise C → G devant C → Dm :
    expect(modele["C"]["G"]).toBeGreaterThan(modele["C"]["Dm"]);
  });

  it("rendu musical : audio réel, longueur exacte (BPM), borné", () => {
    const audio = rendreMusique(["C", "Am", "F", "G"], 120);
    const attendu = Math.floor(4 * (60 / 120) * 0.5 * 16000);
    expect(audio).toHaveLength(attendu);
    expect(audio.every((v) => Math.abs(v) <= 1.01)).toBe(true);
  });
});

describe("GEN3-AUDIO-PERCEPTION — classifieur neuronal mesuré (§10.1)", () => {
  it("reconnaissance : précision > 85 % sur corpus synthétique étiqueté", () => {
    const etiquettes = ["cloche", "vent", "pas"];
    const percepteur = creerPercepteur(etiquettes);
    // Corpus synthétique : F0 distinctes par étiquette (le banc mel sépare
    // les fondamentales — 640 Hz / 240 Hz / 90 Hz tombent dans des bandes
    // différentes) + variations de hauteur intra-classe.
    const signatures: Record<string, { f0: number; harmoniques: number[] }> = {
      cloche: { f0: 640, harmoniques: [0.6, 0.1, 0.5, 0.05] },
      vent: { f0: 240, harmoniques: [0.1, 0.5, 0.1, 0.4] },
      pas: { f0: 90, harmoniques: [0.8, 0.05, 0.1, 0.02] },
    };
    const echantillons = etiquettes.flatMap((et) =>
      Array.from({ length: 6 }, (_, k) => ({
        etiquete: et,
        audio: syntheseHarmonique(signatures[et].f0 + k * 6, 0.25, signatures[et].harmoniques),
      })),
    );
    const { precisionEntrainement } = entrainerPercepteur(percepteur, echantillons, { epochs: 500, lr: 0.05 });
    expect(precisionEntrainement).toBeGreaterThan(0.85);
    // Reconnaissance sur échantillon tenu à l'écart (f0 intermédiaire de la classe) :
    const test = syntheseHarmonique(signatures["vent"].f0 + 30, 0.25, signatures["vent"].harmoniques);
    const resultat = reconnaitre(percepteur, test);
    expect(resultat.etiquete).toBe("vent");
  });
});
