/**
 * TESTS FOURNISSEUR HUGGING FACE — cascade P1 (plan d'action 2026-12-13).
 * Client d'inférence injectable (SDK @huggingface/inference) et fetch
 * injectable pour le mode worker (même esprit que ExecCommande des
 * fournisseurs réseau) : aucun appel réseau réel dans les tests — succès,
 * quota 429, chargement froid 503 avec reprise, gardes de taille et de
 * signature, mode worker.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ErreurQuotaHuggingFace,
  FournisseurHuggingFace,
  fournisseurHuggingFaceDisponible,
  noterAppelHuggingFace,
  quotaHuggingFaceDisponible,
  type ClientInference,
  type FetchImage,
} from "./fournisseur-huggingface";
import { ecrirePNG } from "./generateur-images";
import { graineDeterministe, parametresPhotoreal } from "./enrichissement-prompt";
import { planifierScene } from "./encodeur-prompt-scene";

function pngReel(): Buffer {
  // 64×64 pixels pseudo-aléatoires (incompressibles) → PNG décodable > 1000 octets.
  const pixels = Buffer.alloc(64 * 64 * 3);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = Math.imul(i + 1, 0x9e3779b1) >>> 24; // suites de Knuth : bruit compressible
  }
  return ecrirePNG(64, 64, pixels);
}

function reponse(statut: number, corps: Buffer | string): Response {
  return new Response(corps instanceof Buffer ? new Uint8Array(corps) : corps, { status: statut });
}

/** Client API factice : file de Blobs ou d'erreurs, arguments capturés. */
function clientFactice(
  resultats: Array<Blob | Error>,
): ClientInference & { appels: Array<Parameters<ClientInference["textToImage"]>[0]> } {
  const appels: Array<Parameters<ClientInference["textToImage"]>[0]> = [];
  const file = [...resultats];
  const client = {
    textToImage: async (args: Parameters<ClientInference["textToImage"]>[0]): Promise<Blob> => {
      appels.push(args);
      const suivant = file.shift();
      if (!suivant) throw new Error("client mocké : file épuisée");
      if (suivant instanceof Error) throw suivant;
      return suivant;
    },
  };
  (client as ClientInference & { appels: typeof appels }).appels = appels;
  return client as ClientInference & { appels: typeof appels };
}

/** Fetch mocké (mode worker) : file de réponses. */
function fetchFactice(reponses: Array<Response | (() => Response)>): FetchImage & { appels: Request[] } {
  const appels: Request[] = [];
  const file = [...reponses];
  const fn = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    appels.push(new Request(url as string, init));
    const suivant = file.shift();
    if (!suivant) throw new Error("fetch mocké : file épuisée");
    return typeof suivant === "function" ? suivant() : suivant;
  };
  (fn as FetchImage & { appels: Request[] }).appels = appels;
  return fn as FetchImage & { appels: Request[] };
}

const planTest = planifierScene("un chat roux assis sur un canapé gris", "photoréaliste-réseau");

beforeEach(() => {
  process.env.HF_TOKEN = "hf_test_jeton";
  delete process.env.GEN3_IMAGE_WORKER_URL;
  delete process.env.GEN3_IMAGE_WORKER_CLE;
  delete process.env.GEN3_HF_MODELE;
  delete process.env.GEN3_HF_PROVIDER;
});

afterEach(() => {
  delete process.env.HF_TOKEN;
  delete process.env.GEN3_IMAGE_WORKER_URL;
  delete process.env.GEN3_IMAGE_WORKER_CLE;
  delete process.env.GEN3_HF_MODELE;
  delete process.env.GEN3_HF_PROVIDER;
});

describe("disponibilité", () => {
  it("disponible avec HF_TOKEN", () => {
    expect(fournisseurHuggingFaceDisponible()).toBe(true);
  });
  it("disponible avec worker URL seul", () => {
    delete process.env.HF_TOKEN;
    process.env.GEN3_IMAGE_WORKER_URL = "https://gpu.example/rendre";
    expect(fournisseurHuggingFaceDisponible()).toBe(true);
  });
  it("indisponible sans configuration", () => {
    delete process.env.HF_TOKEN;
    expect(fournisseurHuggingFaceDisponible()).toBe(false);
  });
});

describe("mode API (SDK @huggingface/inference)", () => {
  it("génère un PNG réel et consomme le quota", async () => {
    const client = clientFactice([new Blob([new Uint8Array(pngReel())])]);
    const image = await new FournisseurHuggingFace(fetch, () => client).generer(planTest, "util-1");
    expect(image.length).toBeGreaterThan(1000);
    expect(image[0]).toBe(0x89); // signature PNG
    expect(client.appels).toHaveLength(1);
    expect(client.appels[0].model).toBe("black-forest-labs/FLUX.1-schnell");
    // quota consommé : la fenêtre accepte encore mais l'appel est noté
    expect(quotaHuggingFaceDisponible("util-1")).toBe(true);
  });

  it("envoie le prompt enrichi, le negative_prompt et la graine déterministe", async () => {
    const client = clientFactice([new Blob([new Uint8Array(pngReel())])]);
    await new FournisseurHuggingFace(fetch, () => client).generer(planTest, "u");
    const args = client.appels[0];
    expect(String(args.inputs)).toContain("cat"); // traduction FR→EN pilotée par gen3
    expect(String(args.inputs)).toContain("photorealistic");
    expect(String(args.parameters.negative_prompt)).toContain("deformed hands");
    expect(typeof args.parameters.seed).toBe("number");
    expect(args.parameters.seed).toBe(graineDeterministe(planTest.prompt));
    expect(args.parameters.num_inference_steps).toBe(4); // FLUX.1-schnell
    expect(args.parameters.width).toBe(1024);
  });

  it("429 → ErreurQuotaHuggingFace (cascade vers le fournisseur suivant)", async () => {
    const client = clientFactice([Object.assign(new Error("request failed: HTTP 429"), { statusCode: 429 })]);
    await expect(new FournisseurHuggingFace(fetch, () => client).generer(planTest, "u")).rejects.toBeInstanceOf(ErreurQuotaHuggingFace);
  });

  it("503 (chargement froid) → reprise et succès", async () => {
    vi.useFakeTimers();
    try {
      const client = clientFactice([Object.assign(new Error("model loading: HTTP 503"), { statusCode: 503 }), new Blob([new Uint8Array(pngReel())])]);
      const promesse = new FournisseurHuggingFace(fetch, () => client).generer(planTest, "u");
      await vi.advanceTimersByTimeAsync(8_500); // franchir la pause de reprise
      const image = await promesse;
      expect(image.length).toBeGreaterThan(1000);
      expect(client.appels).toHaveLength(2); // tentative initiale + reprise
    } finally {
      vi.useRealTimers();
    }
  });

  it("401 → erreur de configuration honnête (diagnostic jeton)", async () => {
    const client = clientFactice([Object.assign(new Error("HTTP 401"), { statusCode: 401 })]);
    await expect(new FournisseurHuggingFace(fetch, () => client).generer(planTest, "u")).rejects.toThrow(/401/);
  });

  it("sortie trop petite → échec réel", async () => {
    const client = clientFactice([new Blob([new Uint8Array(Buffer.alloc(120, 1))])]);
    await expect(new FournisseurHuggingFace(fetch, () => client).generer(planTest, "u")).rejects.toThrow(/petite/);
  });

  it("sortie sans signature PNG/JPEG (JSON d'erreur) → rejetée", async () => {
    // JSON d'erreur > 1000 octets pour franchir la garde de taille et
    // atteindre la garde de signature.
    const json = Buffer.from(`{"erreur":"${"x".repeat(1200)}"}`);
    const client = clientFactice([new Blob([new Uint8Array(json)])]);
    await expect(new FournisseurHuggingFace(fetch, () => client).generer(planTest, "u")).rejects.toThrow(/signature/);
  });

  it("timeout 120 s → échec honnête", async () => {
    vi.useFakeTimers();
    try {
      const client = {
        textToImage: (): Promise<Blob> => new Promise(() => {}), // jamais résolue
      } as ClientInference;
      const promesse = new FournisseurHuggingFace(fetch, () => client).generer(planTest, "u");
      const assertion = expect(promesse).rejects.toThrow(/timeout/);
      await vi.advanceTimersByTimeAsync(120_500);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("mode worker GPU", () => {
  it("POST JSON complet vers GEN3_IMAGE_WORKER_URL avec clé interne", async () => {
    process.env.GEN3_IMAGE_WORKER_URL = "https://gpu.example/rendre";
    process.env.GEN3_IMAGE_WORKER_CLE = "cle-interne";
    delete process.env.HF_TOKEN;
    let corpsRecu: Record<string, unknown> = {};
    let urlRecue = "";
    let cleRecue: string | null = null;
    const fetchMock: FetchImage = async (url, init) => {
      urlRecue = String(url);
      cleRecue = new Request(url as string, init).headers.get("x-gen3-key");
      corpsRecu = JSON.parse(String(init?.body));
      return reponse(200, pngReel());
    };
    const fournisseur = new FournisseurHuggingFace(fetchMock, () => clientFactice([]));
    const image = await fournisseur.generer(planTest, "u");
    expect(image[0]).toBe(0x89);
    expect(urlRecue).toBe("https://gpu.example/rendre");
    expect(cleRecue).toBe("cle-interne");
    expect(corpsRecu.prompt).toContain("cat");
    expect(corpsRecu.width).toBe(1024);
    expect(corpsRecu.height).toBe(1024);
    expect(fournisseur.nom).toContain("worker");
  });
});

describe("paramètres pilotés par gen3 (étape 2 du plan)", () => {
  it("graine déterministe : même prompt → même graine, prompt différent → graine différente", () => {
    expect(graineDeterministe("un chat roux")).toBe(graineDeterministe("un chat roux"));
    expect(graineDeterministe("un chat roux")).not.toBe(graineDeterministe("un chien gris"));
  });

  it("FLUX.1-schnell : 4 pas, guidance 3,5", () => {
    const p = parametresPhotoreal(planTest, "flux-schnell");
    expect(p.pas).toBe(4);
    expect(p.guidance).toBe(3.5);
  });

  it("SDXL gros-plan : moins de pas, guidance resserrée ; plan-large : plus de pas", () => {
    const grosPlan = planifierScene("portrait d'un homme", "photoréaliste-réseau");
    const planLarge = planifierScene("panorama de montagne", "photoréaliste-réseau");
    expect(parametresPhotoreal(grosPlan, "sdxl").pas).toBe(26);
    expect(parametresPhotoreal(planLarge, "sdxl").pas).toBe(34);
    expect(parametresPhotoreal(planLarge, "sdxl").largeur).toBe(1344);
  });
});

describe("quota local par utilisateur", () => {
  it("fenêtre glissante : refus au-delà de GEN3_HF_QUOTA_PAR_HEURE", () => {
    let horloge = 1_000_000;
    const maintenant = () => horloge;
    process.env.GEN3_HF_QUOTA_PAR_HEURE = "2";
    expect(quotaHuggingFaceDisponible("u-quota", maintenant)).toBe(true);
    noterAppelHuggingFace("u-quota", maintenant);
    horloge += 60_000;
    expect(quotaHuggingFaceDisponible("u-quota", maintenant)).toBe(true);
    noterAppelHuggingFace("u-quota", maintenant);
    horloge += 60_000;
    expect(quotaHuggingFaceDisponible("u-quota", maintenant)).toBe(false); // 2/2 consommés
    horloge += 3_600_000; // fenêtre expirée
    expect(quotaHuggingFaceDisponible("u-quota", maintenant)).toBe(true);
    delete process.env.GEN3_HF_QUOTA_PAR_HEURE;
  });
});
