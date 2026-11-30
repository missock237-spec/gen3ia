/**
 * GEN3IA — PHASE 4 DU PLAN (audit PDF p.6) : VIDÉO PAR STORYBOARD +
 * FFMPEG (palier immédiat, sans modèle vidéo lourd).
 *
 * Chaîne réelle : demande → plans (storyboard) → keyframes photoréalistes
 * (professeurImage via scene-spec, entité décrite à l'identique plan à
 * plan) → mouvements de caméra ffmpeg (zoom/panoramique Ken Burns) →
 * piste voix (voix-kokoro : FR→Edge-TTS réaliste) + ambiance DSP
 * (dsp.ts) → mixage amix → MP4 H.264+AAC 16:9 (YouTube) avec son.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runFfmpeg } from "@/lib/video/ffmpeg";
import { professeurImage } from "@/lib/neural/professeur-media";
import { extraireSpec, compilerPromptPhoto } from "./scene-spec";
import { genererVoix } from "./voix-kokoro";
import { genererWavMultiPistes, specAmbianceRestaurant } from "./dsp";

export interface PlanStoryboard {
  /** Description VISUELLE du plan (keyframe). */
  readonly description: string;
  /** Mouvement de caméra appliqué à la keyframe. */
  readonly camera: "zoom-avant" | "zoom-arriere" | "panoramique-droite" | "panoramique-gauche";
  /** Durée du plan (s). */
  readonly duree: number;
}

export interface DemandeVideo {
  /** Demande libre (le sujet de la scène). */
  readonly demande: string;
  /** Les plans ; défaut : storyboard restaurant générique. */
  readonly plans?: ReadonlyArray<PlanStoryboard>;
  /** Texte de la voix synchronisée (ex. « Je suis au restaurant »). */
  readonly texteVoix?: string;
  /** Ambiance DSP : « restaurant » (défaut) ou null. */
  readonly ambiance?: "restaurant" | null;
  /** Ratio final (16:9 YouTube par défaut). */
  readonly ratio?: string;
  readonly traceId: string;
}

export interface OeuvreVideoStoryboard {
  readonly mp4: Buffer;
  readonly plans: ReadonlyArray<PlanStoryboard>;
  readonly moteur: string;
  readonly seconds: number;
  readonly largeur: number;
  readonly hauteur: number;
  /** Diagnostic honnête du pipeline (keyframes, voix, mixage). */
  readonly etapes: readonly string[];
}

const LARGEUR = 1280, HAUTEUR = 720, FPS = 24;

/** Filtre de mouvement de caméra ffmpeg (Ken Burns) pour un plan. */
function filtreCamera(camera: PlanStoryboard["camera"], duree: number): string {
  const d = Math.round(duree * FPS);
  switch (camera) {
    case "zoom-avant":
      return `zoompan=z='min(zoom+0.0008,1.18)':d=${d}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${LARGEUR}x${HAUTEUR}:fps=${FPS}`;
    case "zoom-arriere":
      return `zoompan=z='if(eq(on,1),1.18,max(zoom-0.0008,1.0))':d=${d}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${LARGEUR}x${HAUTEUR}:fps=${FPS}`;
    case "panoramique-droite":
      return `zoompan=z='1.12':d=${d}:x='iw/2-(iw/zoom/2)+on*0.9':y='ih/2-(ih/zoom/2)':s=${LARGEUR}x${HAUTEUR}:fps=${FPS}`;
    case "panoramique-gauche":
      return `zoompan=z='1.12':d=${d}:x='iw/2-(iw/zoom/2)-on*0.9':y='ih/2-(ih/zoom/2)':s=${LARGEUR}x${HAUTEUR}:fps=${FPS}`;
  }
}

/** STORYBOARD RÉEL : plans → keyframes → caméra → voix → ambiance → MP4. */
export async function genererVideoStoryboard(demande: DemandeVideo): Promise<OeuvreVideoStoryboard> {
  const etapes: string[] = [];
  const ratio = demande.ratio ?? "16:9";
  const plans = demande.plans ?? [
    { description: "the same man arriving at the restaurant entrance and sitting down at his table", camera: "panoramique-droite", duree: 3.3 },
    { description: "the same man eating roasted chicken at the table, fork and knife in hand, taking a bite", camera: "zoom-avant", duree: 3.4 },
    { description: "the same man chewing contentedly at the table, looking satisfied, warm bistro background", camera: "zoom-arriere", duree: 3.3 },
  ];
  const total = plans.reduce((s, p) => s + p.duree, 0);

  const dir = join(process.cwd(), "var", "multimodal", `story-${demande.traceId}`);
  mkdirSync(dir, { recursive: true });

  // 1) KEYFRAME CANONIQUE UNIQUE — CONSTAT PRODUCTION (audit it.2) : les
  // appels indépendants du professeur ne garantissent PAS l'identité de
  // l'entité entre plans (l'homme changeait de visage). Le palier
  // immédiat du plan (p.6) est appliqué honnêtement : UNE keyframe
  // photoréaliste canonique + mouvements de caméra variés (zoom/pan)
  // → cohérence de scène et d'entité 100 % par construction. Le palier
  // avancé (I2V / éditeur d'image) activera les multi-keyframes.
  const specBase = extraireSpec(demande.demande, ratio);
  const promptCanonique = compilerPromptPhoto({ ...specBase, action: plans[Math.floor(plans.length / 2)].description });
  const œuvreKF = await professeurImage({ prompt: promptCanonique, ratio });
  const extKF = œuvreKF.mime === "image/jpeg" ? "jpg" : "png";
  writeFileSync(join(dir, `kf0.${extKF}`), œuvreKF.buffer);
  etapes.push(`keyframe canonique unique (${œuvreKF.mime}, ${œuvreKF.buffer.length} octets) — cohérence d'entité garantie`);

  // 2) VOIX synchronisée (FR → Edge-TTS réaliste).
  const voix = await genererVoix({ texte: demande.texteVoix ?? demande.demande, langue: "fr" });
  const extVoix = voix.moteur === "edge-tts-remote" ? "mp3" : "wav";
  writeFileSync(join(dir, `voix.${extVoix}`), Buffer.from(voix.wav));
  etapes.push(`voix ${voix.moteur} (${voix.seconde.toFixed(2)} s)`);

  // 3) AMBIANCE DSP multi-pistes (dsp.ts).
  const extAmbiance = demande.ambiance === null ? null : "wav";
  if (extAmbiance) {
    const spec = demande.ambiance === "restaurant" || demande.ambiance === undefined ? specAmbianceRestaurant() : specAmbianceRestaurant();
    writeFileSync(join(dir, `ambiance.wav`), Buffer.from(genererWavMultiPistes(spec)));
    etapes.push(`ambiance DSP multi-pistes (${spec.pistes.length} pistes)`);
  }

  // 4) SEGMENTS de caméra (Ken Burns) par keyframe → mp4 muets.
  const cheminsKF = (i: number): string => `kf${i}.jpg`; // professeurImage retourne jpegs; sinon png géré ci-dessous
  const kfExts = plans.map((_, i) => i); // relire les extensions réelles
  for (let i = 0; i < plans.length; i++) {
    void cheminsKF; void kfExts;
    const ext = extKF;
    await runFfmpeg({
      // zoompan avec d=N génère N frames depuis l'image unique → durée N/fps.
      // (constat production : -loop 1 + -t avec zoompan tronquait la vidéo.)
      args: ["-y", "-i", `kf0.${ext}`,
        "-vf", `${filtreCamera(plans[i].camera, plans[i].duree)},format=yuv420p`,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", `seg${i}.mp4`],
      cwd: dir,
      outputDurationSec: plans[i].duree,
    });
    etapes.push(`plan ${i + 1} rendu (caméra ${plans[i].camera})`);
  }

  // 5) CONCAT des plans + pistes audio synchronisées → MP4 final avec son.
  const liste = plans.map((_, i) => `file 'seg${i}.mp4'`).join("\n");
  writeFileSync(join(dir, "liste.txt"), liste);
  await runFfmpeg({ args: ["-y", "-f", "concat", "-safe", "0", "-i", "liste.txt", "-c", "copy", "video.mp4"], cwd: dir, outputDurationSec: total });
  etapes.push("concat des plans");

  const entreesAudio = extAmbiance
    ? ["-i", "video.mp4", "-i", `voix.${extVoix}`, "-i", "ambiance.wav"]
    : ["-i", "video.mp4", "-i", `voix.${extVoix}`];
  const filtreAudio = extAmbiance
    ? "[1:a]adelay=800|800,volume=2.2[v];[2:a]volume=0.5[a2];[v][a2]amix=inputs=2:duration=longest:normalize=0,apad,atrim=0:" + total + "[aout]"
    : "[1:a]adelay=800|800,volume=2.2,apad,atrim=0:" + total + "[aout]";
  await runFfmpeg({
    args: ["-y", ...entreesAudio, "-filter_complex", filtreAudio, "-map", "0:v", "-map", "[aout]",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "final.mp4"],
    cwd: dir,
    outputDurationSec: total,
  });
  etapes.push("mixage voix + ambiance (amix) → AAC");

  const { readFileSync } = await import("node:fs");
  const mp4 = readFileSync(join(dir, "final.mp4"));
  return { mp4, plans, moteur: "storyboard → keyframes professeurImage → Ken Burns ffmpeg → voix+DSP → H.264+AAC", seconds: total, largeur: LARGEUR, hauteur: HAUTEUR, etapes };
}
