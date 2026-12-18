import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/security/authenticated-request", () => ({ requireUser: vi.fn() }));

import { requireUser } from "@/lib/security/authenticated-request";
import { unauthorized } from "@/lib/security/http-errors";
import { GET } from "./route";

const mockedRequireUser = vi.mocked(requireUser);

function requete(): NextRequest {
  return new NextRequest("http://localhost/api/training/fournisseurs-datasets", {
    method: "GET",
    headers: { "x-request-id": "req-test" },
  });
}

describe("GET /api/training/fournisseurs-datasets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("401 sans session", async () => {
    mockedRequireUser.mockRejectedValueOnce(unauthorized());
    const res = await GET(requete());
    expect(res.status).toBe(401);
  });

  it("renvoie les 10 fournisseurs avec modalités et requestId", async () => {
    mockedRequireUser.mockResolvedValueOnce({ uid: "u1", email: "u1@test" } as never);
    const res = await GET(requete());
    expect(res.status).toBe(200);
    const corps = (await res.json()) as {
      total: number;
      fournisseurs: Array<{ id: string; nom: string; url: string }>;
      modalites: string[];
      requestId: string;
    };
    expect(corps.total).toBe(10);
    expect(corps.fournisseurs).toHaveLength(10);
    expect(corps.fournisseurs[0]).toHaveProperty("url");
    expect(corps.modalites.length).toBeGreaterThanOrEqual(6);
    expect(corps.requestId).toBe("req-test");
    expect(res.headers.get("x-request-id")).toBe("req-test");
  });
});
