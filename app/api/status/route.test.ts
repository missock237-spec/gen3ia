import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /api/status (Task 126) — statut PUBLIC des services pour moniteurs
 * d'uptime : non authentifié, 200 + status "ok" quand tout va bien, 503 +
 * "degraded" dès qu'un service flanche (auth, r2, ticks), version = empreinte
 * de déploiement, cache CDN 30 s.
 */

const pingR2Mock = vi.fn();
const tickQueueConfiguredMock = vi.fn();

vi.mock("@/lib/storage/r2", () => ({
  pingR2: (...args: unknown[]) => pingR2Mock(...args),
}));

vi.mock("@/lib/queue/tick-queue", () => ({
  tickQueueConfigured: () => tickQueueConfiguredMock(),
}));

// Le BUILD_ID effectivement servi (.next/BUILD_ID) a la PRIORITÉ sur les
// replis historiques (durcissement 2026-10-22) : on le neutralise ici pour
// que ce test porte sur la chaîne de repli (GEN3IA_RELEASE /
// VERCEL_DEPLOYMENT_ID) indépendamment de la présence d'un build local —
// sinon le test ne passerait qu'avant tout `npm run build`.
vi.mock("@/lib/deploy/build-id", () => ({
  readBuildId: () => null,
}));

import { GET } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.VERCEL_DEPLOYMENT_ID = "dpl-test-126";
  pingR2Mock.mockResolvedValue({ ok: true });
  tickQueueConfiguredMock.mockReturnValue(true);
});

describe("GET /api/status", () => {
  it("répond ok (200) avec version + services quand tout est sain", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("s-maxage=30");
    const body = (await response.json()) as { status: string; version: string; services: Record<string, { ok: boolean }> };
    expect(body.status).toBe("ok");
    expect(body.version).toBe("dpl-test-126");
    expect(body.services.auth.ok).toBe(true);
    expect(body.services.r2.ok).toBe(true);
    expect(body.services.ticks.ok).toBe(true);
  });

  it("répond degraded (503) quand R2 est en panne", async () => {
    pingR2Mock.mockResolvedValue({ ok: false, reason: "timeout" });
    const response = await GET();
    expect(response.status).toBe(503);
    const body = (await response.json()) as { status: string; services: { r2: { ok: boolean; reason: string }; ticks: { ok: boolean } } };
    expect(body.status).toBe("degraded");
    expect(body.services.r2.ok).toBe(false);
    // Les ticks vivent dans R2 : ils suivent la panne du stockage.
    expect(body.services.ticks.ok).toBe(false);
  });

  it("dégrade aussi quand la file de ticks n'est pas configurée", async () => {
    tickQueueConfiguredMock.mockReturnValue(false);
    const response = await GET();
    expect(response.status).toBe(503);
    const body = (await response.json()) as { services: { ticks: { ok: boolean; reason: string } } };
    expect(body.services.ticks.reason).toBe("not_configured");
  });

  it("auth reste OK même si R2 tombe : la connexion cognitive ne dépend plus de R2", async () => {
    // CONNEXION COGNITIVE (remplacement de l'auth e-mail/mot de passe R2) :
    // la voie unique est le défi cognitif, dont les comptes vivent dans le
    // store LOCAL (var/connexion-cognitive, écritures atomiques) — une
    // panne R2 n'empêche plus la connexion, elle ne dégrade que les
    // services R2 eux-mêmes (stockage de fichiers).
    pingR2Mock.mockResolvedValue({ ok: false, reason: "timeout" });
    const response = await GET();
    const body = (await response.json()) as {
      services: { auth: { ok: boolean }; r2: { ok: boolean } };
    };
    expect(body.services.r2.ok).toBe(false);
    expect(body.services.auth.ok).toBe(true); // défi cognitif local : insensible à R2
  });

  it("auth reste OK sans compte de service Firebase Admin (dépendance legacy hors flux utilisateur)", async () => {
    // Constat production 2026-10-28 : un VPS sans FIREBASE_PRIVATE_KEY
    // servait un faux « auth: degraded » alors que le login R2 répondait.
    // Le compte de service n'est requis par aucun flux utilisateur — son
    // absence ne dégrade plus le statut public.
    pingR2Mock.mockResolvedValue({ ok: true });
    const response = await GET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { services: { auth: { ok: boolean } } };
    expect(body.services.auth.ok).toBe(true);
  });
});
