import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NextRequest } from "next/server";

/**
 * Task 107-a — dispatcher quotidien du cron /api/cron/agent-schedules :
 * dispatch des planifications d'agents, renouvellement automatique des
 * abonnements d'extensions (Task 80), sentinelle de résurrection de la boucle
 * de dispatch (Task 62), purge des escrows de mission expirés (Task 114-a)
 * puis rattrapage des ticks dus (Task 124, en DERNIER).
 *
 * it.153 : la génération vidéo a été RETIRÉE du produit — l'étape
 * « video-sweep » (production + rendu) n'existe plus dans la route.
 *
 * Toutes les étapes secondaires sont BEST-EFFORT : un incident alimente
 * `partialFailures` sans jamais faire échouer la route (contrat commun).
 * Dépendances simulées : on teste uniquement le câblage (invocation, forme
 * de la réponse, propagation des incidents, garde CRON_SECRET).
 */

vi.mock("@/lib/agents/scheduler", () => ({
  dispatchSchedules: vi.fn(async () => ({ checked: 0, due: 0, executed: [] })),
}));

vi.mock("@/lib/extensions/subscriptions", () => ({
  renewDueExtensionSubscriptions: vi.fn(async () => ({ renewed: 0 })),
}));

vi.mock("@/lib/queue/dispatch-loop", () => ({
  scheduleNextDispatchTick: vi.fn(async () => ({ scheduled: true })),
  slotFor: vi.fn(() => "2025-01-01:start0"),
}));

vi.mock("@/lib/queue/tick-queue", () => ({
  // Enqueue du successeur de la boucle de dispatch : fichier R2 créé.
  enqueueDispatchTick: vi.fn(async () => ({ ok: true, mode: "r2-queue", messageId: "ticket-1" })),
  // Rattrapage des tickets dus : no-op contrôlé dans les tests.
  pumpDueTicks: vi.fn(async () => ({ scanned: 0, delivered: 0, retried: 0, deadLettered: 0, purged: 0 })),
}));

vi.mock("@/lib/billing/mission-escrow", () => ({
  releaseExpiredEscrows: vi.fn(async () => 3),
}));

import { dispatchSchedules } from "@/lib/agents/scheduler";
import { renewDueExtensionSubscriptions } from "@/lib/extensions/subscriptions";
import { releaseExpiredEscrows } from "@/lib/billing/mission-escrow";
import { GET } from "./route";

function authorizedRequest(): NextRequest {
  return new NextRequest("https://gen3ia.local/api/cron/agent-schedules", {
    method: "GET",
    headers: { authorization: "Bearer cron-secret-test" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CRON_SECRET = "cron-secret-test";
});

afterEach(() => {
  delete process.env.CRON_SECRET;
});

describe("GET /api/cron/agent-schedules — dispatcher quotidien (contrat actuel)", () => {
  it("exécute toutes les étapes (schedules, extensions, boucle, escrows, pump) et les expose", async () => {
    const response = await GET(authorizedRequest());

    expect(response.status).toBe(200);
    expect(dispatchSchedules).toHaveBeenCalledTimes(1);
    expect(renewDueExtensionSubscriptions).toHaveBeenCalledTimes(1);
    expect(releaseExpiredEscrows).toHaveBeenCalledTimes(1);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.dispatchLoop).toEqual({ scheduled: true });
    expect(body.queuePump).toEqual({ scanned: 0, delivered: 0, retried: 0, deadLettered: 0, purged: 0 });
    expect(body.escrowSweep).toEqual({ released: 3 });
    expect(body.extensionRenewals).toEqual({ renewed: 0 });
    // Aucun incident → pas de clé partialFailures (contrat existant).
    expect(body.partialFailures).toBeUndefined();
    // it.153 : génération vidéo retirée — plus aucune étape video-sweep.
    expect(body.videoSweep).toBeUndefined();
  });

  it("un échec d'une étape best-effort apparaît dans partialFailures SANS faire échouer la route", async () => {
    vi.mocked(releaseExpiredEscrows).mockRejectedValueOnce(new Error("Firestore indisponible"));

    const response = await GET(authorizedRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.escrowSweep).toBeNull();
    expect(body.partialFailures).toEqual([expect.stringMatching(/^escrow-sweep: Firestore indisponible$/)]);
    // Les étapes précédentes continuent de tourner (contrat failures[]).
    expect(body.dispatchLoop).toEqual({ scheduled: true });
  });

  it("sans autorisation → 401 et AUCUNE étape exécutée (même garde CRON_SECRET)", async () => {
    const unauthorized = new NextRequest("https://gen3ia.local/api/cron/agent-schedules", { method: "GET" });

    const response = await GET(unauthorized);

    expect(response.status).toBe(401);
    expect(dispatchSchedules).not.toHaveBeenCalled();
    expect(releaseExpiredEscrows).not.toHaveBeenCalled();
  });
});
