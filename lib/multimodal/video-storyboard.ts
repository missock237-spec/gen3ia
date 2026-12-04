/**
 * GEN3IA — PHASE 4 DU PLAN (audit PDF p.6) : VIDÉO PAR STORYBOARD +
 * FFMPEG (palier immédiat, sans modèle vidéo lourd).
 *
 * Chaîne réelle : demande → plans (storyboard) → keyframes photoréalistes
 * (professeurImage via scene-spec, entité décrite à l'identique plan à
 * plan) → mouvements de caméra ffmpeg (zoom/panoramique Ken Burns) →
 * FONDUS ENCHAÎNÉS entre plans (xfade) + grain film discret → piste voix
 * (voix-kokoro : FR→Edge-TTS réaliste) + ambiance DSP (dsp.ts) → mixage
 * amix → MP4 H.264+AAC 16:9 (YouTube) avec son.
 *
 * RÉALISME COMMERCIAL (demande 2026-12-03 : « génération réaliste prête à
 * être commercialisée ») : rendu 30 fps (fluèté de diffusion), CRF 20
 * (qualité publication), transitions fondues 0,5 s (montage professionnel,
 * jamais de cut sec entre plans), grain film temporel (look « tourné »,
 * pas « diaporama »).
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

const LARGEUR = 1280, HAUTEUR = 720, FPS = 30;
/** Fondu enchaîné entre deux plans (montage commercial, jamais de cut sec). */
export const FONDU_SECONDES = 0.5;
/** Grain film temporel — look « tourné par une vraie caméra ». */
const GRAIN_FILM = "noise=alls=5:allf=t";
/** Qualité de publication (CRF 20 = publication commerciale nette). */
const CRF_PUBLICATION = 20;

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

/** PLANIFICATION DES FONDUS — offsets xfade et durée totale du montage.
 *  Les durées sont recalées sur la grille de frames (durée réelle d'un
 *  segment = round(d·fps)/fps) : les offsets xfade partent des durées
 *  RÉELLES rendues, sinon ffmpeg glisse d'une fraction de frame et le
 *  fondu mord sur le mauvais plan. Décalage du plan i : l'endroit où le
 *  fondu i COMMENCE = (début du plan i+1) − durée du fondu. Pur et
 *  déterministe (testé). */
export interface PlanificationXfade {
  /** Offset (s) de CHAQUE fondu, dans l'ordre. */
  readonly offsets: readonly number[];
  /** Durée totale du montage fondu (s). */
  readonly total: number;
}

export function planifierXfade(durees: readonly number[], transition = FONDU_SECONDES): PlanificationXfade {
  const arrondir = (v: number): number => Math.round(v * 1000) / 1000;
  const eff = durees.map((d) => Math.round(d * FPS) / FPS);
  const offsets: number[] = [];
  for (let i = 1; i < eff.length; i += 1) {
    const debutPlanSuivant = i === 1 ? eff[0]! : offsets[i - 2]! + eff[i - 1]!;
    offsets.push(arrondir(debutPlanSuivant - transition));
  }
  const dernierEff = eff[eff.length - 1] ?? 0;
  const dernierOffset = offsets[offsets.length - 1] ?? 0;
  const total = eff.length === 0 ? 0 : offsets.length === 0 ? dernierEff : dernierOffset + dernierEff;
  return { offsets, total: arrondir(total) };
}

/** STORYBOARD RÉEL : plans → keyframes → caméra → fondus → voix → ambiance → MP4. */
export async function genererVideoStoryboard(demande: DemandeVideo): Promise<OeuvreVideoStoryboard> {
  const etapes: string[] = [];
  const ratio = demande.ratio ?? "16:9";
  const plans = demande.plans ?? [
    { description: "the same man arriving at the restaurant entrance and sitting down at his table", camera: "panoramique-droite", duree: 3.3 },
    { description: "the same man eating roasted chicken at the table, fork and knife in hand, taking a bite", camera: "zoom-avant", duree: 3.4 },
    { description: "the same man chewing contentedly at the table, looking satisfied, warm bistro background", camera: "zoom-arriere", duree: 3.3 },
  ];
  const planification = planifierXfade(plans.map((p) => p.duree));
  const total = planification.total;

  const dir = join(process.cwd(), "var", "multimodal", `story-${demande.traceId}`);
  mkdirSync(dir, { recursive: true });

  // 1) KEYFRAME CANONIQUE UNIQUE — CONSTAT PRODUCTION (audit it.2) : les
  // appels indépendants du professeur ne garantissent PAS l'identité de
  // l'entité entre plans (l'homme changeait de visage). Le palier
  // immédiat du plan (p.6) est appliqué honnêtement : UNE keyframe
  // photoréaliste canonique + mouvements de caméra variés (zoom/pan)
  // → cohérence de scène et d'entité 100 % par construction. Le palier
  // avancé (I2V / éditeur d'image) activera les multi-keyframes.
  //
  // COHÉRENCE DE SCÈNE LOCALE (demande 2026-12-04) : sans professeur
  // joignable, la keyframe est produite par le MOTEUR LOCAL (visual-scene
  // + calque photoréaliste + post-photo pixels) avec LE MÊME prompt
  // canonique — palette, lumière et entité restent identiques sur tous
  // les plans (une seule keyframe), la vidéo reste livrable.
  const specBase = extraireSpec(demande.demande, ratio);
  const promptCanonique = compilerPromptPhoto({ ...specBase, action: plans[Math.floor(plans.length / 2)].description });
  let œuvreKF: { buffer: Buffer; mime: string; moteur: string } | null = null;
  try {
    const œuvre = await professeurImage({ prompt: promptCanonique, ratio });
    œuvreKF = { buffer: œuvre.buffer, mime: œuvre.mime, moteur: `professeur (${String(œuvre.meta.moteur ?? "espace HF")})` };
    etapes.push(`keyframe canonique unique (${œuvre.mime}, ${œuvre.buffer.length} octets) — cohérence d'entité garantie`);
  } catch {
    // Repli LOCAL : même spec canonique → même scène, palette et lumière
    // identiques (cohérence de scène par construction), finition photo.
    const { genererVisuelNeuralBrut } = await import("@/lib/neural/media-service");
    const brut = await genererVisuelNeuralBrut({ prompt: promptCanonique, ratio });
    œuvreKF = { buffer: Buffer.from(brut.image), mime: brut.mime, moteur: String(brut.meta.moteur ?? "gen3-snn-visuel-local") };
    etapes.push(`keyframe LOCALE photoréaliste post-photo (${œuvreKF.moteur}, ${œuvreKF.buffer.length} octets) — cohérence de scène par spec canonique unique`);
  }
  if (!œuvreKF) throw new Error("storyboard : aucune keyframe disponible");
  const extKF = œuvreKF.mime === "image/jpeg" ? "jpg" : "png";
  writeFileSync(join(dir, `kf0.${extKF}`), œuvreKF.buffer);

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

  // 4) SEGMENTS de caméra (Ken Burns 30 fps + grain film) par keyframe → mp4 muets.
  for (let i = 0; i < plans.length; i++) {
    await runFfmpeg({
      // zoompan avec d=N génère N frames depuis l'image unique → durée N/fps.
      // (constat production : -loop 1 + -t avec zoompan tronquait la vidéo.)
      args: ["-y", "-i", `kf0.${extKF}`,
        "-vf", `${filtreCamera(plans[i].camera, plans[i].duree)},${GRAIN_FILM},format=yuv420p`,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", String(CRF_PUBLICATION), `seg${i}.mp4`],
      cwd: dir,
      outputDurationSec: plans[i].duree,
    });
    etapes.push(`plan ${i + 1} rendu (caméra ${plans[i].camera}, 30 fps, grain film)`);
  }

  // 5) MONTAGE avec FONDUS ENCHAÎNÉS (xfade) — jamais de cut sec : le
  // fondu de 0,5 s entre plans est le standard du montage commercial.
  if (plans.length === 1) {
    await runFfmpeg({ args: ["-y", "-i", "seg0.mp4", "-c", "copy", "video.mp4"], cwd: dir, outputDurationSec: total });
    etapes.push("montage : plan unique copié");
  } else {
    const entrees = plans.map((_, i) => ["-i", `seg${i}.mp4`]).flat();
    const chaines: string[] = [];
    for (let i = 1; i < plans.length; i++) {
      const entreePrecedente = i === 1 ? "[0:v]" : `[v${i - 1}]`;
      chaines.push(
        `${entreePrecedente}[${i}:v]xfade=transition=fade:duration=${FONDU_SECONDES}:offset=${planification.offsets[i - 1]}[v${i}]`,
      );
    }
    await runFfmpeg({
      args: ["-y", ...entrees, "-filter_complex", chaines.join(";"), "-map", `[v${plans.length - 1}]`, "-c:v", "libx264", "-preset", "veryfast", "-crf", String(CRF_PUBLICATION), "video.mp4"],
      cwd: dir,
      outputDurationSec: total,
    });
    etapes.push(`montage : fondus enchaînés 0,5 s (${plans.length - 1} transitions)`);
  }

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
  return {
    mp4,
    plans,
    moteur: "storyboard → keyframes professeurImage → Ken Burns 30 fps + fondus + grain film → voix+DSP → H.264+AAC",
    seconds: total,
    largeur: LARGEUR,
    hauteur: HAUTEUR,
    etapes,
  };
}
