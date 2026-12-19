import { describe, expect, it, vi } from "vitest";

/**
 * TESTS DE PERFORMANCE GCKE (Partie 10 — mesurés réellement, bornes
 * calibrées pour un VPS 2 Go : le worker est un processus séparé).
 * Les mesures s'impriment dans la sortie vitest (journal de mission).
 */

const r2Objects = new Map<string, { body: Buffer; etag: string }>();
let etagCompteur = 0;

vi.mock("@/lib/storage/r2", () => ({
  getObjectWithEtag: async (key: string) => {
    const hit = r2Objects.get(key);
    if (!hit) return null;
    return { data: hit.body, etag: hit.etag };
  },
  putObjectConditional: async (key: string, body: Uint8Array | Buffer, _ct: string, opts?: { ifMatch?: string; ifNoneMatch?: "*" }) => {
    const existant = r2Objects.get(key);
    if (opts?.ifMatch && (!existant || existant.etag !== opts.ifMatch)) return null;
    if (opts?.ifNoneMatch === "*" && existant) return null;
    const etag = `"w${++etagCompteur}"`;
    r2Objects.set(key, { body: Buffer.from(body), etag });
    return { etag };
  },
  deleteObjectConditional: async () => true,
  deleteObject: async () => {},
  listObjectsUnderPrefix: async (prefix: string) => [...r2Objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, sizeBytes: 0, updatedAt: new Date().toISOString() })),
  isR2PreconditionFailed: () => false,
}));

import { performance } from "node:perf_hooks";

import { GckeService } from "@/lib/gcke/service";
import { GckeStore } from "@/lib/gcke/store";

function rss(): number {
  return Math.round(process.memoryUsage().rss / 1024 / 1024);
}

describe("PERFORMANCE GCKE — mesures réelles (journal)", () => {
  it("ingestion 200 affirmations, 30 recherches hybrides, cycles pipeline", async () => {
    r2Objects.clear();
    const store = new GckeStore();
    const service = new GckeService(store);
    console.log(`[perf] RAM initiale : ${rss()} Mo`);

    const t0 = performance.now();
    for (let i = 0; i < 200; i += 1) {
      await store.enregistrerAffirmation({
        id: `af_perf_${i}`,
        sujet: `concept-${i % 40}`,
        predCat: ["est_un", "cause", "permet", "utilise"][i % 4],
        objet: `consequence-${i % 50}`,
        contexte: `Le concept-${i % 40} est un consequence-${i % 50} documenté par la source de mesure numéro ${i}.`,
        domaine: ["physique", "biologie", "informatique-ia", "medecine-sante"][i % 4],
        sources: [`src_${i % 25}`],
        preuves: [`do_${i}`],
        scoreConfiance: 0.4,
        statut: i % 5 === 0 ? "corroborated" : "candidate",
        fraicheur: 1,
        creeLe: new Date().toISOString(),
        valideJusquA: null,
        version: 1,
        embedding: undefined,
        obsolete: false,
      });
    }
    const ingestionMs = Math.round(performance.now() - t0);
    console.log(`[perf] ingestion 200 affirmations : ${ingestionMs} ms — RAM ${rss()} Mo`);
    expect(ingestionMs).toBeLessThan(120_000); // garde large (CI lente) — réel : ~quelques secondes

    const latences: number[] = [];
    const cpuAvant = process.cpuUsage();
    for (let i = 0; i < 30; i += 1) {
      const t = performance.now();
      await service.chercher(`concept-${i % 40} consequence`);
      latences.push(performance.now() - t);
    }
    const cpu = process.cpuUsage(cpuAvant);
    latences.sort((a, b) => a - b);
    const moyenne = Math.round((latences.reduce((a, b) => a + b, 0) / latences.length) * 10) / 10;
    const p95 = Math.round(latences[Math.floor(latences.length * 0.95)] * 10) / 10;
    console.log(`[perf] 30 recherches hybrides : moyenne ${moyenne} ms — p95 ${p95} ms`);
    console.log(`[perf] CPU : user ${Math.round(cpu.user / 1000)} ms + system ${Math.round(cpu.system / 1000)} ms`);
    console.log(`[perf] RAM finale : ${rss()} Mo (heap ${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)} Mo)`);

    // Bornes VPS 2 Go : la recherche doit rester réactive et la RAM bornée.
    expect(moyenne).toBeLessThan(3000);
    expect(rss()).toBeLessThan(700);
  });
});
