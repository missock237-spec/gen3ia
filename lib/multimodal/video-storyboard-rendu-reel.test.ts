/**
 * TEST DE RENDU RÉEL — storyboard photoréaliste de bout en bout.
 *
 * RÉALISME COMMERCIAL (demande 2026-12-03) : ce test exécute la CHAÎNE
 * FFMPEG COMPLÈTE du storyboard (keyframe → zoompan 30 fps + grain film →
 * fondus xfade aux offsets planifiés → voix + ambiance DSP → mixage AAC)
 * et VÉRIFIE le MP4 livré avec ffprobe (durée exacte du montage fondu,
 * flux H.264 30 fps, flux AAC).
 *
 * Hermétique : l'image keyframe et la voix sont MOCKÉES par des sorties
 * RÉELLES locales (JPEG sharp + WAV synthèse paramétrique) — aucun réseau,
 * aucun professeur externe. Seul ffmpeg est réel.
 *
 * Coût CPU (~15-30 s de rendu 720p) : ce test est GARDÉ derrière
 * GEN3_TEST_RENDU_REEL=1 et s'auto-désactive sinon (jamais dans le run
 * unitaire standard). Exécution :
 *   GEN3_TEST_RENDU_REEL=1 npx vitest run lib/multimodal/video-storyboard-rendu-reel.test.ts
 */
import { describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";

const execFileAsync = promisify(execFile);

const RENDU_REEL = process.env.GEN3_TEST_RENDU_REEL === "1";

/** Keyframe photoréaliste FACTICE mais réelle : dégradé + bruit 1280×720
 *  (résolution exacte du storyboard — zoompan opère dessus). */
async function keyframeReelle(): Promise<Buffer> {
  const largeur = 1280, hauteur = 720;
  const grad = Buffer.alloc(largeur * hauteur * 3);
  for (let y = 0; y < hauteur; y += 1) {
    for (let x = 0; x < largeur; x += 1) {
      const i = (y * largeur + x) * 3;
      grad[i] = (x * 255) / largeur;
      grad[i + 1] = (y * 255) / hauteur;
      grad[i + 2] = ((x * y) % 127) * 2;
    }
  }
  return sharp(grad, { raw: { width: largeur, height: hauteur, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();
}

describe.skipIf(!RENDU_REEL)("rendu réel du storyboard (GEN3_TEST_RENDU_REEL=1)", () => {
  it("produit un MP4 H.264 30 fps + AAC de 9,0 s (3 plans, 2 fondus 0,5 s)", { timeout: 180_000 }, async () => {
    // Mocks hermétiques AVANT l'import du module testé.
    vi.doMock("@/lib/neural/professeur-media", () => ({
      professeurImage: async () => ({
        buffer: await keyframeReelle(),
        mime: "image/jpeg",
        meta: { moteur: "mock-keyframe-reelle", echafaudage: true },
      }),
    }));
    const { genererSon } = await import("@/lib/multimodal/sons");
    vi.doMock("@/lib/multimodal/voix-kokoro", () => ({
      genererVoix: async () => {
        const wav = genererSon("tonal", { graine: 42, duree: 4 });
        return { wav, moteur: "kokoro-local-82M", seconde: 4 };
      },
    }));
    const { genererVideoStoryboard } = await import("@/lib/multimodal/video-storyboard");

    const œuvre = await genererVideoStoryboard({
      demande: "un homme au restaurant",
      texteVoix: "Je suis au restaurant.",
      traceId: `reel-${Date.now()}`,
    });

    // Durée EXACTE du montage fondu : Σ(3.3+3.4+3.3) − 2×0.5 = 9,0 s.
    expect(œuvre.seconds).toBe(9.0);
    expect(œuvre.plans.length).toBe(3);
    expect(œuvre.mp4.length).toBeGreaterThan(50_000);
    expect(œuvre.etapes.some((e) => e.includes("fondus enchaînés"))).toBe(true);
    expect(œuvre.etapes.some((e) => e.includes("30 fps"))).toBe(true);

    // Vérification ffprobe du MP4 livré (durée, codecs, fps).
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "gen3ia-mp4-"));
    const chemin = join(dir, "final.mp4");
    await writeFile(chemin, œuvre.mp4);
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-print_format", "json", "-show_format", "-show_streams", chemin,
    ]);
    const sonde = JSON.parse(stdout) as {
      format: { duration: string };
      streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate?: string }>;
    };
    const duree = Number(sonde.format.duration);
    expect(duree).toBeGreaterThan(8.6); // tolérance conteneur (9,0 s exactes)
    expect(duree).toBeLessThan(9.4);
    const video = sonde.streams.find((s) => s.codec_type === "video");
    const audio = sonde.streams.find((s) => s.codec_type === "audio");
    expect(video?.codec_name).toBe("h264");
    expect(video?.width).toBe(1280);
    expect(video?.height).toBe(720);
    expect(video?.avg_frame_rate).toBe("30/1");
    expect(audio?.codec_name).toBe("aac");
  });
});
