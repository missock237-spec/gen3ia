/**
 * TESTS DE LA COMPRÉHENSION ÉTENDUE (audit 2026-12 — agrégateur 4 niveaux).
 * Les étapes lourdes (OCR, ASR, CLIP) sont INJECTÉES ; les mesures de base
 * portent sur de VRAIS médias (PNG sharp, WAV PCM 16 construit octet par
 * octet, SVG SMIL du générateur natif). Doctrine testée : échec isolé
 * honnête — une étape qui échoue est RAPORTÉE dans `echecs`, les autres
 * niveaux restent disponibles, jamais de résultat partiel présenté comme
 * complet.
 */

import { describe, expect, it } from "vitest";

import { comprendreMedia, surfaceComprehensionEtendue, type LecteurOcr, type ClassifieurClip, type TranscripteurWhisper } from "./comprehension-etendue";

/** Construit un WAV PCM 16 bits mono RÉEL (même fabrique que LOT 6). */
function wavMono(dureeS = 0.2, sampleRate = 8_000): Buffer {
  const nbEch = Math.floor(dureeS * sampleRate);
  const tailleData = nbEch * 2;
  const buffer = Buffer.alloc(44 + tailleData);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + tailleData, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(tailleData, 40);
  for (let i = 0; i < nbEch; i++) {
    const t = i / sampleRate;
    buffer.writeInt16LE(Math.round(15_000 * Math.sin(2 * Math.PI * 220 * t)), 44 + i * 2);
  }
  return buffer;
}

const SMIL_EXAMPLE = `<svg xmlns="http://www.w3.org/2000/svg" dur="3s"><rect width="10" height="10"><animate attributeName="x" dur="3s"/></rect><circle r="5"><animateTransform attributeName="transform" dur="3s"/></circle></svg>`;

const fauxOcr: LecteurOcr = async () => ({ texte: "Facture N° 2026-12\nTOTAL : 9 750 FCFA", confiance: 92.3 });

const fauxClip: ClassifieurClip = async () => [{ label: "an invoice or payment receipt with amounts", score: 0.71 }];

const fauxAsr: TranscripteurWhisper = async () => ({ texte: "Bonjour, rédige-moi le compte rendu de la réunion.", langueDetectee: "fr" });

describe("Audit 2026-12 — COMPRÉHENSION ÉTENDUE (image : 4 niveaux)", () => {
  it("une image réelle est comprise sur TOUS les niveaux (mesures + OCR + sémantique)", async () => {
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 90, height: 60, channels: 3, background: { r: 230, g: 232, b: 236 } } }).png().toBuffer();
    const resultat = await comprendreMedia(png, { mode: "image", injections: { lecteurOcr: fauxOcr, classifieur: fauxClip } });
    expect(resultat.comprise).toBe(true);
    expect(resultat.mode).toBe("image");
    // Niveau 1 — mesures réelles.
    expect(resultat.base.comprise).toBe(true);
    expect("luminanceMoyenne" in resultat.base).toBe(true);
    // Niveau 2 — OCR.
    expect(resultat.ocr?.texte).toContain("Facture N° 2026-12");
    expect(resultat.ocr?.confianceMoyenne).toBe(92.3);
    // Niveau 4 — sémantique.
    expect(resultat.semantique?.etiquettes[0]?.etiquette).toBe("facture ou reçu");
    expect(resultat.semantique?.fiable).toBe(true);
    // Aucun échec.
    expect(resultat.echecs).toEqual([]);
    expect(resultat.leger).toBe(false);
  });

  it("un échec OCR est ISOLÉ et rapporté honnêtement sans casser les autres niveaux", async () => {
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 50, height: 40, channels: 3, background: { r: 10, g: 10, b: 10 } } }).png().toBuffer();
    const ocrCasse: LecteurOcr = async () => {
      throw new Error("worker OCR indisponible (simulation)");
    };
    const resultat = await comprendreMedia(png, { mode: "image", injections: { lecteurOcr: ocrCasse, classifieur: fauxClip } });
    expect(resultat.comprise).toBe(true);
    expect(resultat.ocr).toBeUndefined();
    expect(resultat.semantique?.etiquettes.length).toBe(1);
    expect(resultat.echecs).toEqual([{ etape: "ocr", message: "worker OCR indisponible (simulation)" }]);
  });

  it("le mode léger ne charge AUCUN modèle (mesures seules)", async () => {
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 50, height: 40, channels: 3, background: { r: 200, g: 200, b: 200 } } }).png().toBuffer();
    let appele = false;
    const espion: LecteurOcr = async () => {
      appele = true;
      return { texte: "", confiance: 0 };
    };
    const resultat = await comprendreMedia(png, { mode: "image", leger: true, injections: { lecteurOcr: espion, classifieur: fauxClip } });
    expect(resultat.leger).toBe(true);
    expect(resultat.ocr).toBeUndefined();
    expect(resultat.semantique).toBeUndefined();
    expect(appele).toBe(false);
  });
});

describe("Audit 2026-12 — COMPRÉHENSION ÉTENDUE (audio : mesures + transcription)", () => {
  it("un WAV réel est compris ET transcrit (ASR injecté)", async () => {
    const resultat = await comprendreMedia(wavMono(0.4), { mode: "audio", injections: { transcripteur: fauxAsr } });
    expect(resultat.comprise).toBe(true);
    expect(resultat.mode).toBe("audio");
    expect(resultat.base.comprise).toBe(true);
    // Base audio : classe réelle du sinus (tonal).
    expect("classe" in resultat.base && (resultat.base as { classe: string }).classe).toBe("tonal");
    expect(resultat.transcription?.texte).toContain("compte rendu");
    expect(resultat.transcription?.moteur).toBe("whisper-local-onnx");
    expect(resultat.echecs).toEqual([]);
  });

  it("un échec ASR est isolé : les mesures audio restent disponibles", async () => {
    const asrCasse: TranscripteurWhisper = async () => {
      throw new Error("modèle Whisper absent du cache (simulation)");
    };
    const resultat = await comprendreMedia(wavMono(0.1), { mode: "audio", injections: { transcripteur: asrCasse } });
    expect(resultat.comprise).toBe(true);
    expect(resultat.transcription).toBeUndefined();
    expect(resultat.echecs).toEqual([{ etape: "transcription", message: "modèle Whisper absent du cache (simulation)" }]);
    expect(resultat.base.comprise).toBe(true);
  });

  it("un non-WAV produit un refus honnête SANS appel au modèle", async () => {
    let appele = false;
    const espion: TranscripteurWhisper = async () => {
      appele = true;
      return { texte: "" };
    };
    // Doctrine : un échec du niveau de base (média illisible) rejette —
    // JAMAIS de résultat partiel présenté comme complet.
    await expect(comprendreMedia(Buffer.from("ceci n'est pas un wav"), { mode: "audio", injections: { transcripteur: espion } })).rejects.toThrow(/refus honnête/);
    expect(appele).toBe(false);
  });
});

describe("Audit 2026-12 — COMPRÉHENSION ÉTENDUE (vidéo native SMIL)", () => {
  it("une animation SMIL du cerveau est comprise (mesures seules — doctrine LOT 6)", async () => {
    const resultat = await comprendreMedia(Buffer.from(SMIL_EXAMPLE), { mode: "video" });
    expect(resultat.comprise).toBe(true);
    expect(resultat.mode).toBe("video");
    expect(resultat.base.comprise).toBe(true);
    expect(resultat.ocr).toBeUndefined();
    expect(resultat.transcription).toBeUndefined();
    expect(resultat.semantique).toBeUndefined();
    expect(resultat.echecs).toEqual([]);
  });

  it("un conteneur exogène (mp4) est refusé honnêtement AVANT tout niveau lourd", async () => {
    let appele = false;
    const espion: LecteurOcr = async () => {
      appele = true;
      return { texte: "", confiance: 0 };
    };
    // Doctrine LOT 6 : pas de décodeur local pour mp4 → refus honnête,
    // jamais de fausse analyse (aucun niveau lourd n'est même sollicité).
    await expect(comprendreMedia(Buffer.from("faux mp4"), { mode: "video", injections: { lecteurOcr: espion } })).rejects.toThrow(/refus honnête/);
    expect(appele).toBe(false);
  });
});

describe("Audit 2026-12 — surface de compréhension étendue", () => {
  it("déclare 4 niveaux, 3 modes et 3 étapes isolables", () => {
    const surface = surfaceComprehensionEtendue();
    expect(surface.niveaux).toBe(4);
    expect(surface.modes).toEqual(["image", "audio", "video"]);
    expect(surface.etapesIsolables).toEqual(["ocr", "transcription", "semantique"]);
  });
});
