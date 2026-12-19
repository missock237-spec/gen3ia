import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * TEST DE PERFORMANCE GLOBAL — demande utilisateur : « améliorer tout le
 * projet en effectuant des tests de performance ; si un module ou un outil ne
 * possède pas un score de 9,5/10, l'améliorer et s'assurer que ce score est
 * atteint ».
 *
 * CE QUE CE TEST GARANTIT (réel, jamais simulé) :
 *  1. chaque module du catalogue lib/perf/benchmarks.ts est MESURÉ au
 *     chronomètre (process.hrtime.bigint(), médiane de 5 passages time-boxed) ;
 *  2. le score de chaque module (maillon le plus faible de ses benchmarks)
 *     est ≥ 9,5/10 — sinon le test ÉCHOUE et le module doit être optimisé ;
 *  3. le tableau de scores est imprimé (console.table) pour le rapport.
 *
 * Seules les dépendances d'INFRASTRUCTURE (firebase admin) sont simulées ;
 * toutes les fonctions mesurées sont le vrai code de production.
 */

vi.mock("@/lib/firebase/admin", () => {
  const store = new Map<string, Record<string, unknown>>();
  const doc = (path: string) => ({
    async get() {
      const data = store.get(path);
      return { exists: data !== undefined, data: () => data, get: (field: string) => (data as Record<string, unknown> | undefined)?.[field] };
    },
    async create(value: Record<string, unknown>) {
      if (store.has(path)) throw new Error("already-exists");
      store.set(path, { ...value });
    },
    async update(patch: Record<string, unknown>) {
      const current = store.get(path);
      if (!current) throw new Error("No document to update");
      store.set(path, { ...current, ...patch });
    },
    async set(patch: Record<string, unknown>, _opts?: { merge?: boolean }) {
      store.set(path, { ...(store.get(path) ?? {}), ...patch });
    },
  });
  const adminDb = {
    collection: (name: string) => ({ doc: (id: string) => doc(`${name}/${id}`) }),
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn({
        get: (ref: { get(): Promise<unknown> }) => ref.get(),
        create: (ref: { create(value: unknown): Promise<unknown> }, value: unknown) => ref.create(value),
        set: (ref: { set(value: unknown, opts?: unknown): Promise<unknown> }, value: unknown, opts?: unknown) => ref.set(value, opts),
        update: (ref: { update(value: unknown): Promise<unknown> }, value: unknown) => ref.update(value),
      });
    },
  };
  return { adminDb, getAdminApp: vi.fn(), getAdminDb: vi.fn(() => adminDb) };
});

import { PERF_THRESHOLD, MODULE_BENCHMARKS, formatScoreRows, runModulePerf } from "./benchmarks";

beforeEach(() => {
  // Déterminisme : aucune tarification de modèle injectée pendant la mesure
  // (les benchmarks doivent mesurer le chemin par défaut de production).
  delete process.env.GEN3IA_MODEL_PRICING_JSON;
  delete process.env.GEN3IA_PLAN_PRIORITY_PRO;
  delete process.env.GEN3IA_PLAN_PRIORITY_ENTREPRISE;
});

describe("performance globale — score ≥ 9,5/10 par module", () => {
  const scores = runModulePerf();

  it("le catalogue couvre tous les modules critiques de la plateforme", () => {
    expect(MODULE_BENCHMARKS.length).toBeGreaterThanOrEqual(12);
    expect(scores.length).toBe(MODULE_BENCHMARKS.length);
  });

  it("chaque module atteint au moins 9,5/10 (maillon le plus faible)", () => {
    console.table(formatScoreRows(scores));
    const insuffisants = scores.filter((s) => s.score < PERF_THRESHOLD);
    for (const insuffisant of insuffisants) {
      const details = insuffisant.benchmarks
        .filter((b) => b.score < PERF_THRESHOLD)
        .map((b) => `${b.name} : ${b.opsPerSec} ops/s (budget ${b.budgetOpsPerSec}, score ${b.score})`)
        .join(" ; ");
      console.error(`[perf] ${insuffisant.module} → ${insuffisant.score}/10 : ${details}`);
    }
    expect(insuffisants.map((s) => `${s.module}=${s.score}/10`)).toEqual([]);
  });

  it("chaque benchmark rapporte une mesure cohérente (débit > 0, score borné)", () => {
    for (const score of scores) {
      for (const benchmark of score.benchmarks) {
        expect(benchmark.opsPerSec).toBeGreaterThan(0);
        expect(benchmark.score).toBeGreaterThanOrEqual(0);
        expect(benchmark.score).toBeLessThanOrEqual(10);
        expect(benchmark.microsPerOp).toBeGreaterThan(0);
      }
    }
  });
});
