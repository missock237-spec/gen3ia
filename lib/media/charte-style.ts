/**
 * CHARTE QUALITÉ MÉDIA GEN3IA — directives de style pour les moteurs de
 * génération (images, vidéo, audio).
 *
 * Dérivée des 4 fichiers de référence fournis par le propriétaire du projet
 * (2 images photoréalistes, 1 vidéo verticale réaliste, 1 voix off
 * éducative WAV) et analysés le 2027-01-01. Toute sortie média générée par
 * gen3ia doit respecter cette charte : les seuils objectifs sont validés
 * par `scripts/charte/valideur-media.py` (source de vérité :
 * `scripts/charte/charte-media.json`) et les critères de style sont encodés
 * ci-dessous en fragments de prompt + grille visuelle.
 *
 * Confidentialité : les fichiers de référence (visages réels) restent hors
 * dépôt ; seules leurs mesures et caractéristiques de style sont codifiées.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface CharteImages {
  formats: string[];
  min_cote_px: number;
  ratio_min: number;
  ratio_max: number;
  style_obligatoire: string[];
}

export interface CharteVideo {
  codecs_video: string[];
  vertical_largeur_min_px: number;
  vertical_hauteur_min_px: number;
  horizontal_largeur_min_px: number;
  horizontal_hauteur_min_px: number;
  fps_min: number;
  duree_s_min: number;
  duree_s_max: number;
  piste_audio_obligatoire: boolean;
  style_obligatoire: string[];
}

export interface CharteAudio {
  formats: string[];
  echantillonnage_hz_min: number;
  duree_s_min: number;
  duree_s_max: number;
  mean_volume_db_min: number;
  mean_volume_db_max: number;
  debit_reference_mots_par_minute: number;
  debit_mots_par_minute_min: number;
  debit_mots_par_minute_max: number;
  style_obligatoire: string[];
}

export interface CharteMedia {
  version: string;
  images: CharteImages;
  video: CharteVideo;
  audio: CharteAudio;
}

/** Défauts = copie synchronisée de scripts/charte/charte-media.json. */
const DEFAUT: CharteMedia = {
  version: "1.0.0",
  images: {
    formats: ["png", "jpg", "jpeg", "webp"],
    min_cote_px: 1199,
    ratio_min: 0.5,
    ratio_max: 2.0,
    style_obligatoire: [
      "photoréaliste — aucun rendu cartoon, 3D stylisé ou composition abstraite",
      "lumière naturelle ou golden hour",
      "tons chauds, saturation naturelle",
      "netteté professionnelle, textures réelles",
      "profondeur de champ crédible",
    ],
  },
  video: {
    codecs_video: ["h264", "hevc", "vp9", "av1"],
    vertical_largeur_min_px: 704,
    vertical_hauteur_min_px: 1280,
    horizontal_largeur_min_px: 1280,
    horizontal_hauteur_min_px: 720,
    fps_min: 24,
    duree_s_min: 5,
    duree_s_max: 90,
    piste_audio_obligatoire: true,
    style_obligatoire: [
      "réalisme « filmé au téléphone haut de gamme »",
      "personnes naturelles en action, éclairage naturel",
      "pas d'artefacts morphologiques visibles",
    ],
  },
  audio: {
    formats: ["wav", "mp3"],
    echantillonnage_hz_min: 24000,
    duree_s_min: 5,
    duree_s_max: 120,
    mean_volume_db_min: -25,
    mean_volume_db_max: -12,
    debit_reference_mots_par_minute: 167,
    debit_mots_par_minute_min: 150,
    debit_mots_par_minute_max: 190,
    style_obligatoire: [
      "voix off française claire, sans bruit de fond",
      "ton pédagogique direct, contenu éducatif actionnable",
      "appel à l'action final",
    ],
  },
};

let cache: CharteMedia | null = null;

/**
 * Charge la charte depuis scripts/charte/charte-media.json (source de
 * vérité partagée avec le valideur Python). Fallback : défauts embarqués.
 */
export function chargerCharteMedia(): CharteMedia {
  if (cache) return cache;
  try {
    const p = join(process.cwd(), "scripts", "charte", "charte-media.json");
    if (existsSync(p)) {
      cache = JSON.parse(readFileSync(p, "utf8")) as CharteMedia;
      return cache;
    }
  } catch {
    // charte illisible → défauts (jamais d'invention)
  }
  return DEFAUT;
}

/**
 * Fragments de style IMAGE à concaténer au prompt photoréaliste
 * (consommateur attendu : lib/multimodal/scene-spec.ts → professeurImage,
 * moteur vision VPS). Encodent le style des références du propriétaire :
 * lumière naturelle/golden hour, tons chauds, textures réelles, sujets
 * scènes de vie / architecture résidentielle moderne.
 */
export function directivesImagePourPrompt(): string {
  return [
    "warm natural colors, natural daylight or golden hour light",
    "realistic skin and fabric textures, sharp focus",
    "natural depth of field, professional photography",
    "photorealistic, no cartoon, no abstract composition",
  ].join(", ");
}

/**
 * Fragments de style VIDÉO (consommateur attendu : video-worker / moteurs
 * de génération vidéo) : réalisme smartphone haut de gamme, vertical 9:16
 * prioritaire, personnes naturelles, éclairage doux.
 */
export function directivesVideoPourPrompt(): string {
  return [
    "photorealistic smartphone-quality footage, natural soft lighting",
    "real people in everyday action, stable camera, vertical 9:16 framing",
    "no visible morphological artifacts, natural motion",
  ].join(", ");
}

/**
 * Cibles prosodiques VOIX OFF dérivées de la référence audio (WAV 24 kHz
 * mono, mean −19,1 dB, ≈ 167 mots/min, ton pédagogique au tutoiement).
 * Consommateur attendu : moteur audio / synthèse voix gen3.
 */
export function ciblesVoixOff(): {
  debit_mots_par_minute: number;
  debit_min: number;
  debit_max: number;
  mean_volume_db: number;
  echantillonnage_hz: number;
  directives: string[];
} {
  const c = chargerCharteMedia().audio;
  return {
    debit_mots_par_minute: c.debit_reference_mots_par_minute,
    debit_min: c.debit_mots_par_minute_min,
    debit_max: c.debit_mots_par_minute_max,
    mean_volume_db: -19.1,
    echantillonnage_hz: 24000,
    directives: [
      "voix claire et posée, débit naturel (~167 mots/min)",
      "ton pédagogique direct, tutoiement, phrases courtes",
      "contenu éducatif actionnable + appel à l'action final",
      "pas de bruit de fond, normalisation à ~−19 dB de moyenne",
    ],
  };
}

/**
 * Grille d'acceptation visuelle — critères NON automatisables par le
 * valideur, à vérifier par revue humaine avant publication d'un média
 * généré (identique aux exigences de style de la charte).
 */
export function grilleAcceptationVisuelle(): string[] {
  const c = chargerCharteMedia();
  return [
    ...c.images.style_obligatoire.map((s) => `[image] ${s}`),
    ...c.video.style_obligatoire.map((s) => `[vidéo] ${s}`),
    ...c.audio.style_obligatoire.map((s) => `[audio] ${s}`),
  ];
}

/** Résumé lisible de la charte (logs, /sante, pages de statut). */
export function resumeCharte(): string {
  const c = chargerCharteMedia();
  return [
    `Charte média v${c.version} (références propriétaire 2027-01-01) :`,
    `images ≥ ${c.images.min_cote_px}px photoréalistes lumière naturelle ;`,
    `vidéo ≥ ${c.video.vertical_largeur_min_px}x${c.video.vertical_hauteur_min_px}@${c.video.fps_min}fps vertical, audio obligatoire ;`,
    `audio ≥ ${c.audio.echantillonnage_hz_min}Hz, voix off FR ~${c.audio.debit_reference_mots_par_minute} mots/min, mean −19 dB.`,
  ].join(" ");
}
