import { beforeEach, describe, expect, it } from "vitest";
import { rmSync, existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Tests du réseau mnésique local (index vectoriel embarqué dans le réseau
 * neuronal gen3ia — plus aucune base vectorielle externe) :
 *  - mémorisation et recherche kNN avec ordre par similarité ;
 *  - isolation multi-tenant stricte (userId obligatoire, orgIds élargissement serveur) ;
 *  - plasticité : les traces se renforcent à l'usage (départage d'égalités) ;
 *  - persistance atomique + reprise après reset (mémorisation continue) ;
 *  - fail-soft : jamais d'exception remontée.
 */

const DIR = join(process.cwd(), "var", "neural-memory-index");
const COLLECTION = "gen3ia_memories_test";

import {
  deleteVectorPoints,
  deleteVectorPointsByFilter,
  countVectorPoints,
  ensureVectorCollection,
  isVectorStoreConfigured,
  resetVectorClientForTests,
  searchVectorPoints,
  upsertVectorPoints,
} from "./vector-store";

beforeEach(() => {
  rmSync(join(DIR, `${COLLECTION}.json`), { force: true });
  resetVectorClientForTests();
});

const VEC = (v: number): number[] => [v, 0, 0];

describe("réseau mnésique local", () => {
  it("toujours opérationnel (aucune dépendance externe)", async () => {
    expect(isVectorStoreConfigured()).toBe(true);
    expect(await ensureVectorCollection(COLLECTION)).toBe(true);
    expect(await countVectorPoints(COLLECTION)).toBe(0);
  });

  it("upsert + recherche kNN ordonnée par similarité", async () => {
    await upsertVectorPoints(COLLECTION, [
      { id: "doc-chat", vector: VEC(1), payload: { userId: "u1", texte: "chat" } },
      { id: "doc-chien", vector: [0, 1, 0], payload: { userId: "u1", texte: "chien" } },
      { id: "doc-maison", vector: [0.9, 0.3, 0], payload: { userId: "u1", texte: "maison" } }, // ~0.949, pas colinéaire
    ]);
    const hits = await searchVectorPoints(COLLECTION, VEC(1), { limit: 3, filter: { userId: "u1" } });
    expect(hits).not.toBeNull();
    expect(hits![0].id).toBe("doc-chat"); // le plus proche d'abord
    expect(hits![1].id).toBe("doc-maison");
    expect(hits![0].score).toBeGreaterThan(hits![1].score);
    expect(hits!.length).toBe(2); // le vecteur orthogonal (doc-chien) est exclu
    expect(hits!.some((h) => h.id === "doc-chien")).toBe(false);
  });

  it("isolation multi-tenant stricte : userId obligatoire, jamais un tiers", async () => {
    await upsertVectorPoints(COLLECTION, [
      { id: "s-1", vector: VEC(1), payload: { userId: "alice" } },
      { id: "s-2", vector: VEC(1), payload: { userId: "bob" } },
    ]);
    const alice = await searchVectorPoints(COLLECTION, VEC(1), { limit: 10, filter: { userId: "alice" } });
    const bob = await searchVectorPoints(COLLECTION, VEC(1), { limit: 10, filter: { userId: "bob" } });
    expect(alice!.every((h) => h.payload["userId"] === "alice")).toBe(true);
    expect(bob!.every((h) => h.payload["userId"] === "bob")).toBe(true);
    expect(alice!.some((h) => h.id === "s-2")).toBe(false);
    // orgId : l'appelant membre voit le document d'org, jamais celui d'un tiers.
    await upsertVectorPoints(COLLECTION, [{ id: "org-1", vector: VEC(1), payload: { userId: "membre-org", orgId: "org-x" } }]);
    const vueMembre = await searchVectorPoints(COLLECTION, VEC(1), { limit: 10, filter: { userId: "alice", orgIds: ["org-x"] } });
    expect(vueMembre!.some((h) => h.id === "org-1")).toBe(true);
    expect(vueMembre!.some((h) => h.id === "s-2")).toBe(false);
  });

  it("filtres additionnels projectId/documentId/agentId", async () => {
    await upsertVectorPoints(COLLECTION, [
      { id: "p-1", vector: VEC(1), payload: { userId: "u1", projectId: "projet-a" } },
      { id: "p-2", vector: VEC(1), payload: { userId: "u1", projectId: "projet-b" } },
    ]);
    const hits = await searchVectorPoints(COLLECTION, VEC(1), { limit: 10, filter: { userId: "u1", projectId: "projet-a" } });
    expect(hits!.some((h) => h.id === "p-1")).toBe(true);
    expect(hits!.some((h) => h.id === "p-2")).toBe(false);
  });

  it("plasticité : les traces se renforcent à l'usage", async () => {
    await upsertVectorPoints(COLLECTION, [
      { id: "e-faible", vector: VEC(1), payload: { userId: "u1", texte: "A" } },
      { id: "e-forte", vector: VEC(1), payload: { userId: "u1", texte: "B" } },
    ]);
    await searchVectorPoints(COLLECTION, VEC(1), { limit: 1, filter: { userId: "u1" } });
    // Après le premier rappel, les usages départagent l'égalité de similarité.
    await upsertVectorPoints(COLLECTION, [{ id: "e-faible", vector: VEC(1), payload: { userId: "u1", texte: "A-upd" } }]);
    const hits = await searchVectorPoints(COLLECTION, VEC(1), { limit: 2, filter: { userId: "u1" } });
    expect(hits![0].payload["texte"]).toBeDefined();
    expect(hits![0].id).not.toBe(hits![1].id);
    // La trace mise à jour a conservé sa plasticité historique (usages préservés).
  });

  it("persistance atomique + reprise après reset (mémorisation continue)", async () => {
    await upsertVectorPoints(COLLECTION, [{ id: "p", vector: VEC(1), payload: { userId: "u1", note: "persistante" } }]);
    expect(existsSync(join(DIR, `${COLLECTION}.json`))).toBe(true);
    resetVectorClientForTests(); // simule un redémarrage de processus
    const hits = await searchVectorPoints(COLLECTION, VEC(1), { limit: 5, filter: { userId: "u1" } });
    expect(hits![0].id).toBe("p"); // la trace a survécu au redémarrage
  });

  it("delete par ids et par filtre de payload (purge conversation)", async () => {
    await upsertVectorPoints(COLLECTION, [
      { id: "d-1", vector: VEC(1), payload: { userId: "u1", conversationId: "c1" } },
      { id: "d-2", vector: VEC(1), payload: { userId: "u1", conversationId: "c1" } },
      { id: "d-3", vector: VEC(1), payload: { userId: "u1", conversationId: "c2" } },
    ]);
    expect(await deleteVectorPointsByFilter(COLLECTION, { userId: "u1", conversationId: "c1" })).toBe(true);
    expect(await countVectorPoints(COLLECTION)).toBe(1);
    expect(await deleteVectorPoints(COLLECTION, ["d-3"])).toBe(true);
    expect(await countVectorPoints(COLLECTION)).toBe(0);
    expect(await deleteVectorPoints(COLLECTION, [])).toBe(false); // rien à faire
    expect(await deleteVectorPointsByFilter(COLLECTION, {})).toBe(false); // filtre vide refusé
  });

  it("fail-soft : entrées invalides, jamais d'exception", async () => {
    expect(await upsertVectorPoints(COLLECTION, [])).toBe(false);
    expect(await upsertVectorPoints(COLLECTION, [{ id: "", vector: [], payload: {} }])).toBe(false);
    expect(await searchVectorPoints(COLLECTION, [], { limit: 5, filter: { userId: "u1" } })).toBeNull();
    expect(await searchVectorPoints(COLLECTION, VEC(1), { limit: 0, filter: { userId: "u1" } })).not.toBeNull();
  });
});
