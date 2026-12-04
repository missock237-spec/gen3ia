/**
 * TESTS DE RENDU RÉEL 100 % LOCAL — les ressources abstraites gen3 livrent
 * du commercial (demande 2026-12-04 : « même en utilisant les ressources
 * abstraites que gen3 fournit via son réseau neuronal, il doit produire
 * des résultats parfaits et prêts pour être commercialisés »).
 *
 * Ces tests exécutent la chaîne RÉELLE sans AUCUN professeur ni réseau :
 *   1. IMAGE — genererVisuelNeuralBrut (moteur scène + calque photoréaliste
 *      SVG + post-photo pixels) → JPEG livrable vérifié par sharp ;
 *   2. VIDÉO — genererVideoStoryboard SANS configuration professeur →
 *      keyframe LOCALE (cohérence de scène) → Ken Burns 30 fps + fondus →
 *      MP4 H.264+AAC vérifié par ffprobe.
 *
 * La voix est fournie par la synthèse paramétrique locale (WAV réel, zéro
 * réseau) pour rester hermétique. Coût CPU (~15-40 s) : GARDÉ derrière
 * GEN3_TEST_RENDU_REEL=1, auto-désactivé sinon. Exécution :
 *   GEN3_TEST_RENDU_REEL=1 npx vitest run lib/multimodal/local-rendu-reel.test.ts
 */
import { describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const RENDU_REEL = process.env.GEN3_TEST_RENDU_REEL === "1";

describe.skipIf(!RENDU_REEL)("rendu réel 100 % local (GEN3_TEST_RENDU_REEL=1)", () => {
  it("IMAGE locale : moteur scène + post-photo → JPEG 16:9 commercial", { timeout: 120_000 }, async () => {
    const { genererVisuelNeuralBrut } = await import("@/lib/neural/media-service");
    const brut = await genererVisuelNeuralBrut({
      prompt: "un coucher de soleil sur une plage tropicale avec des palmiers",
      ratio: "16:9",
    });
    // Moteur scène (le sujet est DESSINÉ) + finition photo pixel.
    expect(brut.meta["moteur"]).toBe("gen3-snn-visuel-v2-scene");
    expect(brut.meta["postPhoto"]).toBe(true);
    expect(brut.mime).toBe("image/jpeg");
    expect(brut.image.length).toBeGreaterThan(4096);
    // Livrable réellement vérifiable : dimensions du ratio + format JPEG.
    const sharp = (await import("sharp")).default;
    const meta = await sharp(brut.image).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(1280);
    expect(meta.height).toBe(720);
  });

  it("VIDÉO locale : keyframe post-photo + caméra 30 fps + fondus → MP4 H.264+AAC", { timeout: 240_000 }, async () => {
    // Voix hermétique : WAV réel de la synthèse paramétrique (zéro réseau).
    const { genererSon } = await import("@/lib/multimodal/sons");
    // Professeur FORCÉMENT absent : le chemin keyframe LOCALE est exercé
    // (le bac à sable peut contenir une configuration professeur valide —
    // le test doit prouver le repli local, pas le professeur).
    vi.doMock("@/lib/neural/professeur-media", () => ({
      professeurImage: async () => {
        throw new Error("professeur simulé indisponible (test 100 % local)");
      },
    }));
    vi.doMock("@/lib/multimodal/voix-kokoro", () => ({
      genererVoix: async () => {
        const wav = genererSon("tonal", { graine: 42, duree: 4 });
        return { wav, moteur: "kokoro-local-82M (voix polie)", seconde: 4 };
      },
    }));
    const { genererVideoStoryboard } = await import("@/lib/multimodal/video-storyboard");
    const œuvre = await genererVideoStoryboard({
      demande: "un coucher de soleil sur une plage tropicale",
      texteVoix: "Le soleil se couche sur la plage.",
      traceId: `local-${Date.now()}`,
    });

    // La keyframe est LOCALE (post-photo) — cohérence de scène par spec unique.
    expect(œuvre.etapes.some((e) => e.includes("keyframe LOCALE photoréaliste post-photo"))).toBe(true);
    expect(œuvre.seconds).toBe(9.0);
    expect(œuvre.mp4.length).toBeGreaterThan(50_000);

    // Vérification ffprobe du MP4 livré (durée, codecs, fps).
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "gen3ia-local-"));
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
    expect(duree).toBeGreaterThan(8.6);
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
