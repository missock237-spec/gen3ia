/**
 * Tests du client VISION AVANCÉE gen3 (profondeur Depth-Anything + segments
 * SAM via le moteur-vision du VPS) — fetch injectable, hors ligne.
 */
import { describe, expect, it } from "vitest";

import { analyserImageAvancee, resumeVision, type FetchVision } from "./vision-avancee";

const IMAGE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(1500)]);

describe("analyserImageAvancee", () => {
  it("envoie l'image en base64 au service /vision et renvoie l'analyse complète", async () => {
    let corpsRecu = "";
    const fetch: FetchVision = async (url, init) => {
      expect(url.endsWith("/vision")).toBe(true);
      corpsRecu = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          ok: true,
          profondeur: { carte_base64: "AAA=", taille: [512, 512], duree_s: 12.1, modele: "depth-anything/Depth-Anything-V2-Small-hf" },
          segments: {
            segments: [{ aire: 90000, boite: [10, 20, 300, 400], score_iou: 0.92 }],
            nombre_segments: 1,
            duree_s: 18.4,
            modele: "facebook/sam-vit-base",
          },
        }),
        { status: 200 },
      );
    };
    const analyse = await analyserImageAvancee({ buffer: IMAGE }, fetch);
    const demande = JSON.parse(corpsRecu) as { image_base64: string; profondeur: boolean; segments: boolean };
    expect(demande.profondeur).toBe(true);
    expect(demande.segments).toBe(true);
    expect(Buffer.from(demande.image_base64, "base64").length).toBe(IMAGE.length);
    expect(analyse.segments?.nombre_segments).toBe(1);
    expect(analyse.segments?.segments?.[0].score_iou).toBe(0.92);
  });

  it("échec honnête si le service refuse (503 single-flight, 500 réel)", async () => {
    const occupe: FetchVision = async () => new Response("busy", { status: 503 });
    await expect(analyserImageAvancee({ buffer: IMAGE }, occupe)).rejects.toThrow(/occupé/);
    const reel: FetchVision = async () => new Response("boom", { status: 500 });
    await expect(analyserImageAvancee({ buffer: IMAGE }, reel)).rejects.toThrow(/HTTP 500/);
  });

  it("échec honnête si l'image source est trop petite", async () => {
    await expect(analyserImageAvancee({ buffer: Buffer.alloc(10) }, async () => new Response("x", { status: 200 }))).rejects.toThrow(/trop petite/);
  });
});

describe("resumeVision", () => {
  it("résume l'analyse sans les cartes brutes (orchestration gen3 compacte)", () => {
    const resume = resumeVision({
      profondeur: { modele: "depth-anything/Depth-Anything-V2-Small-hf", duree_s: 12, taille: [512, 512] },
      segments: { nombre_segments: 3, modele: "facebook/sam-vit-base", duree_s: 18, segments: [{ aire: 1, boite: [0, 0, 10, 10] as [number, number, number, number], score_iou: 0.9 }] },
    });
    expect(JSON.stringify(resume)).not.toContain("carte_base64");
    expect((resume.segments as { nombre: number }).nombre).toBe(3);
  });

  it("préserve les erreurs traçables par branche (profondeur vs segments)", () => {
    const resume = resumeVision({ profondeur: { erreur: "poids absents" } });
    expect((resume.profondeur as { erreur: string }).erreur).toBe("poids absents");
  });
});
