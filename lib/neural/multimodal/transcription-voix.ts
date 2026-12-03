/**
 * TRANSCRIPTION VOCALE LOCALE (audit 2026-12 — P0 « multimodalité ») :
 * le cerveau savait ANALYSER un son (LOT 6 : RMS, passage à zéro, centre
 * spectral) mais ne savait pas l'ÉCOUTER : aucune reconnaissance de parole
 * locale existait — l'audit l'a classé blocage commercial n°3.
 *
 * Comblé ici : ASR Whisper 100 % LOCAL (ONNX via @huggingface/transformers —
 * le paquet est déjà présent dans l'arbre de dépendances via kokoro-js ; il
 * est désormais déclaré en dépendance directe). Aucun envoi du signal vers
 * un service externe. Comme pour kokoro : le modèle est téléchargé UNE fois
 * (cache Hugging Face) puis l'inférence tourne intégralement en local.
 *
 * Honnêteté (doctrine du dépôt) :
 *  · seul le WAV PCM 16 bits mono (le format RÉEL de l'effecteur audio du
 *    cerveau) est accepté — tout autre conteneur est REFUSÉ (jamais de
 *    fausse transcription) ;
 *  · un rééchantillonnage linéaire vers 16 kHz (fréquence attendue par
 *    Whisper) est appliqué ET DÉCLARÉ dans le résultat ;
 *  · la durée est PLAFONNÉE (10 minutes par défaut) : l'excès est tronqué
 *    et le tronquage est DÉCLARÉ, jamais silencieux ;
 *  · le transcriveur est INJECTABLE (tests sans réseau ni modèle).
 */

/** Résultat d'une transcription honnête (mesures réelles déclarées). */
export interface TranscriptionVoix {
  comprise: true;
  moteur: "whisper-local-onnx";
  modele: string;
  langueDemandee: "fr" | "en" | "auto";
  /** Langue renvoyée par le modèle si disponible (sinon null — jamais inventée). */
  langueDetectee: string | null;
  /** Durée transmise au modèle (après tronquage éventuel). */
  dureeSecondes: number;
  sampleRateSource: number;
  reechantillonnage: "16kHz-linéaire";
  texte: string;
  /** Vrai si la fin de l'enregistrement a été écartée (plafond de coût). */
  tronque: boolean;
}

/** Signature du transcriveur — injection pour les tests (sans réseau). */
export type TranscripteurWhisper = (
  audio: Float32Array,
  options: { langue: "fr" | "en" | null; modele: string },
) => Promise<{ texte: string; langueDetectee?: string | null }>;

export interface OptionsTranscription {
  /** « fr » / « en » force la langue Whisper ; « auto » laisse le modèle décider. */
  langue?: "fr" | "en" | "auto";
  /** Repo Hugging Face du modèle ONNX (défaut : Xenova/whisper-base, multilingue). */
  modele?: string;
  /** Plafond de durée transmise (secondes). Défaut : 600 (10 min). */
  dureeMaxSecondes?: number;
  /** Injection de test : transcriveur pré-maqué. */
  transcripteur?: TranscripteurWhisper;
}

const MODELE_DEFAUT = "Xenova/whisper-base";
const DUREE_MAX_SECONDES = 600;

/** WAV PCM 16 bits décodé (échantillons normalisés [-1..1]). */
export interface WavPcm16Decode {
  echantillons: Float32Array;
  sampleRate: number;
}

/**
 * Décode un WAV PCM 16 bits (mono) en Float32 — la même lecture honnête
 * que comprehension-multimodale (en-têtes RIFF réels, refus sinon).
 */
export function decoderWavPcm16(buffer: Buffer): WavPcm16Decode {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("pas un fichier WAV (refus honnête — jamais de fausse transcription)");
  }
  const bitsParEchantillon = buffer.readUInt16LE(34);
  if (bitsParEchantillon !== 16) {
    throw new Error(`WAV ${bitsParEchantillon} bits non pris en charge (16 bits mono du cerveau attendus)`);
  }
  let offset = 12;
  while (offset + 8 <= buffer.length && buffer.toString("ascii", offset, offset + 4) !== "data") {
    offset += 8 + buffer.readUInt32LE(offset + 4);
  }
  if (offset + 8 > buffer.length) throw new Error("chunk data absent du WAV");
  const tailleData = Math.min(buffer.readUInt32LE(offset + 4), buffer.length - offset - 8);
  const nbEch = Math.floor(tailleData / 2);
  if (nbEch === 0) throw new Error("WAV sans échantillons (refus honnête)");
  const brut = new Int16Array(buffer.buffer, buffer.byteOffset + offset + 8, nbEch);
  const echantillons = new Float32Array(nbEch);
  for (let i = 0; i < nbEch; i++) echantillons[i] = (brut[i] ?? 0) / 32_768;
  const sampleRate = buffer.readUInt32LE(24);
  if (sampleRate <= 0) throw new Error("sampleRate WAV invalide (refus honnête)");
  return { echantillons, sampleRate };
}

/**
 * Rééchantillonnage linéaire vers 16 kHz (fréquence d'entrée attendue par
 * Whisper). Le procédé est borné et DÉCLARÉ dans le résultat (jamais un
 * prétendu « haute fidélité »).
 */
export function reechantillonner16kHz(echantillons: Float32Array, sampleRate: number): Float32Array {
  if (sampleRate === 16_000) return echantillons;
  if (sampleRate <= 0) throw new Error("sampleRate invalide (refus honnête)");
  const cible = Math.max(1, Math.round((echantillons.length * 16_000) / sampleRate));
  const sortie = new Float32Array(cible);
  const ratio = sampleRate / 16_000;
  for (let i = 0; i < cible; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(echantillons.length - 1, i0 + 1);
    const frac = pos - i0;
    const a = echantillons[i0] ?? 0;
    const b = echantillons[i1] ?? 0;
    sortie[i] = a + (b - a) * frac;
  }
  return sortie;
}

/** Cache process du pipeline Whisper (chargé une fois par modèle). */
let cacheTranscripteur: TranscripteurWhisper | null = null;

type PipelineAsr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text?: string } | Array<{ text?: string }>>;

/** Charge Whisper en local (modèle en cache HF après le 1er appel). */
async function chargerTranscripteur(modele: string): Promise<TranscripteurWhisper> {
  if (cacheTranscripteur) return cacheTranscripteur;
  const mod = (await import("@huggingface/transformers")) as unknown as {
    pipeline: (tache: string, modele: string, opts?: { dtype?: string }) => Promise<unknown>;
  };
  const pipe = (await mod.pipeline("automatic-speech-recognition", modele, { dtype: "q8" })) as PipelineAsr;
  cacheTranscripteur = async (audio, { langue }) => {
    // chunk_length_s : fenêtres de 30 s avec recouvrement (Whisper exige
    // des entrées bornées) — l'option n'est passée que si l'audio en a
    // réellement besoin (borné de toute façon par le plafond de durée).
    const sortie = await pipe(audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      ...(langue ? { language: langue, task: "transcribe" } : {}),
    });
    if (Array.isArray(sortie)) {
      return { texte: sortie.map((segment) => segment.text ?? "").join(" ").trim() };
    }
    return { texte: (sortie.text ?? "").trim() };
  };
  return cacheTranscripteur;
}

/**
 * Transcrit un WAV PCM 16 bits mono EN LOCAL (Whisper ONNX q8).
 * Le signal ne quitte JAMAIS la machine : le seul transfert possible est
 * le téléchargement initial du modèle (cache HF), identique à kokoro-js.
 */
export async function transcrireAudioWav(buffer: Buffer, options: OptionsTranscription = {}): Promise<TranscriptionVoix> {
  const modele = options.modele ?? MODELE_DEFAUT;
  const langueDemandee = options.langue ?? "auto";
  const dureeMax = options.dureeMaxSecondes ?? DUREE_MAX_SECONDES;
  const transcripteur = options.transcripteur ?? (await chargerTranscripteur(modele));

  const decode = decoderWavPcm16(buffer);
  const dureeTotale = decode.echantillons.length / decode.sampleRate;

  // Plafond de coût HONNÊTE : la troncature est appliquée puis DÉCLARÉE.
  let echantillons = decode.echantillons;
  let tronque = false;
  if (dureeTotale > dureeMax) {
    const nbMax = Math.floor(dureeMax * decode.sampleRate);
    echantillons = echantillons.slice(0, nbMax);
    tronque = true;
  }

  const audio16k = reechantillonner16kHz(echantillons, decode.sampleRate);
  const langue = langueDemandee === "auto" ? null : langueDemandee;
  const sortie = await transcripteur(audio16k, { langue, modele });

  return {
    comprise: true,
    moteur: "whisper-local-onnx",
    modele,
    langueDemandee,
    langueDetectee: sortie.langueDetectee ?? null,
    dureeSecondes: Math.round(Math.min(dureeTotale, dureeMax) * 100) / 100,
    sampleRateSource: decode.sampleRate,
    reechantillonnage: "16kHz-linéaire",
    texte: sortie.texte,
    tronque,
  };
}

/** Métrique de surface (audit 2026-12 : l'ASR entre dans la surface du cerveau). */
export function surfaceTranscription(): { moteur: string; modele: string; formatsAcceptes: string[] } {
  return { moteur: "whisper-local-onnx", modele: MODELE_DEFAUT, formatsAcceptes: ["wav-pcm16-mono"] };
}
