import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { encoderPng, rendrePhotoreal, mulberry32 } from "../photoreal";
import type { NeuralSnapshot } from "../snapshot";
import type { SceneSpec } from "../scene-spec";

/**
 * MOTEUR VIDÉO CINÉMATOGRAPHIQUE LOCAL — frames photoréalistes → MP4.
 *
 * La vidéo de Gen3 est un VRAI plan séquence tourné par le moteur de
 * rendu photoréaliste local (lib/neural/generation/photoreal) : chaque
 * image est calculée par pixels avec une caméra animée (dolly avant,
 * panoramique, zoom lent), un flou de mouvement temporel, des fondus
 * d'ouverture/clôture et des fondus enchaînés entre plans, une bande
 * sonore générée par le moteur scénique local, puis encodée en H.264 via
 * ffmpeg LOCALE (ffmpeg-static — binaire du dépôt, aucun service).
 *
 * Cinématographie assumée : barres 2.39:1, grain, mouvement lent et
 * continu. Aucune IA externe, aucune requête réseau — l'encodage et le
 * rendu sont 100 % CPU locaux.
 *
 * Honnêteté : ce sont des plans de paysage/scène procéduraux — pas des
 * séquences de diffusion vidéo générative ; les métadonnées le nomment.
 */

const FPS = 24;
const LARGEUR_CIBLE = 1280;
const HAUTEUR_CIBLE = 720;
/** Marge de cadrage : le rendu est plus large que le cadre final pour
 *  permettre le mouvement de caméra (dolly/pan) par recadrage. */
const RATIO_MARGE = 1.25;
const FONDUS_ENCHAINES = 10; // frames (~0.42 s)
const FONDU_BORDS = 14; // frames (~0.58 s)
const FLOU_MOUVEMENT = 0.3; // mélange avec l'image précédente
const DUREE_MIN_S = 3;
const DUREE_MAX_S = 20;

interface PlanCam {
  type: "dolly-avant" | "panoramique" | "zoom-lent" | "plan-fixe-lent";
  dureeFrames: number;
}

export interface FilmCinematographique {
  mp4: Buffer;
  meta: {
    moteur: string;
    fps: number;
    frames: number;
    plans: Array<{ type: string; secondes: number }>;
    largeur: number;
    hauteur: number;
    bandeSon: boolean;
    dureeSecondes: number;
  };
}

/** Convertit une SceneSpec du moteur scénique en paramètres photoréal. */
function sceneVersPhotoreal(scene: SceneSpec, graine: number, largeur: number, hauteur: number) {
  return {
    sujet: scene.sujet,
    cadre: scene.cadre ?? "campagne",
    moment: scene.moment === "jour" ? "midi" : scene.moment,
    meteo: scene.meteo.length > 0 ? scene.meteo : ("clair" as const),
    style: scene.style,
    graine,
    largeur,
    hauteur,
  };
}

/** Planifie les mouvements de caméra (déterministes, seedés). */
function planifierPlans(nbPlans: number, framesParPlan: number, rng: () => number): PlanCam[] {
  const types: PlanCam["type"][] = ["dolly-avant", "panoramique", "zoom-lent", "plan-fixe-lent"];
  const plans: PlanCam[] = [];
  for (let i = 0; i < nbPlans; i += 1) {
    // Le premier plan est toujours un dolly avant (accroche cinématographique).
    const type = i === 0 ? "dolly-avant" : types[Math.floor(rng() * types.length)]!;
    plans.push({ type, dureeFrames: framesParPlan });
  }
  return plans;
}

/** Rend une frame : rendu photoréal + recadrage caméra (zoom/pan). */
function rendreFrame(
  scenePhotoreal: ReturnType<typeof sceneVersPhotoreal>,
  temps: number,
  progression: number, // 0..1 dans le plan
  plan: PlanCam,
  largeurRendu: number,
  hauteurRendu: number,
): Uint8Array {
  const rendu = rendrePhotoreal(scenePhotoreal, { temps });
  const px = rendu.pixels;
  const L = rendu.largeur;
  const H = rendu.hauteur;

  // Fenêtre de recadrage : zoom-in continu ou dérive latérale selon le plan.
  const zoomMax = 0.10; // part de l'image perdue au max (dolly/zoom)
  const panMax = 0.06;
  let fL = L;
  let fH = H;
  let ox = 0;
  let oy = 0;
  switch (plan.type) {
    case "dolly-avant": {
      const z = zoomMax * progression;
      fL = L * (1 - z);
      fH = H * (1 - z);
      ox = (L - fL) / 2;
      oy = (H - fH) / 2;
      break;
    }
    case "zoom-lent": {
      const z = zoomMax * 0.6 * progression;
      fL = L * (1 - z);
      fH = H * (1 - z);
      ox = (L - fL) / 2;
      oy = (H - fH) * 0.42;
      break;
    }
    case "panoramique": {
      fL = L * (1 - panMax);
      fH = H;
      ox = (L - fL) * progression;
      oy = 0;
      break;
    }
    default: {
      // plan fixe lent : micro-dérive verticale (souffle de caméra)
      fL = L * (1 - panMax * 0.4);
      fH = H * (1 - panMax * 0.4);
      ox = (L - fL) / 2;
      oy = (H - fH) * (0.35 + 0.3 * progression);
    }
  }
  const x0 = Math.max(0, Math.round(ox));
  const y0 = Math.max(0, Math.round(oy));
  const w = Math.min(L - x0, Math.round(fL));
  const h = Math.min(H - y0, Math.round(fH));
  // La fenêtre est remise à l'échelle cible du rendu film (interpolation
  // bilinéaire — ffmpeg appliquera ensuite le lanczos vers 1280×720).
  const cible = new Uint8Array(largeurRendu * hauteurRendu * 3);
  const echelleX = w / largeurRendu;
  const echelleY = h / hauteurRendu;
  for (let y = 0; y < hauteurRendu; y += 1) {
    const fy = y0 + (y + 0.5) * echelleY - 0.5;
    const iy = Math.max(0, Math.min(H - 2, Math.floor(fy)));
    const ty = Math.min(1, Math.max(0, fy - iy));
    for (let x = 0; x < largeurRendu; x += 1) {
      const fx = x0 + (x + 0.5) * echelleX - 0.5;
      const ix = Math.max(0, Math.min(L - 2, Math.floor(fx)));
      const tx = Math.min(1, Math.max(0, fx - ix));
      const idx = (y * largeurRendu + x) * 3;
      for (let c = 0; c < 3; c += 1) {
        const a = px[(iy * L + ix) * 3 + c]! * (1 - tx) + px[(iy * L + ix + 1) * 3 + c]! * tx;
        const b = px[((iy + 1) * L + ix) * 3 + c]! * (1 - tx) + px[((iy + 1) * L + ix + 1) * 3 + c]! * tx;
        cible[idx + c] = a * (1 - ty) + b * ty;
      }
    }
  }
  return cible;
}

/** Génère le film cinématographique local (MP4 H.264 + bande sonore). */
export async function genererFilmCinematographique(params: {
  prompt: string;
  dureeSecondes?: number;
  snapshot: NeuralSnapshot;
  scenes: SceneSpec[];
  /** Bande sonore scénique locale (WAV) — optionnelle. */
  bandeSon?: Buffer;
}): Promise<FilmCinematographique> {
  const duree = Math.min(DUREE_MAX_S, Math.max(DUREE_MIN_S, Math.round(params.dureeSecondes ?? 6)));
  const scenes = params.scenes.length > 0 ? params.scenes.slice(0, 4) : [];
  const nbPlans = Math.max(1, scenes.length);
  const framesParPlan = Math.max(FPS * 2, Math.round((duree * FPS) / nbPlans));
  const totalFrames = framesParPlan * nbPlans;
  const grainePlan = (params.snapshot.seed ^ 0x9e3779b9) >>> 0;
  const rng = mulberry32(grainePlan);
  const plans = planifierPlans(nbPlans, framesParPlan, rng);

  // Rendu intermédiaire : marge de cadrage autour du format final.
  const largeurRendu = Math.round(LARGEUR_CIBLE * RATIO_MARGE * 0.5); // 800
  const hauteurRendu = Math.round(HAUTEUR_CIBLE * RATIO_MARGE * 0.5); // 450

  const dir = join(process.cwd(), "var", "cinema", `film-${grainePlan.toString(36)}`);
  mkdirSync(dir, { recursive: true });

  const fuseFrames = FONDUS_ENCHAINES;
  let precedente: Uint8Array | null = null;
  let frameIndex = 0;
  for (let p = 0; p < nbPlans; p += 1) {
    const scene = scenes[p]!;
    const graineScene = (grainePlan ^ (p * 0x85ebca6b)) >>> 0;
    const scenePhotoreal = sceneVersPhotoreal(scene, graineScene, largeurRendu, hauteurRendu);
    const nbFrames = plans[p]!.dureeFrames;
    for (let f = 0; f < nbFrames; f += 1) {
      const progression = f / Math.max(1, nbFrames - 1);
      const temps = (frameIndex / FPS) * 0.9 + p * 3.7; // dérive continue des vagues/nuages
      let image = rendreFrame(scenePhotoreal, temps, progression, plans[p]!, largeurRendu, hauteurRendu);
      // Flou de mouvement temporel (sensations de cinéma, anti-saccade).
      if (precedente && FLOU_MOUVEMENT > 0) {
        const prev = precedente;
        for (let i = 0; i < image.length; i += 1) {
          image[i] = (image[i]! * (1 - FLOU_MOUVEMENT) + prev[i]! * FLOU_MOUVEMENT) | 0;
        }
      }
      precedente = image.slice();
      // Fondus enchaînés : mélange avec le plan suivant dès la fin du plan courant.
      if (p < nbPlans - 1 && f >= nbFrames - fuseFrames) {
        const sceneSuiv = scenes[p + 1]!;
        const graineSuiv = (grainePlan ^ ((p + 1) * 0x85ebca6b)) >>> 0;
        const photorealSuiv = sceneVersPhotoreal(sceneSuiv, graineSuiv, largeurRendu, hauteurRendu);
        const alpha = (f - (nbFrames - fuseFrames)) / fuseFrames;
        const fSuiv = (f + framesParPlan) / FPS * 0.9;
        const imageSuiv = rendreFrame(
          photorealSuiv,
          fSuiv,
          f / Math.max(1, plans[p + 1]!.dureeFrames - 1),
          plans[p + 1]!,
          largeurRendu,
          hauteurRendu,
        );
        for (let i = 0; i < image.length; i += 1) {
          image[i] = (image[i]! * (1 - alpha) + imageSuiv[i]! * alpha) | 0;
        }
      }
      // Fondus d'ouverture / clôture (au noir).
      let gain = 1;
      if (frameIndex < FONDU_BORDS) gain = frameIndex / FONDU_BORDS;
      const restant = totalFrames - frameIndex;
      if (restant < FONDU_BORDS) gain = restant / FONDU_BORDS;
      if (gain < 1) {
        for (let i = 0; i < image.length; i += 1) image[i] = (image[i]! * gain) | 0;
      }
      writeFileSync(join(dir, `f${String(frameIndex).padStart(5, "0")}.png`), encoderPng(image, largeurRendu, hauteurRendu));
      frameIndex += 1;
    }
  }

  // Encodage H.264 : upscale lanczos vers 1280×720, barres 2.39:1, yuv420p.
  const { runFfmpeg } = await import("@/lib/video/ffmpeg");
  const barre = Math.round((HAUTEUR_CIBLE - LARGEUR_CIBLE / 2.39) / 2);
  const brut = join(dir, "film-brut.mp4");
  const finale = join(dir, "film.mp4");
  await runFfmpeg({
    args: [
      "-y",
      "-framerate", String(FPS),
      "-i", join(dir, "f%05d.png"),
      "-vf", `scale=${LARGEUR_CIBLE}:${HAUTEUR_CIBLE}:flags=lanczos,drawbox=x=0:y=0:w=${LARGEUR_CIBLE}:h=${barre}:color=black:t=fill,drawbox=x=0:y=${HAUTEUR_CIBLE - barre}:w=${LARGEUR_CIBLE}:h=${barre}:color=black:t=fill,format=yuv420p`,
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", "20",
      "-movflags", "+faststart",
      brut,
    ],
    cwd: dir,
    outputDurationSec: totalFrames / FPS,
    outputPaths: [brut],
  });

  // Bande sonore locale : mux AAC (image + son générés tous deux en local).
  let bandeSonIntegree = false;
  if (params.bandeSon && params.bandeSon.length > 512) {
    const audioPath = join(dir, "bande-son.wav");
    writeFileSync(audioPath, params.bandeSon);
    try {
      await runFfmpeg({
        args: ["-y", "-i", brut, "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", finale],
        cwd: dir,
        outputDurationSec: totalFrames / FPS,
        outputPaths: [finale],
      });
      bandeSonIntegree = true;
    } catch {
      // mux impossible : vidéo muette assumée (jamais de son fictif)
    }
  }
  if (!bandeSonIntegree) {
    const { copyFileSync } = await import("node:fs");
    copyFileSync(brut, finale);
  }

  const { readFileSync, rmSync } = await import("node:fs");
  const mp4 = readFileSync(finale);
  // Nettoyage des frames intermédiaires (le mp4 reste en var/cinema pour
  // l'audit ; la persistance R2 est faite par le service média).
  try {
    rmSync(brut, { force: true });
    for (let i = 0; i < totalFrames; i += 1) {
      rmSync(join(dir, `f${String(i).padStart(5, "0")}.png`), { force: true });
    }
  } catch {
    /* nettoyage best-effort */
  }


  return {
    mp4,
    meta: {
      moteur: "gen3-video-cinema-photoreal-local",
      fps: FPS,
      frames: totalFrames,
      plans: plans.map((plan) => ({ type: plan.type, secondes: Number((plan.dureeFrames / FPS).toFixed(2)) })),
      largeur: LARGEUR_CIBLE,
      hauteur: HAUTEUR_CIBLE,
      bandeSon: bandeSonIntegree,
      dureeSecondes: Number((totalFrames / FPS).toFixed(2)),
    },
  };
}
