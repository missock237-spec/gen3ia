import "server-only";

/**
 * MOTEUR MÉDIA EXTERNE « PROFESSEUR » — RETIRÉ DÉFINITIVEMENT (audit 2026-12-05).
 *
 * Toute la voie d'inférence IA EXTERNE a été SUPPRIMÉE du code, sur
 * demande du propriétaire : Gen3 doit créer textes, images, voix et
 * vidéos SANS IA ni API externe. Retirés :
 *   - la passerelle compatible OpenAI « Z-AI » (/images/generations,
 *     /audio/tts, /video/generation + sondage async) ;
 *   - HF Inference Providers (router.huggingface.co) ;
 *   - l'espace Gradio FLUX.1-schnell (black-forest-labs…hf.space) ;
 *   - l'espace Edge-TTS ANONYME (innoai-edge-tts…hf.space) ;
 *   - la transcription externe (ASR) ;
 *   - les variables ZAI_CONFIG_JSON / ZAI_CONFIG_JSON_B64 / R2
 *     private/professeur-media/z-ai-config.json (plus lues nulle part).
 *
 * Ce fichier ne conserve que : les helpers PURS (roster de voix locales,
 * détection déterministe du personnage — lib/neural/voix-locales.ts), des
 * ré-exports de compatibilité, et les fonctions de moteur externe qui
 * JETTENT une erreur honnête (convention « moteurs retirés » du dépôt).
 * Le chemin ACTIF est le runtime local : lib/neural/media-service.ts →
 * photoreal / tts-local / cinema — 100 % interne.
 */

import {
  VOIX_DEFAUT,
  VOIX_LOCALES,
  choisirVoixSelonPersonnage as choisirVoixLocale,
  estVoixLocale,
  type ChoixVoix as ChoixVoixLocale,
  type VoixLocale,
} from "./voix-locales";

export {
  VOIX_LOCALES,
  VOIX_DEFAUT,
  RE_PERSONNAGE_MASCULIN,
  RE_PERSONNAGE_FÉMININ,
  personnageMasculin,
  personnageFéminin,
  estVoixLocale,
} from "./voix-locales";

/** Erreur honnête levée par toute fonction de moteur externe retirée. */
export class MoteurExterneRetire extends Error {
  constructor(fonction: string) {
    super(
      `Moteur média externe retiré (${fonction}) — la génération passe par les moteurs LOCAUX de Gen3 (photoréal, TTS Kokoro local, cinéma local).`,
    );
    this.name = "MoteurExterneRetire";
  }
}

/* ------------------------------------------------------------------ */
/* Compatibilité : noms historiques, sens LOCAL (aucun réseau)         */
/* ------------------------------------------------------------------ */

/** Ancien roster passerelle — plus de service externe : alias du roster local. */
export const VOIX_PROFESSEUR = VOIX_LOCALES;
export type VoixProfesseur = VoixLocale;

/** Ancienne constante d'espace public — conservée à chaîne vide (plus
 *  aucune URL distante n'est construite). */
export const ESPACE_VOIX_NEURONALES = "";

/** Ancien roster d'espace — alias du roster local. */
export const VOIX_ESPACE = VOIX_LOCALES;
export type VoixEspace = VoixLocale;

/** Ancienne voix par défaut — alias de la voix locale par défaut. */
export const VOIX_ESPACE_DEFAUT: VoixLocale = VOIX_DEFAUT;

/** Ancienne clé R2 du fichier de configuration — conservée pour
 *  l'inventaire des données à purger, plus jamais lue. */
export const CLE_R2_CONFIG_PROFESSEUR = "private/professeur-media/z-ai-config.json (PURGÉ — plus lu)";

export interface ChoixVoix extends ChoixVoixLocale {
  /** Alias de compatibilité (= voixLocale). */
  voixEspace: VoixLocale;
  /** Alias de compatibilité (= voixLocale). */
  voixPasserelle: VoixLocale;
}

/** Détection de personnage — délègue au module local pur. */
export function choisirVoixSelonPersonnage(demande: string): ChoixVoix {
  const choix = choisirVoixLocale(demande);
  return { ...choix, voixEspace: choix.voixLocale, voixPasserelle: choix.voixLocale };
}

/** La voix demandée appartient-elle au roster local ? (alias compat) */
export function estVoixEspace(voix: string): voix is VoixLocale {
  return estVoixLocale(voix);
}

/* ------------------------------------------------------------------ */
/* Configuration externe : PLUS LUE — replis honnêtes                  */
/* ------------------------------------------------------------------ */

export interface ConfigurationProfesseur {
  baseUrl: string;
  apiKey: string;
}

/** Plus aucune configuration externe n'est résolue (env, R2, fichiers). */
export function configurationProfesseur(): null {
  return null;
}

export async function configurationProfesseurAsync(): Promise<null> {
  return null;
}

export function normaliserConfigurationProfesseur(): null {
  return null;
}

export function professeurDisponible(): false {
  return false;
}

export async function professeurDisponibleAsync(): Promise<false> {
  return false;
}

export async function professeurImageDisponibleAsync(): Promise<false> {
  return false;
}

export async function professeurGatewayAtteignable(): Promise<false> {
  return false;
}

/* ------------------------------------------------------------------ */
/* Œuvres externes : moteurs retirés — erreurs honnêtes                */
/* ------------------------------------------------------------------ */

export interface ŒuvreProfesseur {
  buffer: Buffer;
  mime: string;
  meta: Record<string, unknown>;
}

/** Enrichissement de prompt photoréaliste (PUR, conservé : le noyau est
 *  appliqué aux briefs du moteur local). */
export function durcirPromptImage(prompt: string): string {
  const base = prompt.trim();
  const noyaux = [
    "photographier, rendu photoréaliste",
    "lumière naturelle",
    "profondeur de champ réaliste",
  ];
  const manquants = noyaux.filter((n) => !base.toLowerCase().includes(n.split(",")[0]!.trim()));
  return manquants.length > 0 ? `${base}, ${manquants.join(", ")}` : base;
}

/** Enrichissement de prompt vidéo (PUR, conservé). */
export function durcirPromptVideo(prompt: string): string {
  return `${prompt.trim()}, plan séquence cinématographique, mouvement de caméra lent, lumière naturelle`;
}

export async function professeurImage(): Promise<ŒuvreProfesseur> {
  throw new MoteurExterneRetire("professeurImage");
}

export async function professeurVideo(): Promise<ŒuvreProfesseur> {
  throw new MoteurExterneRetire("professeurVideo");
}

export async function professeurVoix(): Promise<ŒuvreProfesseur> {
  throw new MoteurExterneRetire("professeurVoix");
}

export async function professeurVoixEspace(): Promise<ŒuvreProfesseur> {
  throw new MoteurExterneRetire("professeurVoixEspace");
}

/** Durée d'un WAV PCM16 (utilitaire PUR conservé). */
export function dureeWavSecondes(buffer: Buffer): number | undefined {
  try {
    if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") return undefined;
    const octets = buffer.readUInt32LE(40);
    const frequence = buffer.readUInt32LE(24);
    if (!frequence) return undefined;
    return Number((octets / 2 / frequence).toFixed(2));
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Transcription externe (ASR) : retirée — repli honnête               */
/* ------------------------------------------------------------------ */

export interface TranscriptionProfesseur {
  texte: string;
  meta: Record<string, unknown>;
}

/** L'ASR externe est retiré ; la transcription locale n'existe pas encore
 *  (aucun modèle ASR vendu) — retourne null et l'appelant reste honnête. */
export async function tenterTranscriptionProfesseur(): Promise<TranscriptionProfesseur | null> {
  return null;
}
