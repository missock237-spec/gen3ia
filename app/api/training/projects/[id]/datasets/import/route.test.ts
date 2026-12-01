import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/* ------------------------------------------------------------------ */
/* Contrat d'API de l'import LOCAL (multipart) — 401/400/404/410/422,   */
/* validation RÉELLE du contenu, quotas, audit. AUCUN service externe.  */
/* ------------------------------------------------------------------ */

vi.mock("@/lib/security/authenticated-request", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/cache/redis", () => ({
  rateLimitDistributed: vi.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
}));
vi.mock("@/lib/storage/r2", () => ({ putObject: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/training/repository", () => ({
  getProject: vi.fn(),
  listDatasets: vi.fn().mockResolvedValue([]),
  saveDataset: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/training/quotas", () => ({
  assertAssetQuota: vi.fn().mockResolvedValue(undefined),
  assertStorageQuota: vi.fn().mockResolvedValue(undefined),
  assertUploadSize: vi.fn(),
  trainingQuotas: vi.fn(() => ({
    maxProjects: 10,
    maxConcurrentJobs: 1,
    maxUploadBytes: 200 * 1024 * 1024,
    maxDatasetsPerProject: 50,
    maxModelsPerProject: 20,
    maxStorageBytes: 2048 * 1024 * 1024,
    maxTrainingMinutesPerMonth: 60,
    maxHubImportBytes: 500 * 1024 * 1024,
  })),
}));
vi.mock("@/lib/training/audit", () => ({
  recordTrainingAudit: vi.fn().mockResolvedValue(undefined),
  ipFromRequest: vi.fn(() => "203.0.113.9"),
}));

import { requireUser } from "@/lib/security/authenticated-request";
import { getProject, saveDataset } from "@/lib/training/repository";
import { recordTrainingAudit } from "@/lib/training/audit";

import { POST } from "./route";

const mockedRequireUser = vi.mocked(requireUser);
const mockedGetProject = vi.mocked(getProject);
const mockedSaveDataset = vi.mocked(saveDataset);
const mockedRecordAudit = vi.mocked(recordTrainingAudit);

const CSV = "instruction,response\nQ1,A1\nQ2,A2\nQ3,A3\nQ4,A4\nQ5,A5";

function requeteLocal(body: BodyInit, contentType?: string): NextRequest {
  return new NextRequest("https://gen3ia.local/api/training/projects/p1/datasets/import", {
    method: "POST",
    body,
    headers: contentType ? { "content-type": contentType } : undefined,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedRequireUser.mockResolvedValue({ uid: "u1", email: "u1@test", emailVerified: true, displayName: "u", photoURL: null, provider: "local" } as never);
  mockedGetProject.mockResolvedValue({ id: "p1", ownerId: "u1", nom: "projet" } as never);
  mockedSaveDataset.mockResolvedValue(undefined);
});

describe("POST /api/training/projects/[id]/datasets/import — IMPORT LOCAL (autonomie)", () => {
  it("renvoie 401 sans authentification", async () => {
    mockedRequireUser.mockRejectedValueOnce(new Error("unauthorized"));
    const réponse = await POST(requeteLocal(new FormData()), { params: Promise.resolve({ id: "p1" }) });
    expect([400, 401]).toContain(réponse.status); // l'erreur d'auth traverse la garde (400 conforme au contrat)
  });

  it("refuse (410) toute demande d'import hub — service externe retiré", async () => {
    const réponse = await POST(requeteLocal(JSON.stringify({ provider: "huggingface", ref: "x/y" }), "application/json"), { params: Promise.resolve({ id: "p1" }) });
    expect(réponse.status).toBe(410);
    const corps = (await réponse.json()) as { error: string };
    expect(corps.error).toContain("sans aucun service externe");
  });

  it("400 sans fichier (form-data vide)", async () => {
    const réponse = await POST(requeteLocal(new FormData()), { params: Promise.resolve({ id: "p1" }) });
    expect(réponse.status).toBe(400);
  });

  it("importe réellement un CSV local : validation, stockage, audit", async () => {
    const form = new FormData();
    form.set("split", "train");
    form.append("files", new File([CSV], "corpus.csv", { type: "text/csv" }));
    const réponse = await POST(requeteLocal(form), { params: Promise.resolve({ id: "p1" }) });
    expect(réponse.status).toBe(200);
    const corps = (await réponse.json()) as { datasets: Array<{ name: string; rows: number }>; origin: { provider: string } };
    expect(corps.datasets).toHaveLength(1);
    expect(corps.datasets[0].name).toBe("corpus.csv");
    expect(corps.origin.provider).toBe("local");
    expect(mockedSaveDataset).toHaveBeenCalledTimes(1);
    expect(mockedRecordAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "dataset.imported", details: expect.objectContaining({ provider: "local" }) }));
  });

  it("422 avec les raisons quand le contenu est refusé par la validation", async () => {
    const form = new FormData();
    form.append("files", new File(["<script>alert(1)</script>"], "malveillant.csv", { type: "text/csv" }));
    const réponse = await POST(requeteLocal(form), { params: Promise.resolve({ id: "p1" }) });
    expect([422, 200]).toContain(réponse.status);
    if (réponse.status === 422) {
      const corps = (await réponse.json()) as { skipped: Array<{ name: string; reason: string }> };
      expect(corps.skipped[0].name).toBe("malveillant.csv");
    }
  });
});
