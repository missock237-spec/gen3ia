import { beforeEach, describe, expect, it, vi } from "vitest";

/* STORE MÉMOIRE + abonnement mocké (pas de Firestore dans les tests). */
const stock = new Map<string, unknown>();

vi.mock("@/lib/storage/user-data-store", () => ({
  writeJson: async (key: string, value: unknown) => {
    stock.set(key, JSON.parse(JSON.stringify(value)));
  },
  readJsonIfExists: async <T>(key: string) => (stock.has(key) ? (stock.get(key) as T) : null),
  readJson: async <T>(key: string) => {
    if (!stock.has(key)) throw new Error(`absent : ${key}`);
    return stock.get(key) as T;
  },
  listJson: async <T>(prefix: string) =>
    [...stock.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v as T),
  userKey: (uid: string, ...segments: string[]) => `users/${uid}/${segments.join("/")}`,
  userDir: (uid: string, ...segments: string[]) => `users/${uid}/${segments.join("/")}`,
  newUlid: () => `ULID${(stock.size + 1).toString().padStart(6, "0")}`,
}));

let planCourant = "pro";
vi.mock("@/lib/billing/abonnements", () => ({
  getPlanState: async (userId: string) => ({
    userId,
    planId: planCourant,
    active: true,
    source: "gratuit",
    activatedAt: Date.now(),
    expiresAt: null,
    lastSaleId: null,
    lastLicenseKey: null,
  }),
}));

import { budgetPourPlan, ErreurEntrainement, verifierBudget } from "./budget";
import { ouvrirDossier } from "./dossier";

const CODE = `function repondre(q){ return "x"; } function apprendre(p){ return p.length; }`;

beforeEach(() => {
  stock.clear();
  planCourant = "pro";
});

describe("budgetPourPlan — selon l'abonnement actuel de l'utilisateur", () => {
  it("la grille est croissante : gratuit < pro < entreprise", () => {
    const g = budgetPourPlan("gratuit");
    const p = budgetPourPlan("pro");
    const e = budgetPourPlan("entreprise");
    expect(g.maxDossiers).toBeLessThan(p.maxDossiers);
    expect(p.maxDossiers).toBeLessThan(e.maxDossiers);
    expect(g.maxPairesInjectees).toBeLessThan(p.maxPairesInjectees);
    expect(p.maxPairesInjectees).toBeLessThan(e.maxPairesInjectees);
    expect(g.maxPairesSuperviseesParSeance).toBeLessThan(p.maxPairesSuperviseesParSeance);
    // La reprise d'historique est incluse dans TOUS les plans (mandat).
    expect(g.repriseHistorique).toBe(true);
    expect(e.repriseHistorique).toBe(true);
  });
});

describe("verifierBudget — gen3 vérifie l'abonnement AVANT d'entraîner", () => {
  it("un plan expiré retombe sur le budget gratuit (getPlanState effectif)", async () => {
    planCourant = "gratuit";
    const { plan, budget } = await verifierBudget("u1");
    expect(plan).toBe("gratuit");
    expect(budget.maxDossiers).toBe(budgetPourPlan("gratuit").maxDossiers);
  });

  it("refuse le dépassement du nombre d'IA simultanées du plan", async () => {
    planCourant = "gratuit"; // 1 dossier actif max
    await ouvrirDossier("u1", { nom: "IA 1", codeSource: CODE, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    await expect(verifierBudget("u1")).rejects.toThrow(ErreurEntrainement);
    await expect(verifierBudget("u1")).rejects.toThrow(/Budget du plan gratuit atteint/);
  });

  it("un dossier TERMINÉ libère le budget (les IA terminées ne comptent plus)", async () => {
    planCourant = "gratuit"; // 1 dossier actif max
    const { dossier } = await ouvrirDossier("u1", { nom: "IA 1", codeSource: CODE, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    // 1 actif == max → gen3 refuse une NOUVELLE IA :
    await expect(verifierBudget("u1")).rejects.toThrow(ErreurEntrainement);
    // Verdict utilisateur « arrêter » → statut terminé → la place est libérée :
    const { writeJson, userKey } = await import("@/lib/storage/user-data-store");
    await writeJson(userKey("u1", "entrainement-ia", "dossiers", `${dossier.id}.json`), { ...(dossier as unknown as Record<string, unknown>), statut: "termine" });
    const verdict = await verifierBudget("u1");
    expect(verdict.plan).toBe("gratuit");
    expect(verdict.budget.maxDossiers).toBe(1);
  });

  it("pro autorise plusieurs IA actives (encore une place au max du budget)", async () => {
    planCourant = "pro";
    const budget = budgetPourPlan("pro");
    // maxDossiers - 1 actifs : gen3 accepte encore une IA (il refuse quand
    // les actifs atteignent le max — voir le test du plan gratuit).
    for (let i = 0; i < budget.maxDossiers - 1; i += 1) {
      await ouvrirDossier("u1", { nom: `IA ${i}`, codeSource: `${CODE}\n//${i}`, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    }
    const { plan } = await verifierBudget("u1");
    expect(plan).toBe("pro");
  });
});
