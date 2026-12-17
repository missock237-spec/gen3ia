import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * PRIORITÉ DES REQUÊTES SELON LE PLAN (demande utilisateur) :
 *
 *  1. Paliers : gratuit 0 / pro 5 / entreprise 10 (+2 monde virtuel prioritaire
 *     Atelier Performance/Complet) — plus haut = servi avant ;
 *  2. Les files de dispatch trient priorité DESCENDANTE puis ancienneté
 *     (FIFO intra-priorité — personne n'est affamé) ;
 *  3. Panne de lecture → priorité « gratuit » conservatrice (jamais bloqué).
 */

const fakeBilling = vi.hoisted(() => {
  const state = { planId: "gratuit", atelierLevel: "decouverte" as string, fail: false };
  return { state };
});

vi.mock("./abonnements", () => ({
  getPlanState: vi.fn(async () => {
    if (fakeBilling.state.fail) throw new Error("firebase down");
    return { userId: "u1", planId: fakeBilling.state.planId, active: true, source: "checkout", activatedAt: 0, expiresAt: null, lastSaleId: null, lastLicenseKey: null };
  }),
}));

vi.mock("./atelier", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./atelier")>();
  return {
    ...actual,
    getAtelierState: vi.fn(async () => {
      if (fakeBilling.state.fail) throw new Error("firebase down");
      return {
        ...actual.defaultAtelierState("u1"),
        level: fakeBilling.state.atelierLevel as never,
      };
    }),
  };
});

import {
  MONDE_VIRTUEL_PRIORITAIRE_BONUS,
  PLAN_PRIORITY,
  PRIORITY_LABELS,
  filePrioritySort,
  priorityLabelForPlan,
  requestPriorityForPlan,
  userRequestPriority,
} from "./priorite";

afterEach(() => {
  fakeBilling.state.planId = "gratuit";
  fakeBilling.state.atelierLevel = "decouverte";
  fakeBilling.state.fail = false;
  delete process.env.GEN3IA_PLAN_PRIORITY_GRATUIT;
  delete process.env.GEN3IA_PLAN_PRIORITY_PRO;
  delete process.env.GEN3IA_PLAN_PRIORITY_ENTREPRISE;
});

describe("priorité par palier", () => {
  it("gratuit 0, pro 5, entreprise 10 (plus haut = servi avant)", () => {
    expect(PLAN_PRIORITY.gratuit).toBe(0);
    expect(PLAN_PRIORITY.pro).toBe(5);
    expect(PLAN_PRIORITY.entreprise).toBe(10);
    expect(requestPriorityForPlan("gratuit")).toBe(0);
    expect(requestPriorityForPlan("pro")).toBe(5);
    expect(requestPriorityForPlan("entreprise")).toBe(10);
    expect(requestPriorityForPlan("inconnu")).toBe(0);
  });

  it("l'env prime (GEN3IA_PLAN_PRIORITY_<PLAN>)", () => {
    process.env.GEN3IA_PLAN_PRIORITY_PRO = "7";
    try {
      expect(requestPriorityForPlan("pro")).toBe(7);
    } finally {
      delete process.env.GEN3IA_PLAN_PRIORITY_PRO;
    }
  });

  it("libellés affichables", () => {
    expect(priorityLabelForPlan("gratuit")).toBe("standard");
    expect(priorityLabelForPlan("pro")).toBe("prioritaire");
    expect(priorityLabelForPlan("entreprise")).toBe("premium");
    expect(PRIORITY_LABELS[10 + MONDE_VIRTUEL_PRIORITAIRE_BONUS]).toContain("monde virtuel prioritaire");
  });
});

describe("priorité réelle d'un utilisateur (palier + monde virtuel prioritaire)", () => {
  it("gratuit + Découverte → 0", async () => {
    expect(await userRequestPriority("u1")).toBe(0);
  });

  it("pro → 5", async () => {
    fakeBilling.state.planId = "pro";
    expect(await userRequestPriority("u1")).toBe(5);
  });

  it("entreprise → 10", async () => {
    fakeBilling.state.planId = "entreprise";
    expect(await userRequestPriority("u1")).toBe(10);
  });

  it("Atelier Performance (monde virtuel prioritaire) → palier + 2", async () => {
    fakeBilling.state.planId = "pro";
    fakeBilling.state.atelierLevel = "performance";
    expect(await userRequestPriority("u1")).toBe(5 + MONDE_VIRTUEL_PRIORITAIRE_BONUS);
  });

  it("Atelier Standard (monde virtuel SANS priorité) → palier seul", async () => {
    fakeBilling.state.planId = "gratuit";
    fakeBilling.state.atelierLevel = "standard";
    expect(await userRequestPriority("u1")).toBe(0);
  });

  it("panne de lecture → priorité conservatrice 0 (jamais bloqué)", async () => {
    fakeBilling.state.fail = true;
    expect(await userRequestPriority("u1")).toBe(0);
  });
});

describe("tri de file (priorité DESC puis ancienneté ASC)", () => {
  it("l'entreprise passe avant le pro, qui passe avant le gratuit", () => {
    const items = [
      { id: "g1", priority: 0, createdAt: 1 },
      { id: "e1", priority: 10, createdAt: 3 },
      { id: "p1", priority: 5, createdAt: 2 },
    ];
    expect(filePrioritySort(items).map((x) => x.id)).toEqual(["e1", "p1", "g1"]);
  });

  it("à priorité égale : FIFO par ancienneté (aucun utilisateur affamé)", () => {
    const items = [
      { id: "b", priority: 5, createdAt: 20 },
      { id: "a", priority: 5, createdAt: 10 },
      { id: "c", priority: 5, createdAt: 30 },
    ];
    expect(filePrioritySort(items).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  it("priorité absente (anciens jobs) = 0, la mutation du tableau source est évitée", () => {
    const items = [
      { id: "ancien", createdAt: 5 },
      { id: "pro", priority: 5, createdAt: 9 },
    ];
    const trie = filePrioritySort(items);
    expect(trie.map((x) => x.id)).toEqual(["pro", "ancien"]);
    expect(items[0].id).toBe("ancien"); // source inchangée
  });
});
