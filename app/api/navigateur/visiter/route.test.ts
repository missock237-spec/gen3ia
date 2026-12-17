import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/security/authenticated-request", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/cache/redis", () => ({ rateLimitDistributed: vi.fn() }));
vi.mock("@/lib/billing/effort", () => ({ requiertCreditsOu402: vi.fn() }));
vi.mock("@/lib/navigateur/moteur", () => ({
  ErreurNavigateur: class ErreurNavigateur extends Error {
    constructor(
      public readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = "ErreurNavigateur";
    }
  },
  visiterUrl: vi.fn(),
}));

import { requireUser } from "@/lib/security/authenticated-request";
import { rateLimitDistributed } from "@/lib/cache/redis";
import { requiertCreditsOu402 } from "@/lib/billing/effort";
import { ErreurNavigateur, visiterUrl } from "@/lib/navigateur/moteur";
import { unauthorized } from "@/lib/security/http-errors";
import { POST } from "./route";

const mockedRequireUser = vi.mocked(requireUser);
const mockedQuota = vi.mocked(rateLimitDistributed);
const mockedGarde = vi.mocked(requiertCreditsOu402);
const mockedVisiter = vi.mocked(visiterUrl);

function requete(corps: unknown): NextRequest {
  return new NextRequest("http://localhost/api/navigateur/visiter", {
    method: "POST",
    headers: { "x-request-id": "req-nav", "content-type": "application/json" },
    body: JSON.stringify(corps),
  });
}

const PAGE_OK = {
  urlDemandee: "https://exemple.test/article",
  urlFinale: "https://exemple.test/article",
  statutHttp: 200,
  ok: true,
  methode: "http" as const,
  contentType: "text/html",
  titre: "Article",
  description: undefined,
  auteur: undefined,
  datePublication: undefined,
  texte: "Contenu réel de la page.",
  liens: [],
  tronque: false,
  dureeMs: 42,
};

describe("POST /api/navigateur/visiter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedQuota.mockResolvedValue({ allowed: true, remaining: 19 } as never);
    mockedGarde.mockResolvedValue(null);
  });

  it("401 sans session", async () => {
    mockedRequireUser.mockRejectedValueOnce(unauthorized());
    const res = await POST(requete({ url: "https://exemple.test" }));
    expect(res.status).toBe(401);
  });

  it("400 si l'URL est absente ou trop longue", async () => {
    mockedRequireUser.mockResolvedValue({ uid: "u1" } as never);
    expect((await POST(requete({}))).status).toBe(400);
    expect((await POST(requete({ url: `https://a.test/${"x".repeat(2100)}` }))).status).toBe(400);
  });

  it("429 quand le quota de visites est dépassé", async () => {
    mockedRequireUser.mockResolvedValue({ uid: "u1" } as never);
    mockedQuota.mockResolvedValueOnce({ allowed: false, remaining: 0 } as never);
    const res = await POST(requete({ url: "https://exemple.test" }));
    expect(res.status).toBe(429);
    expect(((await res.json()) as { code: string }).code).toBe("RATE_LIMITED");
  });

  it("402 quand les crédits du jour sont épuisés (sans recharge possible)", async () => {
    mockedRequireUser.mockResolvedValue({ uid: "u1" } as never);
    mockedGarde.mockResolvedValueOnce(Response.json({ error: "Crédits épuisés." }, { status: 402 }));
    const res = await POST(requete({ url: "https://exemple.test" }));
    expect(res.status).toBe(402);
    expect(mockedVisiter).not.toHaveBeenCalled();
  });

  it("200 avec la page visitée réellement (effort chat_outils facturé)", async () => {
    mockedRequireUser.mockResolvedValue({ uid: "u1" } as never);
    mockedVisiter.mockResolvedValueOnce(PAGE_OK);
    const res = await POST(requete({ url: "https://exemple.test/article" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBe("req-nav");
    const corps = (await res.json()) as { page: typeof PAGE_OK; requestId: string };
    expect(corps.page.titre).toBe("Article");
    expect(corps.page.ok).toBe(true);
    expect(corps.requestId).toBe("req-nav");
    expect(mockedGarde).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", effort: "chat_outils" }),
    );
  });

  it("mappe les codes du moteur : HOTE_PRIVE→403, DUREE_DEPASSEE→504", async () => {
    mockedRequireUser.mockResolvedValue({ uid: "u1" } as never);
    mockedVisiter.mockRejectedValueOnce(new ErreurNavigateur("HOTE_PRIVE", "privé"));
    expect((await POST(requete({ url: "http://127.0.0.1/x" }))).status).toBe(403);
    mockedVisiter.mockRejectedValueOnce(new ErreurNavigateur("DUREE_DEPASSEE", "délai"));
    const res = await POST(requete({ url: "https://lent.test/" }));
    expect(res.status).toBe(504);
    const corps = (await res.json()) as { code: string };
    expect(corps.code).toBe("NAVIGATEUR_DUREE_DEPASSEE");
  });

  it("500 pour une erreur inattendue (convention errorBody du dépôt)", async () => {
    mockedRequireUser.mockResolvedValue({ uid: "u1" } as never);
    mockedVisiter.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(requete({ url: "https://exemple.test" }));
    expect(res.status).toBe(500);
    const corps = (await res.json()) as { error: string; code: string };
    expect(corps.error).toBe("boom");
    expect(corps.code).toBe("INTERNAL");
  });
});
