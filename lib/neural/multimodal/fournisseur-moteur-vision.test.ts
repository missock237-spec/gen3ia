/**
 * Tests du fournisseur MOTEUR-VISION (P0, moteur principal) — fetch injectable,
 * aucun appel réseau réel. Garde honnête : réponse invalide → exception → la
 * cascade bascule sur le moteur de repli.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  FournisseurMoteurVision,
  moteurVisionDisponible,
  reinitialiserCacheSante,
  type FetchMoteurVision,
} from "./fournisseur-moteur-vision";
import { planifierScene } from "./encodeur-prompt-scene";

const PNG_OK = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(1200)]);

function fetchSante(ok: boolean, poids: Record<string, boolean> = { base_tsx: true }): FetchMoteurVision {
  return async (url) => {
    if (url.endsWith("/sante")) {
      return new Response(JSON.stringify({ ok, poids }), { status: ok ? 200 : 500 });
    }
    return new Response("non attendu", { status: 404 });
  };
}

afterEach(() => reinitialiserCacheSante());

describe("moteurVisionDisponible", () => {
  it("renvoie true quand le service répond et que le moteur enfant est en place", async () => {
    expect(await moteurVisionDisponible(fetchSante(true))).toBe(true);
  });

  it("renvoie false si le poids base (tsx) est absent — cascade immédiate", async () => {
    expect(await moteurVisionDisponible(fetchSante(true, { base_tsx: false }))).toBe(false);
  });

  it("renvoie false sans lever si le service est mort (localhost)", async () => {
    const mort: FetchMoteurVision = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(await moteurVisionDisponible(mort)).toBe(false);
  });
});

describe("FournisseurMoteurVision.generer", () => {
  it("pilotage gen3 : prompt anglais enrichi envoyé au service, PNG décodé", async () => {
    let corpsRecu = "";
    const fetch: FetchMoteurVision = async (url, init) => {
      expect(url.endsWith("/generer")).toBe(true);
      corpsRecu = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          png_base64: PNG_OK.toString("base64"),
          octets: PNG_OK.length,
          meta: { score_final: 78.5, boucle: { seuil_atteint: true, essais: [{ essai: 1, score: 78.5 }] } },
        }),
        { status: 200 },
      );
    };
    const fournisseur = new FournisseurMoteurVision(fetch);
    const png = await fournisseur.generer(planifierScene("un renard roux dans la forêt"));
    expect(png.length).toBe(PNG_OK.length);
    const demande = JSON.parse(corpsRecu) as { prompt: string };
    expect(demande.prompt).toContain("fox"); // traduction/enrichissement anglais réel
    expect(fournisseur.derniereMeta.score_final).toBe(78.5);
    expect(fournisseur.derniereMeta.seuil_atteint).toBe(true);
  });

  it("échec honnête 503 (single-flight) → la cascade repli prend le relais", async () => {
    const fetch: FetchMoteurVision = async () => new Response("occupé", { status: 503 });
    await expect(new FournisseurMoteurVision(fetch).generer(planifierScene("test"))).rejects.toThrow(/occupé/);
  });

  it("garde honnête : réponse sans image → exception (jamais de sortie simulée)", async () => {
    const fetch: FetchMoteurVision = async () => new Response(JSON.stringify({ erreur: "boom" }), { status: 500 });
    await expect(new FournisseurMoteurVision(fetch).generer(planifierScene("test"))).rejects.toThrow(/HTTP 500/);
  });

  it("garde PNG : image trop petite ou signature invalide → exception", async () => {
    const petite: FetchMoteurVision = async () =>
      new Response(JSON.stringify({ png_base64: Buffer.alloc(50).toString("base64") }), { status: 200 });
    await expect(new FournisseurMoteurVision(petite).generer(planifierScene("test"))).rejects.toThrow(/invalide/);
    const pasPng: FetchMoteurVision = async () =>
      new Response(JSON.stringify({ png_base64: Buffer.alloc(1500, 1).toString("base64") }), { status: 200 });
    await expect(new FournisseurMoteurVision(pasPng).generer(planifierScene("test"))).rejects.toThrow(/invalide/);
  });
});
