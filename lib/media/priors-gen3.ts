/**
 * PRIORS GEN3 — paramètres APPRIS des données réelles Kaggle/collecte,
 * chargés paresseusement (var/entrainement/priors). Si un fichier est
 * absent, le prior est absent : AUCUNE valeur inventée, le moteur retombe
 * sur ses défauts internes documentés.
 *
 * - image (ex. animaux-images : 96 classes × 4000 images réelles) :
 *   teintes dominantes/saturation/luminosité par classe → palettes
 *   photoréalistes du moteur visuel.
 * - audio (ex. parole-emotionnelle : 600 WAV RAVDESS) : pitch/rms par
 *   émotion → prosodie du moteur audio.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface ClasseImage {
  teintes_deg: number[];
  poids: number[];
  luminosite_moy: number;
  saturation_moy: number;
  n_images: number;
}

export interface ProsodieEmotion {
  pitch_moy: number;
  pitch_min: number;
  pitch_max: number;
  rms_moy: number;
  centroide_moy: number;
  n: number;
}

export interface PriorsGen3 {
  image: Record<string, ClasseImage>;
  audio: Record<string, ProsodieEmotion>;
}

let cache: PriorsGen3 | null = null;

/** Charge les priors réels (une fois par process). Fallback : priors vides. */
export function chargerPriorsGen3(): PriorsGen3 {
  if (cache) return cache;
  const image: Record<string, ClasseImage> = {};
  const audio: Record<string, ProsodieEmotion> = {};
  const base = join(process.cwd(), "var", "entrainement", "priors");
  try {
    const img = join(base, "animaux-images-image.json");
    if (existsSync(img)) {
      const brut = JSON.parse(readFileSync(img, "utf8")) as { classes?: Record<string, ClasseImage> };
      Object.assign(image, brut.classes ?? {});
    }
    const aud = join(base, "parole-emotionnelle-audio.json");
    if (existsSync(aud)) {
      const brut = JSON.parse(readFileSync(aud, "utf8")) as { prosodie_par_emotion?: Record<string, ProsodieEmotion> };
      Object.assign(audio, brut.prosodie_par_emotion ?? {});
    }
  } catch {
    // priors corrompus → vides (jamais d'invention)
  }
  cache = { image, audio };
  return cache;
}

/** Prior image d'un prompt : première classe dont le nom apparaît dedans. */
export function priorImagePourPrompt(prompt: string): { classe: string; prior: ClasseImage } | null {
  const priors = chargerPriorsGen3();
  const p = prompt.toLowerCase();
  for (const [classe, prior] of Object.entries(priors.image)) {
    const mots = classe.split("-");
    if (mots.some((m) => m.length > 3 && p.includes(m))) return { classe, prior };
  }
  return null;
}
