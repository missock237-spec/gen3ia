/**
 * COMPRÉHENSION ÉTENDUE (audit 2026-12 — P0 « multimodalité ») : point
 * d'entrée UNIQUE qui fusionne les trois niveaux de compréhension du
 * cerveau, du plus déterministe au plus sémantique :
 *
 *   1. MESURES (LOT 6, comprehension-multimodale) — luminance, bords,
 *      RMS, spectre : toujours disponibles, jamais faillibles ;
 *   2. LECTURE (lecture-document) — OCR local Tesseract : ce qui est
 *      ÉCRIT dans une image ;
 *   3. TRANSCRIPTION (transcription-voix) — ASR local Whisper : ce qui
 *      est DIT dans un son ;
 *   4. SÉMANTIQUE (vision-semantique) — catégorisation CLIP locale : ce
 *      que l'image montre VRAISEMBLABLEMENT.
 *
 * Doctrine d'échec honnête : chaque étape lourde est ISOLÉE — un échec
 * (modèle absent, mémoire, réseau au premier téléchargement) produit une
 * entrée dans `echecs` avec son message réel ; les autres niveaux et les
 * mesures de base sont TOUJOURS renvoyés. Jamais de résultat partiel
 * présenté comme complet, jamais de contenu inventé.
 */

import { comprendreAudioWav, comprendreImage, comprendreVideoSmil, type AudioCompris, type ImageComprise, type VideoComprise } from "./comprehension-multimodale";
import { lireTexteImage, type LectureOcr, type LecteurOcr } from "./lecture-document";
import { transcrireAudioWav, type OptionsTranscription, type TranscriptionVoix } from "./transcription-voix";
import { comprendreImageSemantiquement, type ClassifieurClip, type OptionsSemantique, type SemantiqueImage } from "./vision-semantique";

export type ModeMedia = "image" | "audio" | "video";

/** Base de compréhension (niveau 1 — mesures réelles, toujours présente). */
export type BaseComprehension = ImageComprise | AudioCompris | VideoComprise;

// Types d'injection réexportés : le point d'entrée unique porte TOUT le
// contrat de compréhension (routes et tests n'importent que depuis ici).
export type { LecteurOcr } from "./lecture-document";
export type { TranscripteurWhisper } from "./transcription-voix";
export type { ClassifieurClip } from "./vision-semantique";

/** Échec isolé d'une étape lourde — rapporté avec son message réel. */
export interface EchecEtape {
  etape: "ocr" | "transcription" | "semantique";
  message: string;
}

/** Compréhension complète d'un média (ce que le cerveau a VRAIMENT su en tirer). */
export interface ComprehensionEtendue {
  comprise: true;
  mode: ModeMedia;
  /** Niveau 1 — mesures brutes (toujours présent). */
  base: BaseComprehension;
  /** Niveau 2 — texte lu dans l'image (images uniquement). */
  ocr?: LectureOcr;
  /** Niveau 3 — paroles entendues (audio uniquement). */
  transcription?: TranscriptionVoix;
  /** Niveau 4 — catégories visuelles vraisemblables (images uniquement). */
  semantique?: SemantiqueImage;
  /** Étapes lourdes qui ont échoué — honest failures, jamais silencieuses. */
  echecs: EchecEtape[];
  /** Vrai si l'appel demandait explicitement le mode léger (mesures seules). */
  leger: boolean;
}

export interface OptionsComprehension {
  /** Type de média reçu (image | audio | video). */
  mode: ModeMedia;
  /** Mode léger : mesures de base SEULES (aucun modèle chargé). */
  leger?: boolean;
  /** Langue de transcription (audio). Défaut : auto. */
  langue?: "fr" | "en" | "auto";
  /** Langues OCR (images). Défaut : fra+eng. */
  languesOcr?: string;
  /** Injections de test — aucune charge réseau en test. */
  injections?: {
    lecteurOcr?: LecteurOcr;
    transcripteur?: OptionsTranscription["transcripteur"];
    classifieur?: ClassifieurClip;
  };
  /** Overrides de modèles (production). */
  modeles?: { asr?: string; clip?: string };
}

/**
 * Comprend un média sur TOUS les niveaux disponibles. Pour une vidéo, seul
 * le niveau 1 s'applique (format natif SMIL du cerveau — refus honnête
 * pour les conteneurs exogènes).
 */
export async function comprendreMedia(buffer: Buffer, options: OptionsComprehension): Promise<ComprehensionEtendue> {
  const leger = options.leger ?? false;
  const echecs: EchecEtape[] = [];

  // Niveau 1 — mesures réelles (déterministes, jamais faillibles).
  let base: BaseComprehension;
  if (options.mode === "image") {
    base = await comprendreImage(buffer);
  } else if (options.mode === "audio") {
    base = comprendreAudioWav(buffer);
  } else {
    base = comprendreVideoSmil(buffer);
  }

  const resultat: ComprehensionEtendue = { comprise: true, mode: options.mode, base, echecs, leger };
  if (leger) return resultat;

  if (options.mode === "image") {
    // Niveau 2 — OCR local (ce qui est écrit).
    try {
      resultat.ocr = await lireTexteImage(buffer, { langues: options.languesOcr, lecteur: options.injections?.lecteurOcr });
    } catch (erreur) {
      echecs.push({ etape: "ocr", message: erreur instanceof Error ? erreur.message : String(erreur) });
    }
    // Niveau 4 — catégorisation sémantique locale (ce que ça montre).
    try {
      resultat.semantique = await comprendreImageSemantiquement(buffer, {
        modele: options.modeles?.clip,
        classifieur: options.injections?.classifieur,
      });
    } catch (erreur) {
      echecs.push({ etape: "semantique", message: erreur instanceof Error ? erreur.message : String(erreur) });
    }
  }

  if (options.mode === "audio") {
    // Niveau 3 — transcription locale (ce qui est dit).
    const optionsTranscription: OptionsTranscription = {
      langue: options.langue ?? "auto",
      modele: options.modeles?.asr,
      transcripteur: options.injections?.transcripteur,
    };
    try {
      resultat.transcription = await transcrireAudioWav(buffer, optionsTranscription);
    } catch (erreur) {
      echecs.push({ etape: "transcription", message: erreur instanceof Error ? erreur.message : String(erreur) });
    }
  }

  return resultat;
}

/** Métrique de surface consolidée (laboratoire — audit 2026-12). */
export function surfaceComprehensionEtendue(): { niveaux: number; modes: ModeMedia[]; etapesIsolables: string[] } {
  return { niveaux: 4, modes: ["image", "audio", "video"], etapesIsolables: ["ocr", "transcription", "semantique"] };
}
