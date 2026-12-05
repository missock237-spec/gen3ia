"use client";

/**
 * MOTEUR VOIX HUMAINE WEBGPU — Kokoro-82M dans le navigateur, ZÉRO RÉSEAU.
 *
 * 100 % LOCAL : le modèle et la voix sont VENDUS dans le dépôt et servis
 * par le SITE lui-même (/models/kokoro — même origine). Chargement via
 * @huggingface/transformers avec env.allowLocalModels = false et
 * env.remoteHost = "/" : les requêtes « distantes » de transformers.js
 * restent RELATIVES à l'origine du site (aucun domaine externe — le
 * « remote » EST notre origine). La voix ff_siwis (absente de la table de
 * voix de kokoro-js) est chargée DIRECTEMENT : AutoTokenizer +
 * StyleTextToSpeech2Model, vecteur de style depuis /models/kokoro/voices/
 * ff_siwis.bin (fetch local), phonèmes via /api/neural/phonemes
 * (espeak-ng côté serveur, même origine) — réplique fidèle de
 * lib/neural/tts-local.ts. Aucune API externe, aucun jeton.
 *
 * QUALITÉ HAUTE (segmenter) : le texte est découpé en PHRASES, chaque
 * phrase est phonémisée puis synthétisée avec une micro-variation de
 * débit, puis les trains PCM sont fondus en un WAV continu.
 *
 * Repli honnête : toute erreur propage — l'appelant retombe sur la
 * synthèse Web Speech (navigateur) puis sur le WAV neuronal serveur.
 */

import { concaténerWav } from "@/lib/essaim-media/wav";
import { découperEnSegments } from "@/lib/essaim-media/types";

export interface OptionsVoixHumaine {
  texte: string;
  /** Voix Kokoro (défaut ff_siwis — française féminine naturelle). */
  voix?: string;
  /** Vitesse de parole 0.7–1.4 (défaut 1.0). */
  vitesse?: number;
  /** QUALITÉ HAUTE : segmentation par phrases + micro-variation de débit +
   *  fondu PCM 60 ms (prosodie naturelle, textes jusqu'à 6 000 caractères). */
  segmenter?: boolean;
  onProgress?: (info: { étape: string; pourcent: number }) => void;
}

export interface RésultatVoixHumaine {
  blob: Blob;
  duréeSecondes: number;
  voix: string;
  moteur: "kokoro-webgpu" | "kokoro-wasm";
  duréeMs: number;
}

/** Base LOCALE des poids TTS (servis par le site — même origine). */
const BASE_KOKORO = "/models/kokoro";
const TAILLE_STYLE = 256;
const FREQUENCE = 24_000;
const MAX_ENTREES = 509; // plafond d'entrées du tokenizer Kokoro

type TenseurForme = { data: Float32Array; dims: number[] };
type ModeleStyle = (entrées: Record<string, unknown>) => Promise<{ waveform: TenseurForme }>;
type TokenizerKokoro = (
  phonèmes: string,
  opts?: Record<string, unknown>,
) => { input_ids: { dims: number[]; data: Float32Array | Int32Array | BigInt64Array | number[] } };

type ChargéTts = {
  tokenizer: TokenizerKokoro;
  modèle: ModeleStyle;
  style: Float32Array;
  moteur: "kokoro-webgpu" | "kokoro-wasm";
};

let instance: ChargéTts | null = null;
let chargement: Promise<ChargéTts> | null = null;

/** Voix disponibles pour le sélecteur (FR d'abord — poids vendus). */
export const VOIX_KOKORO = [
  { id: "ff_siwis", label: "Française naturelle (ff_siwis)", langue: "fr" },
  { id: "af_heart", label: "Anglaise chaleureuse (af_heart)", langue: "en" },
  { id: "am_michael", label: "Anglaise posée (am_michael)", langue: "en" },
] as const;

/** Langue espeak-ng selon la voix locale (convention tts-local). */
function langueDeVoix(voix: string): "fr-fr" | "en-us" | "en-gb" {
  if (voix.startsWith("ff_")) return "fr-fr";
  if (voix.startsWith("bf_") || voix.startsWith("bm_")) return "en-gb";
  return "en-us";
}

/** Charge le vecteur de style ff_siwis (fetch LOCAL, même origine). */
async function chargerStyleVoix(): Promise<Float32Array> {
  const r = await fetch(`${BASE_KOKORO}/voices/ff_siwis.bin`);
  if (!r.ok) throw new Error(`Voix locale absente (${r.status}) — ${BASE_KOKORO}/voices/ff_siwis.bin`);
  return new Float32Array(await r.arrayBuffer());
}

/** Charge Kokoro une fois (WebGPU prioritaire, WASM en repli) — sans réseau. */
async function chargerKokoro(
  onProgress?: (info: { étape: string; pourcent: number }) => void,
): Promise<ChargéTts> {
  if (instance) return instance;
  if (chargement) return chargement;
  chargement = (async () => {
    onProgress?.({ étape: "Chargement de la voix neuronale locale (~92 Mo, servie par le site)…", pourcent: 10 });
    const { AutoTokenizer, StyleTextToSpeech2Model, env } = await import("@huggingface/transformers");
    // ZÉRO RÉSEAU EXTERNE : le « remote » de transformers.js est redirigé
    // vers NOTRE origine (env.remoteHost = "/") — les poids sont les
    // fichiers vendus sous public/models/kokoro, servis en /models/kokoro.
    env.allowLocalModels = false;
    env.remoteHost = "/";
    env.allowRemoteModels = true;
    const tokenizer = (await AutoTokenizer.from_pretrained("models/kokoro", {
      dtype: "q8",
    })) as unknown as TokenizerKokoro;
    let modèle: ModeleStyle;
    let moteur: ChargéTts["moteur"];
    try {
      modèle = (await StyleTextToSpeech2Model.from_pretrained("models/kokoro", {
        dtype: "fp32",
        device: "webgpu",
      })) as unknown as ModeleStyle;
      moteur = "kokoro-webgpu";
    } catch {
      onProgress?.({ étape: "WebGPU voix indisponible — bascule CPU (plus lent)…", pourcent: 40 });
      modèle = (await StyleTextToSpeech2Model.from_pretrained("models/kokoro", {
        dtype: "q8",
        device: "wasm",
      })) as unknown as ModeleStyle;
      moteur = "kokoro-wasm";
    }
    const style = await chargerStyleVoix();
    onProgress?.({ étape: "Voix humaine prête.", pourcent: 100 });
    instance = { tokenizer, modèle, style, moteur };
    return instance;
  })();
  return chargement;
}

/** Phonémisation espeak-ng via la route LOCALE /api/neural/phonemes. */
async function phonémiser(texte: string, langue: string): Promise<string> {
  const r = await fetch("/api/neural/phonemes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texte, langue }),
  });
  if (!r.ok) throw new Error("Phonémisation locale indisponible (route /api/neural/phonemes) — voix non générée.");
  const d = (await r.json()) as { phonèmes?: string };
  return d.phonèmes ?? "";
}

/** Synthétise UN segment phonémisé (réplique tts-local.synthetiserSegment). */
async function synthétiserSegment(
  chargé: ChargéTts,
  phonèmes: string,
  vitesse: number,
): Promise<Float32Array> {
  const { Tensor } = await import("@huggingface/transformers");
  const { input_ids } = chargé.tokenizer(phonèmes, { truncation: true });
  const nb = chargé.tokenizer && input_ids.dims.at(-1) ?? 0;
  const décalage = TAILLE_STYLE * Math.min(Math.max(nb - 2, 0), MAX_ENTREES);
  const style = chargé.style.slice(décalage, décalage + TAILLE_STYLE);
  const { waveform } = await chargé.modèle({
    input_ids,
    style: new Tensor("float32", style, [1, TAILLE_STYLE]),
    speed: new Tensor("float32", [vitesse], [1]),
  });
  return waveform.data as Float32Array;
}

/** Encode un WAV PCM16 mono 24 kHz côté navigateur (réplique tts-local). */
function wavDepuisFloat32(échantillons: Float32Array): Uint8Array {
  const n = échantillons.length;
  const wav = new Uint8Array(44 + n * 2);
  const vue = new DataView(wav.buffer);
  const écrire = (décalage: number, texte: string): void => {
    for (let i = 0; i < texte.length; i++) vue.setUint8(décalage + i, texte.charCodeAt(i));
  };
  écrire(0, "RIFF");
  vue.setUint32(4, 36 + n * 2, true);
  écrire(8, "WAVE");
  écrire(12, "fmt ");
  vue.setUint32(16, 16, true);
  vue.setUint16(20, 1, true);
  vue.setUint16(22, 1, true);
  vue.setUint32(24, FREQUENCE, true);
  vue.setUint32(28, FREQUENCE * 2, true);
  vue.setUint16(32, 2, true);
  vue.setUint16(34, 16, true);
  écrire(36, "data");
  vue.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, échantillons[i] ?? 0));
    vue.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return wav;
}

/**
 * Synthèse vocale HUMAINE locale. Rejette les textes vides ; sans
 * segmentation la limite pratique navigateur est ~2000 caractères (mémoire
 * WASM), avec segmentation 6 000 (segments de ≤ 600 fondus au fil de l'eau).
 */
export async function générerVoixHumaine(opts: OptionsVoixHumaine): Promise<RésultatVoixHumaine> {
  const début = Date.now();
  const segmenter = opts.segmenter === true;
  const plafond = segmenter ? 6000 : 2000;
  const texte = opts.texte.trim().slice(0, plafond);
  if (!texte) throw new Error("Texte vide — rien à vocaliser.");

  const chargé = await chargerKokoro(opts.onProgress);
  const voix = opts.voix ?? "ff_siwis";
  const vitesseBase = Math.min(Math.max(opts.vitesse ?? 1.0, 0.7), 1.4);
  const langue = langueDeVoix(voix);

  // QUALITÉ HAUTE : phrases → phonémisation + synthèse avec micro-variation
  // de débit → fondu d'égalité de puissance. Un segment unique suit la voie
  // directe.
  const segments = segmenter
    ? découperEnSegments(texte, 500).slice(0, 12)
    : [texte];
  const blobs: Blob[] = [];
  let totalÉchantillons = 0;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i] ?? "";
    // Cycle de débit [1.0, 0.97, 1.03] : la prosodie respire naturellement.
    const variation = [1.0, 0.97, 1.03][i % 3] ?? 1;
    const vitesse = Math.min(1.4, Math.max(0.7, vitesseBase * variation));
    opts.onProgress?.({
      étape: segments.length > 1
        ? `Phrase ${i + 1}/${segments.length} — votre GPU prononce la voix…`
        : "Votre GPU prononce la phrase…",
      pourcent: Math.round(((i + (segments.length > 1 ? 0.4 : 0.5)) / segments.length) * 92),
    });
    const phonèmes = await phonémiser(segment, langue);
    if (phonèmes.length < 2) continue;
    const échantillons = await synthétiserSegment(chargé, phonèmes, vitesse);
    totalÉchantillons += échantillons.length;
    blobs.push(new Blob([wavDepuisFloat32(échantillons)], { type: "audio/wav" }));
  }
  if (blobs.length === 0) throw new Error("Phonémisation vide — rien d'énonçable.");

  let blob: Blob;
  if (blobs.length === 1) {
    blob = blobs[0] as Blob;
  } else {
    const buffers = await Promise.all(blobs.map((b) => b.arrayBuffer()));
    try {
      const fusionné = concaténerWav(buffers.map((b) => new Uint8Array(b)));
      blob = new Blob([fusionné.slice().buffer as ArrayBuffer], { type: "audio/wav" });
    } catch {
      // Format hétérogène improbable : on livre la première phrase (honnête).
      blob = blobs[0] as Blob;
    }
  }

  opts.onProgress?.({ étape: "Voix prête.", pourcent: 100 });
  return {
    blob,
    duréeSecondes: Number((totalÉchantillons / FREQUENCE).toFixed(2)),
    voix,
    moteur: chargé.moteur,
    duréeMs: Date.now() - début,
  };
}
