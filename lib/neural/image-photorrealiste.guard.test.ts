/**
 * GARDE IMAGE PHOTORÉALISTE (incidence réelle it.144, 2026-11-10, demande
 * propriétaire : « gen3 ne génère pas d'images photos réaliste… corrige sa
 * puis assure toi que gen3 le réalise bien en production » ; complété par
 * la demande RÉALISME COMMERCIAL 2026-12-03 : « génération réaliste prête
 * à être commercialisée »).
 *
 * Verrous :
 *  1. LE CONTRAT : professeurImage appelle POST /images/generations avec
 *     { prompt durci, size }, accepte base64 OU url, borne honnête
 *     (echafaudage: true, moteur nommé) ;
 *  2. LE TIMEOUT : 150 s génération + 120 s téléchargement (jamais 55 s) ;
 *  3. LE ROUTAGE : photoréaliste → professeur AVANT le WebGPU (WebGPU
 *     uniquement sans professeur — son repli serveur passe par le
 *     professeur) ;
 *  4. L'HONNÊTETÉ : l'outil image.generate nomme le moteur RÉEL
 *     (professeur photoréaliste / local abstrait « PAS photoréaliste ») ;
 *  5. LE RÉALISME COMMERCIAL : noyaux photo en ANGLAIS photographique
 *     (langue d'entraînement des moteurs), negative_prompt anti-artefact
 *     sur les moteurs qui l'acceptent, 8 pas FLUX (au lieu de 4), moteur
 *     supplémentaire SD3.5-Large-Turbo (negative prompt natif) et
 *     post-traitement qualité systématique (polirImageRealiste — meta
 *     `poli` honnête).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { ConfigurationProfesseur } from "@/lib/neural/professeur-media";

const RACINE = path.join(import.meta.dirname, "..");

function lire(relatif: string): string {
  return readFileSync(path.join(RACINE, relatif), "utf8");
}

const CONFIG_FICTIVE: ConfigurationProfesseur = {
  baseUrl: "https://passerelle.exemple",
  apiKey: "cle-de-test-fictive",
};

async function professeurFrais(surcharge: Partial<ConfigurationProfesseur> = {}) {
  vi.stubEnv("ZAI_CONFIG_JSON", JSON.stringify({ ...CONFIG_FICTIVE, ...surcharge }));
  vi.resetModules();
  return import("@/lib/neural/professeur-media");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("durcirPromptImage — sujet INTACT, rendu photo ajouté", () => {
  it("ajoute les noyaux photoréalistes en ANGLAIS quand le prompt est neutre", async () => {
    const { durcirPromptImage } = await professeurFrais();
    const durci = durcirPromptImage("un homme assis sur un arbre");
    expect(durci.startsWith("un homme assis sur un arbre")).toBe(true);
    expect(durci).toContain("photorealistic photograph");
    expect(durci).toContain("natural lighting, sharp focus, realistic depth of field");
    expect(durci).toContain("fine natural textures, high detail, professional photography");
  });

  it("ne duplique PAS la mention photo quand elle est déjà là (sujet intact)", async () => {
    const { durcirPromptImage } = await professeurFrais();
    const durci = durcirPromptImage("un homme sur un arbre ultra-réaliste");
    expect(durci.startsWith("un homme sur un arbre ultra-réaliste")).toBe(true);
    expect(durci).not.toContain("photorealistic photograph");
    expect((durci.match(/ultra[- ]?r[eé]aliste/g) ?? []).length).toBe(1);
  });

  it("borne la longueur (1200 caractères max)", async () => {
    const { durcirPromptImage } = await professeurFrais();
    const durci = durcirPromptImage("scène ".repeat(400));
    expect(durci.length).toBeLessThanOrEqual(1200);
  });

  it("NEGATIF_IMAGE_REALISME : interdit watermark, texte, anatomie fautive et cartoon", async () => {
    const { NEGATIF_IMAGE_REALISME } = await professeurFrais();
    expect(NEGATIF_IMAGE_REALISME).toContain("no watermark");
    expect(NEGATIF_IMAGE_REALISME).toContain("no text overlay");
    expect(NEGATIF_IMAGE_REALISME).toContain("no deformed anatomy");
    expect(NEGATIF_IMAGE_REALISME).toContain("no cartoonish");
  });
});

describe("professeurImage — contrat gateway (fetch mocké)", () => {
  it("POST /images/generations avec prompt durci + size ; base64 accepté ; méta honnête ; polissage honnête (flux test trop court → poli false)", async () => {
    let corpsReçu: Record<string, unknown> | null = null;
    let urlAppelée = "";
    vi.stubGlobal("fetch", (async (url: string | URL, init?: RequestInit) => {
      urlAppelée = String(url);
      corpsReçu = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const png1x1 = Buffer.concat([
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
          "base64",
        ),
        Buffer.alloc(2048, 7), // > seuil 1024 octets (garde anti-réponse vide)
      ]);
      return new Response(JSON.stringify({ data: [{ base64: png1x1.toString("base64") }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch);

    const { professeurImage } = await professeurFrais();
    const œuvre = await professeurImage({ prompt: "un homme assis sur un arbre", ratio: "3:2" });
    expect(urlAppelée).toBe("https://passerelle.exemple/images/generations");
    expect(String(corpsReçu!["prompt"])).toContain("un homme assis sur un arbre");
    expect(corpsReçu!["prompt"]).toContain("photorealistic photograph");
    expect(corpsReçu!["size"]).toBe("1248x832"); // 3:2
    expect(œuvre.buffer.length).toBeGreaterThan(0);
    expect(œuvre.meta["echafaudage"]).toBe(true);
    expect(œuvre.meta["moteur"]).toBe("professeur-image-temporaire");
    // Honnêteté du polissage : flux de test (< 4096 o) livré BRUT, poli false.
    expect(œuvre.meta["poli"]).toBe(false);
  });

  it("gateway 503 + pas de hfToken → erreur honnête agrégée (jamais de média faux)", async () => {
    vi.stubGlobal(
      "fetch",
      (async () =>
        new Response(JSON.stringify({ error: "surcharge" }), { status: 503 })) as unknown as typeof fetch,
    );
    const { professeurImage } = await professeurFrais();
    // 503 = passerelle injoignable (sonde) → échelle épuisée sans hfToken :
    // l'erreur honnête liste les moteurs essayés.
    await expect(professeurImage({ prompt: "test" })).rejects.toThrow(/Aucun moteur d'image disponible/);
  });

  it("HF router : negative_prompt anti-artefact transmis (réalisme commercial)", async () => {
    let corpsRouter: Record<string, unknown> | null = null;
    vi.stubGlobal("fetch", (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("https://passerelle.exemple")) return new Response("", { status: 503 });
      if (u.startsWith("https://router.huggingface.co/")) {
        corpsRouter = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response('{"error":"Purchase pre-paid credits"}', { status: 402 });
      }
      return new Response("introuvable", { status: 404 });
    }) as typeof fetch);
    const { professeurImage } = await professeurFrais({ hfToken: "hf_test_fictif" });
    await expect(professeurImage({ prompt: "un arbre" })).rejects.toThrow(/Aucun moteur d'image disponible/);
    const parameters = (corpsRouter!["parameters"] ?? {}) as Record<string, unknown>;
    expect(String(parameters["negative_prompt"] ?? "")).toContain("no watermark");
  });
});

describe("VERROUS STRUCTURELS (balayage des sources)", () => {
  const sourceProfesseur = lire("neural/professeur-media.ts");
  const sourceEngineMedia = lire("domain/conversations/engine-media.ts");
  const sourceOutil = lire("tools/media/generate-image-neural.ts");

  it("timeout image = 150 s génération + 120 s téléchargement (jamais 55 s)", () => {
    // la section IMAGE porte les bornes corrigées
    expect(sourceProfesseur).toContain("150_000");
    expect(sourceProfesseur).toContain("120_000");
    expect(sourceProfesseur).toContain("incidence réelle it.144");
  });

  it("routage : photoréaliste → professeur d'abord (WebGPU seulement sans moteur image réel)", () => {
    expect(sourceEngineMedia).toContain(
      "looksLikePhotorealRequest(ctx.message) && !(await professeurImageDisponibleAsync())",
    );
    expect(sourceEngineMedia).toContain('from "@/lib/neural/professeur-media"');
  });

  it("outil image.generate honnête : deux modes nommés, local jamais prétendu photo", () => {
    expect(sourceOutil).toContain("IMAGE PHOTORÉALISTE RÉELLE via le professeur média temporaire");
    expect(sourceOutil).toContain("JAMAIS photoréaliste — signalé");
    expect(sourceOutil).toContain('moteur.startsWith("professeur")');
    expect(sourceOutil).toContain("PAS photoréaliste");
    // l'ancien label menteur est interdit
    expect(sourceOutil.includes("aucune IA externe")).toBe(false);
  });

  it("réalisme commercial : polissage qualité branché sur TOUTE image du professeur", () => {
    expect(sourceProfesseur).toContain("polirImageRealiste");
    expect(lire("neural/image-qualite.ts")).toContain("export async function polirImageRealiste");
  });
});

describe("professeurImageEspaceSd35Turbo — contrat gradio HF (negative prompt natif)", () => {
  const SSE_COMPLET =
    'event: complete\ndata: [{"path": "/tmp/gradio/x/image.png", "url": "https://stabilityai-stable-diffusion-3-5-large-turbo.hf.space/gradio_api/file=/tmp/gradio/x/image.png", "meta": {"_type": "gradio.FileData"}}]';

  function stubSd35(options: { sse?: string } = {}) {
    const appels: Array<{ url: string; init?: RequestInit }> = [];
    const png = Buffer.concat([
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
      Buffer.alloc(2048, 7),
    ]);
    vi.stubGlobal("fetch", (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      appels.push({ url: u, init });
      if (u.startsWith("https://passerelle.exemple")) {
        return new Response("indisponible", { status: 503 });
      }
      if (u.startsWith("https://router.huggingface.co/")) {
        return new Response('{"error":"Purchase pre-paid credits"}', { status: 402 });
      }
      if (u === "https://stabilityai-stable-diffusion-3-5-large-turbo.hf.space/gradio_api/call/infer") {
        return new Response(JSON.stringify({ event_id: "s1" }), { status: 200 });
      }
      if (u.includes("/gradio_api/call/infer/s1")) {
        return new Response(options.sse ?? SSE_COMPLET, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      if (u.includes("/gradio_api/file=")) {
        return new Response(new Uint8Array(png), { status: 200 });
      }
      return new Response("introuvable", { status: 404 });
    }) as typeof fetch);
    return appels;
  }

  it("contrat gradio : [prompt durci, négatif, 0, true, W, H, guidance 0, 4 pas], Bearer, méta honnête", async () => {
    const appels = stubSd35();
    const { professeurImage, NEGATIF_IMAGE_REALISME } = await professeurFrais({ hfToken: "hf_test_fictif" });
    const œuvre = await professeurImage({ prompt: "un homme assis sur un arbre", ratio: "3:2" });
    const lancement = appels.find((a) => a.url.endsWith("/gradio_api/call/infer"));
    const flux = appels.find((a) => a.url.includes("/call/infer/s1"));
    const fichier = appels.find((a) => a.url.includes("/gradio_api/file="));
    expect(lancement).toBeTruthy();
    expect(flux).toBeTruthy();
    expect(fichier).toBeTruthy();
    expect(String(lancement!.init?.headers?.Authorization ?? "")).toBe("Bearer hf_test_fictif");
    const corps = JSON.parse(String(lancement!.init?.body ?? "{}")) as { data: unknown[] };
    expect(corps.data[0]).toContain("un homme assis sur un arbre");
    expect(corps.data[0]).toContain("photorealistic photograph");
    expect(corps.data[1]).toBe(NEGATIF_IMAGE_REALISME); // socle anti-artefact intégral
    expect(corps.data[2]).toBe(0);
    expect(corps.data[3]).toBe(true);
    // Bornes sondées de l'espace : 512..1024 px, multiples de 8 — le ratio
    // 3:2 demandé (1248×832) est ramené dans la fenêtre (1024×680) ; le
    // ratio COMMERCIAL exact est restauré par polirImageRealiste.
    expect(corps.data[4]).toBe(1024);
    expect(corps.data[5]).toBe(680);
    expect(corps.data[6]).toBe(0.0);
    expect(corps.data[7]).toBe(4); // turbo
    expect(œuvre.meta["moteur"]).toBe("professeur-image-espace-sd35-turbo");
    expect(œuvre.meta["echafaudage"]).toBe(true);
    expect(œuvre.meta["espace"]).toBe("stabilityai/stable-diffusion-3.5-large-turbo");
    expect(œuvre.buffer.length).toBeGreaterThan(1024);
  });

  it("file d'attente « error » → échec honnête, cascade continue vers FLUX.1-schnell", async () => {
    const appels = stubSd35({ sse: "event: error\ndata: null" });
    const { professeurImage } = await professeurFrais({ hfToken: "hf_test_fictif" });
    // La cascade SD3.5 en échec retombe sur FLUX.1-schnell (lui aussi en
    // erreur dans ce stub) → erreur agrégée citant les DEUX espaces.
    await expect(professeurImage({ prompt: "un arbre" })).rejects.toThrow(
      /espace sd3\.5-turbo : .*espace hf : /,
    );
    expect(appels.some((a) => a.url.startsWith("https://black-forest-labs-flux-1-schnell.hf.space"))).toBe(true);
  });
});

describe("professeurImageEspace — contrat gradio HF Spaces (quota ZeroGPU du jeton)", () => {
  const SSE_COMPLET =
    'event: complete\ndata: [{"path": "/tmp/gradio/x/image.webp", "url": "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/file=/tmp/gradio/x/image.webp", "meta": {"_type": "gradio.FileData"}}]';

  function stubEspace(options: { sse?: string; statusFlux?: number; octets?: number } = {}) {
    const appels: Array<{ url: string; init?: RequestInit }> = [];
    const png = Buffer.concat([
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
      Buffer.alloc(options.octets ?? 2048, 7),
    ]);
    vi.stubGlobal("fetch", (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      appels.push({ url: u, init });
      if (u.startsWith("https://passerelle.exemple")) {
        return new Response("indisponible", { status: 503 }); // passerelle privée injoignable
      }
      if (u.startsWith("https://router.huggingface.co/")) {
        return new Response('{"error":"Purchase pre-paid credits"}', { status: 402 });
      }
      if (u === "https://stabilityai-stable-diffusion-3-5-large-turbo.hf.space/gradio_api/call/infer") {
        return new Response(JSON.stringify({ event_id: "s0" }), { status: 200 });
      }
      if (u.includes("/gradio_api/call/infer/s0")) {
        return new Response("event: error\ndata: null", { status: 200 }); // SD3.5 indispo → cascade
      }
      if (u === "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer") {
        return new Response(JSON.stringify({ event_id: "e1" }), { status: 200 });
      }
      if (u.includes("/gradio_api/call/infer/e1")) {
        return new Response(options.sse ?? SSE_COMPLET, {
          status: options.statusFlux ?? 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      if (u.includes("/gradio_api/file=")) {
        return new Response(new Uint8Array(png), { status: 200 });
      }
      return new Response("introuvable", { status: 404 });
    }) as typeof fetch);
    return appels;
  }

  it("contrat gradio : Bearer sur les 3 appels, data [prompt durci, 0, true, W, H, 8 pas], méta honnête", async () => {
    const appels = stubEspace();
    const { professeurImage } = await professeurFrais({ hfToken: "hf_test_fictif" });
    const œuvre = await professeurImage({ prompt: "un homme assis sur un arbre", ratio: "3:2" });
    // le POST FLUX précis (le POST SD3.5-Turbo, premier de la cascade, est
    // en erreur dans ce stub — on ne doit capturer QUE le lancement FLUX)
    const lancement = appels.find((a) => a.url === "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer");
    const flux = appels.find((a) => a.url.includes("/call/infer/e1"));
    const fichier = appels.find((a) => a.url.includes("/gradio_api/file="));
    expect(lancement).toBeTruthy();
    expect(flux).toBeTruthy();
    expect(fichier).toBeTruthy();
    // les 2 appels gradio portent le Bearer ; le téléchargement du fichier
    // généré est une URL publique (pas de Bearer requis)
    for (const a of [lancement!, flux!]) {
      expect(String(a.init?.headers?.Authorization ?? "")).toBe("Bearer hf_test_fictif");
    }
    const corps = JSON.parse(String(lancement!.init?.body ?? "{}")) as { data: unknown[] };
    expect(corps.data[0]).toContain("un homme assis sur un arbre");
    expect(corps.data[0]).toContain("photorealistic photograph");
    expect(corps.data[1]).toBe(0);
    expect(corps.data[2]).toBe(true);
    expect(corps.data[3]).toBe(1248); // 3:2
    expect(corps.data[4]).toBe(832);
    expect(corps.data[5]).toBe(8); // RÉALISME COMMERCIAL : 8 pas (au lieu de 4)
    expect(œuvre.meta["moteur"]).toBe("professeur-image-espace-flux-schnell");
    expect(œuvre.meta["echafaudage"]).toBe(true);
    expect(œuvre.meta["espace"]).toBe("black-forest-labs/FLUX.1-schnell");
    expect(œuvre.buffer.length).toBeGreaterThan(1024);
  });

  it("file d'attente « error » → échec honnête citant la marche espace (jamais de média faux)", async () => {
    stubEspace({ sse: "event: error\ndata: null" });
    const { professeurImage } = await professeurFrais({ hfToken: "hf_test_fictif" });
    await expect(professeurImage({ prompt: "un arbre photoréaliste" })).rejects.toThrow(
      /espace hf : espace gradio : file d'attente « error »/,
    );
  });

  it("event_id absent → échec honnête", async () => {
    const appels: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      appels.push({ url: u, init });
      if (u.startsWith("https://passerelle.exemple")) return new Response("", { status: 503 });
      if (u.startsWith("https://router.huggingface.co/")) return new Response("", { status: 402 });
      if (u.startsWith("https://stabilityai-stable-diffusion-3-5-large-turbo.hf.space")) return new Response("", { status: 503 });
      if (u.endsWith("/gradio_api/call/infer")) return new Response("{}", { status: 200 });
      return new Response("introuvable", { status: 404 });
    }) as typeof fetch);
    const { professeurImage } = await professeurFrais({ hfToken: "hf_test_fictif" });
    await expect(professeurImage({ prompt: "un arbre" })).rejects.toThrow(/event_id absent/);
  });

  it("échelle complète : passerelle + router + espace tous en échec → erreur agrégée citant les trois", async () => {
    stubEspace({ sse: "event: error\ndata: null" });
    const { professeurImage } = await professeurFrais({ hfToken: "hf_test_fictif" });
    await expect(professeurImage({ prompt: "un arbre" })).rejects.toThrow(
      /Aucun moteur d'image disponible — passerelle : .*hugging face : .*espace hf : /,
    );
  });
});
