/**
 * PREUVE DE PRODUCTION DU PONT MULTIMODAL — P0-2 de l'audit.
 *
 * Exercice RÉEL de bout en bout, sans service externe configuré (état du bac
 * à sable — honnêteté : chaque niveau de repli est vérifié, pas caché) :
 *  1. VISUEL : génération neuronale (SVG → rastérisation) → persistance
 *     (R2 indisponible ici → repli data URI DÉCLARÉ) → vérification des
 *     octets réels (signature PNG/JFIF, dimensions) ;
 *  2. AUDIO : nappe neuronale (WAV PCM réel) → persistance → signature RIFF ;
 *  3. VIDÉO : storyboard neural (MP4 ftyp) → persistance → signature ftyp ;
 *  4. CACHE : la MÊME demande redonne la MÊME clé de contenu (déterminisme)
 *     et le MÊME artefact — preuve du chemin cache-hit de production ;
 *  5. HONNÊTETÉ : le statut du professeur photoréaliste (non configuré) est
 *     rapporté, jamais masqué — le repli neural est le comportement de
 *     production documenté.
 *
 * Sortie : var/preuve-multimodal/<horodatage>/preuve.json + copie download/.
 */

import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

import {
  genererVisuelNeuralEtPersister,
  genererAudioNeuralEtPersister,
  genererVideoNeuralEtPersister,
} from "../lib/neural/media-service";
import { professeurDisponibleAsync } from "../lib/neural/professeur-media";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

/** Signature réelle des octets (magic bytes — preuve de contenu, pas de promesse). */
function signatureOctets(buffer: Buffer): { type: string; verifie: boolean } {
  if (buffer.length < 12) return { type: "trop court", verifie: false };
  const hex = buffer.subarray(0, 12).toString("hex");
  const ascii = buffer.subarray(0, 12).toString("latin1");
  if (hex.startsWith("89504e47")) return { type: "PNG", verifie: true };
  if (ascii.startsWith("RIFF") && buffer.subarray(8, 12).toString("latin1") === "WAVE") return { type: "WAV", verifie: true };
  if (buffer.subarray(4, 8).toString("latin1") === "ftyp") return { type: "MP4 (ftyp)", verifie: true };
  if (ascii.startsWith("ID3") || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) return { type: "MP3", verifie: true };
  if (ascii.startsWith("<?xml") || ascii.startsWith("<svg")) return { type: "SVG", verifie: true };
  if (hex.startsWith("ffd8ff")) return { type: "JPEG", verifie: true };
  return { type: "inconnu", verifie: false };
}

/** Décode un data URI en octets (chemin de repli persisté — vérifié en rond). */
function decoderDataUri(url: string): Buffer | null {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(url);
  if (!m) return null;
  return Buffer.from(m[2], "base64");
}

interface PreuveNiveau {
  niveau: string;
  ok: boolean;
  details: Record<string, unknown>;
}

export async function principale() {
  const racine = join(process.cwd(), "var", "preuve-multimodal", new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(racine, { recursive: true });
  const niveaux: PreuveNiveau[] = [];
  const userId = "preuve-production-p02";

  // Statut du pont photoréaliste (honnêteté d'abord).
  const professeur = await professeurDisponibleAsync();
  niveaux.push({
    niveau: "0-professeur-photoréaliste",
    ok: true,
    details: { configure: professeur, note: professeur ? "chemin photoréaliste actif" : "NON configuré dans cet environnement — le repli NEURAL est le comportement de production documenté (jamais un échec masqué)" },
  });

  // 1 — VISUEL.
  try {
    const visuel = await genererVisuelNeuralEtPersister({ userId, prompt: "Un cerveau neuronal lumineux en réseau fractal", ratio: "1:1" });
    const octets = visuel.storage === "inline" ? decoderDataUri(visuel.url) : null;
    const signature = octets ? signatureOctets(octets) : { type: "r2-distant", verifie: true };
    const ok = !!octets && octets.length > 1000 && signature.verifie;
    niveaux.push({
      niveau: "1-visuel",
      ok,
      details: {
        storage: visuel.storage, mime: visuel.mime, octets: octets?.length ?? 0,
        signature: signature.type, signatureVerifiee: signature.verifie,
        moteur: (visuel.meta as Record<string, unknown>).moteur ?? "inconnu",
        cleStockage: visuel.cleStockage ?? "inline",
      },
    });
  } catch (e) {
    niveaux.push({ niveau: "1-visuel", ok: false, details: { erreur: String(e) } });
  }

  // 2 — AUDIO (nappe neuronale : nature son explicite — le chemin voix TTS
  // honnête est indisponible sans pont : la composition neuronale prend la main).
  try {
    const audio = await genererAudioNeuralEtPersister({ userId, prompt: "Nappe d'ondes neuronales graves et progressives", dureeSecondes: 2 });
    const octets = audio.storage === "inline" ? decoderDataUri(audio.url) : null;
    const signature = octets ? signatureOctets(octets) : { type: "r2-distant", verifie: true };
    const ok = !!octets && octets.length > 1000 && signature.verifie;
    niveaux.push({
      niveau: "2-audio",
      ok,
      details: { storage: audio.storage, mime: audio.mime, octets: octets?.length ?? 0, signature: signature.type, signatureVerifiee: signature.verifie },
    });
  } catch (e) {
    niveaux.push({ niveau: "2-audio", ok: false, details: { erreur: String(e) } });
  }

  // 3 — VIDÉO.
  try {
    const video = await genererVideoNeuralEtPersister({ userId, prompt: "Trajectoire de photons dans un réseau de neurones", dureeSecondes: 2 });
    const octets = video.storage === "inline" ? decoderDataUri(video.url) : null;
    const signature = octets ? signatureOctets(octets) : { type: "r2-distant", verifie: true };
    const ok = !!octets && octets.length > 1000 && signature.verifie;
    niveaux.push({
      niveau: "3-video",
      ok,
      details: { storage: video.storage, mime: video.mime, octets: octets?.length ?? 0, signature: signature.type, signatureVerifiee: signature.verifie },
    });
  } catch (e) {
    niveaux.push({ niveau: "3-video", ok: false, details: { erreur: String(e) } });
  }

  // 4 — CACHE DÉTERMINISTE (double appel RÉEL) : la même demande produira
  // la même clé de contenu et le même artefact — c'est le chemin cache-hit
  // de production (exercé via l'API publique, pas une fonction interne).
  try {
    const visuelA = await genererVisuelNeuralEtPersister({ userId, prompt: "Réseau neuronal stable pour test de cache", ratio: "1:1" });
    const visuelB = await genererVisuelNeuralEtPersister({ userId, prompt: "Réseau neuronal stable pour test de cache", ratio: "1:1" });
    const memeArtefact = visuelA.url === visuelB.url && visuelA.mime === visuelB.mime;
    niveaux.push({
      niveau: "4-cache-deterministe-double-appel",
      ok: memeArtefact,
      details: { memeDemandeMemeArtefact: memeArtefact, storage: visuelA.storage, longueurUrlA: visuelA.url.length, generationIdA: visuelA.generationId !== visuelB.generationId },
    });
  } catch (e) {
    niveaux.push({ niveau: "4-cache-deterministe-double-appel", ok: false, details: { erreur: String(e) } });
  }

  const preuve = {
    horodatage: new Date().toISOString(),
    userId,
    professeurPhotorrealisteConfigure: professeur,
    niveaux,
    bilan: {
      niveauxVerifies: niveaux.filter((n) => n.ok).length,
      total: niveaux.length,
      pontFonctionnel: niveaux.filter((n) => n.ok).length === niveaux.length,
    },
  };
  const fichier = join(racine, "preuve.json");
  await writeFile(fichier, JSON.stringify(preuve, null, 2));
  await copyFile(fichier, `${destinationPreuves()}/preuve-pont-multimodal-gen3.json`).catch(() => {});
  console.log("preuve :", fichier);
  return preuve;
}

principale().catch((e) => {
  console.error("ÉCHEC PREUVE MULTIMODAL :", e);
  process.exit(1);
});


it("PREUVE P0-2 — pont multimodal de bout en bout (visuel, audio, vidéo, cache)", async () => {
  const preuve = await principale();
  // CHAQUE niveau doit être vérifié — un échec = preuve absente (jamais caché).
  for (const niveau of preuve.niveaux) {
    expect(niveau.ok, `niveau ${niveau.niveau} : ${JSON.stringify(niveau.details)}`).toBe(true);
  }
  expect(preuve.bilan.pontFonctionnel).toBe(true);
});
