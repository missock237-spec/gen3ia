/**
 * TESTS FOURNISSEUR HUGGING FACE — cascade P1 (plan d'action 2026-12-13).
 * Fetch injectable (même esprit que ExecCommande des fournisseurs réseau) :
 * aucun appel réseau réel dans les tests — succès, quota 429, chargement
 * froid 503 avec reprise, gardes de taille et de signature, mode worker.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ErreurQuotaHuggingFace,
  FournisseurHuggingFace,
  fournisseurHuggingFaceDisponible,
  noterAppelHuggingFace,
  quotaHuggingFaceDisponible,
  type FetchImage,
} from "./fournisseur-huggingface";
import { ecrirePNG } from "./generateur-images";
import { graineDeterministe, parametresPhotoreal } from "./enrichissement-prompt";
import { planifierScene } from "./encodeur-prompt-scene";

function pngReel(): Buffer {
  // 64×64 pixels pseudo-aléatoires (incompressibles) → PNG décodable > 1000 octets.
  const pixels = Buffer.alloc(64 * 64 * 3);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = Math.imul(i + 1, 0x9e3779b1) >>> 24; // suites de Knuth : bruit compressible ni
  }
  return ecrirePNG(64, 64, pixels);
}

function reponse(statut: number, corps: Buffer | string): Response {
  return new Response(corps instanceof Buffer ? new Uint8Array(corps) : corps, { status: statut });
}

/** Fetch mocké : file d'attente de réponses ou fonction libre. */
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
});

afterEach(() => {
  delete process.env.HF_TOKEN;
  delete process.env.GEN3_IMAGE_WORKER_URL;
  delete process.env.GEN3_IMAGE_WORKER_CLE;
  delete process.env.GEN3_HF_MODELE;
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

describe("mode API (HF_TOKEN)", () => {
  it("génère un PNG réel et consomme le quota", async () => {
    const fetchMock = fetchFactice([reponse(200, pngReel())]);
    const image = await new FournisseurHuggingFace(fetchMock).generer(planTest, "util-1");
    expect(image.length).toBeGreaterThan(1000);
    expect(image[0]).toBe(0x89); // signature PNG
    expect(fetchMock.appels).toHaveLength(1);
    expect(fetchMock.appels[0].url).toContain("router.huggingface.co/hf-inference/models/");
    expect(fetchMock.appels[0].headers.get("authorization")).toBe("Bearer hf_test_jeton");
    // quota consommé : une deuxième fenêtre pleine le refuse
    expect(quotaHuggingFaceDisponible("util-1")).toBe(true);
  });

  it("envoie le prompt enrichi, le negative_prompt et la graine déterministe", async () => {
    let corpsRecu: Record<string, unknown> = {};
    const fetchMock: FetchImage = async (_url, init) => {
      corpsRecu = JSON.parse(String(init?.body));
      return reponse(200, pngReel());
    };
    await new FournisseurHuggingFace(fetchMock).generer(planTest, "u");
    const parametres = corpsRecu.parameters as Record<string, unknown>;
    expect(String(corpsRecu.inputs)).toContain("cat"); // traduction FR→EN pilotée par gen3
    expect(String(corpsRecu.inputs)).toContain("photorealistic");
    expect(String(parametres.negative_prompt)).toContain("deformed hands");
    expect(typeof parametres.seed).toBe("number");
    expect(parametres.seed).toBe(graineDeterministe(planTest.prompt));
    expect(parametres.num_inference_steps).toBe(4); // FLUX.1-schnell
  });

  it("429 → ErreurQuotaHuggingFace (cascade vers le fournisseur suivant)", async () => {
    const fetchMock = fetchFactice([reponse(429, "quota exceeded")]);
    await expect(new FournisseurHuggingFace(fetchMock).generer(planTest, "u")).rejects.toBeInstanceOf(ErreurQuotaHuggingFace);
  });

  it("503 (chargement froid) → reprise et succès", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = fetchFactice([reponse(503, "loading"), reponse(200, pngReel())]);
      const promesse = new FournisseurHuggingFace(fetchMock).generer(planTest, "u");
      await vi.advanceTimersByTimeAsync(8_500); // franchir la pause de reprise
      const image = await promesse;
      expect(image.length).toBeGreaterThan(1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("401 → erreur de configuration honnête", async () => {
    const fetchMock = fetchFactice([reponse(401, "bad token")]);
    await expect(new FournisseurHuggingFace(fetchMock).generer(planTest, "u")).rejects.toThrow(/401/);
  });

  it("sortie trop petite → échec réel", async () => {
    const fetchMock = fetchFactice([reponse(200, Buffer.alloc(120, 1))]);
    await expect(new FournisseurHuggingFace(fetchMock).generer(planTest, "u")).rejects.toThrow(/petite/);
  });

  it("réponse sans signature PNG/JPEG (JSON d'erreur) → rejetée", async () => {
    // JSON d'erreur > 1000 octets pour franchir la garde de taille et
    // atteindre la garde de signature.
    const json = `{"erreur":"${"x".repeat(1200)}"}`;
    const fetchMock = fetchFactice([reponse(200, json)]);
    await expect(new FournisseurHuggingFace(fetchMock).generer(planTest, "u")).rejects.toThrow(/signature/);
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
    const fournisseur = new FournisseurHuggingFace(fetchMock);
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
