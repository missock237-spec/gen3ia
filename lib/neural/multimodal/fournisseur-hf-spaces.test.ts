/**
 * Tests du fournisseur HF Spaces gratuit (P1b) — exécutant ZeroGPU sans token,
 * piloté par gen3. Fetch injectable : aucun appel réseau réel.
 */
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";

import {
  ErreurQuotaSpaces,
  FournisseurHfSpacesGratuit,
  noterAppelSpaces,
  quotaSpacesDisponible,
  tailleBorneeSpaces,
  type FetchSpace,
} from "./fournisseur-hf-spaces";

const appels: { url: string; init?: RequestInit }[] = [];

function corpsPoste(): { data: unknown[] } {
  const post = appels.find((a) => a.url.endsWith("/gradio_api/call/infer"));
  return JSON.parse(String((post?.init?.body as Buffer)?.toString?.() ?? post?.init?.body ?? "{}")) as { data: unknown[] };
}

/** Scénario complet : réservation → SSE complete → fichier WebP → PNG. */
function fetchScenarioHeureux(webp: Buffer): FetchSpace {
  return async (url, init) => {
    appels.push({ url, init });
    if (url.endsWith("/gradio_api/call/infer")) {
      return new Response(JSON.stringify({ event_id: "ev-123" }), { status: 200 });
    }
    if (url.includes("/gradio_api/call/infer/ev-123")) {
      const sse =
        'event: generating\ndata: [{"index":0,"eta":12.5}]\n\n' +
        'event: complete\ndata: [{"path":"/tmp/gradio/x/image.webp","url":"https://espace.hf.space/gradio_api/file=/tmp/gradio/x/image.webp","orig_name":"image.webp","meta":{"_type":"gradio.FileData"}}, 20261214]\n';
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    return new Response(new Uint8Array(webp), { status: 200, headers: { "Content-Type": "image/webp" } });
  };
}

afterEach(() => {
  appels.length = 0;
});

describe("tailleBorneeSpaces", () => {
  it("conserve 1024×1024", () => {
    expect(tailleBorneeSpaces(1024, 1024)).toEqual({ largeur: 1024, hauteur: 1024 });
  });
  it("borne le côté max à 1024 en gardant le ratio et les multiples de 16", () => {
    const t = tailleBorneeSpaces(768, 1344);
    expect(Math.max(t.largeur, t.hauteur)).toBeLessThanOrEqual(1024);
    expect(t.largeur % 16).toBe(0);
    expect(t.hauteur % 16).toBe(0);
    expect(t.largeur / t.hauteur).toBeCloseTo(768 / 1344, 1);
  });
});

describe("FournisseurHfSpacesGratuit — pilotage gen3", () => {
  const plan = {
    prompt: "Portrait photographique réaliste d'un homme adulte souriant",
    cadrage: "gros-plan",
    eclairage: "naturel",
    elements: [],
  } as unknown as Parameters<FournisseurHfSpacesGratuit["generer"]>[0];

  it("génère une image PNG réelle avec graine déterministe et prompt gen3", async () => {
    // Bruit de pixels réel : le WebP compressé puis reconverti dépasse la taille minimale
    const brut = Buffer.from(Array.from({ length: 128 * 128 * 3 }, () => Math.floor(Math.random() * 256)));
    const webp = await sharp(brut, { raw: { width: 128, height: 128, channels: 3 } })
      .webp({ quality: 90 })
      .toBuffer();
    const fournisseur = new FournisseurHfSpacesGratuit(fetchScenarioHeureux(webp), "https://espace-test.hf.space");
    const png = await fournisseur.generer(plan);

    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50); // PNG réel après conversion WebP
    expect(png.length).toBeGreaterThan(1000);
    expect(fournisseur.nom).toContain("gen3-hf-spaces-gratuit");

    const post = corpsPoste();
    expect(post.data.length).toBe(6);
    // Pilotage gen3 : prompt anglais enrichi (traduction du sujet FR)
    expect(String(post.data[0])).toContain("photograph");
    expect(String(post.data[0])).not.toMatch(/\b(d'un|une|le)\b/);
    // Graine déterministe (même prompt → même valeur) et randomize_seed false
    expect(Number(post.data[1])).toBeGreaterThan(0);
    expect(post.data[2]).toBe(false);
    // Tailles bornées multiples de 16
    expect(Number(post.data[3]) % 16).toBe(0);
    expect(Number(post.data[4]) % 16).toBe(0);
    // Pas du modèle schnell pilotés par gen3
    expect(Number(post.data[5])).toBe(4);
  });

  it("bascule honnêtement sur le quota ZeroGPU (event: error)", async () => {
    const fetchQuota: FetchSpace = async (url) => {
      appels.push({ url });
      if (url.endsWith("/gradio_api/call/infer")) {
        return new Response(JSON.stringify({ event_id: "ev-456" }), { status: 200 });
      }
      return new Response("event: error\ndata: You have exceeded your GPU quota\n", { status: 200 });
    };
    const fournisseur = new FournisseurHfSpacesGratuit(fetchQuota, "https://espace-test.hf.space");
    await expect(fournisseur.generer(plan)).rejects.toBeInstanceOf(ErreurQuotaSpaces);
  });

  it("échec honnête si le flux se termine sans complete", async () => {
    const fetchSansResultat: FetchSpace = async (url) => {
      appels.push({ url });
      if (url.endsWith("/gradio_api/call/infer")) {
        return new Response(JSON.stringify({ event_id: "ev-789" }), { status: 200 });
      }
      return new Response('event: heartbeat\ndata: {"msg":"process_starts"}\n', { status: 200 });
    };
    const fournisseur = new FournisseurHfSpacesGratuit(fetchSansResultat, "https://espace-test.hf.space");
    await expect(fournisseur.generer(plan)).rejects.toThrow(/sans résultat/);
  });
});

describe("quota local Spaces (fenêtre glissante)", () => {
  it("refuse au-delà du quota puis libère après la fenêtre", () => {
    let maintenant = 1_000_000;
    const horloge = () => maintenant;
    for (let i = 0; i < 8; i++) {
      expect(quotaSpacesDisponible("u1", horloge)).toBe(true);
      noterAppelSpaces("u1", horloge);
    }
    expect(quotaSpacesDisponible("u1", horloge)).toBe(false);
    // autre utilisateur non affecté
    expect(quotaSpacesDisponible("u2", horloge)).toBe(true);
    // une heure plus tard : la fenêtre libère
    maintenant += 3_600_001;
    expect(quotaSpacesDisponible("u1", horloge)).toBe(true);
  });
});
