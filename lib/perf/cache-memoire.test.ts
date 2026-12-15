/**
 * GARDE du cache mémoire unifié (it.169) — LRU, TTL, stats, registre :
 * chaque comportement annoncé est MESURÉ.
 */

import { describe, expect, it } from "vitest";

import { CacheMemoire, cacheMemoire, cachesActifs } from "./cache-memoire";

describe("CacheMemoire — LRU + TTL mesurés", () => {
  it("get retourne la valeur fraîche puis undefined après expiration (TTL)", () => {
    let horloge = 1_000;
    const cache = new CacheMemoire<string>({ ttlMs: 5_000, maintenant: () => horloge });
    cache.set("cle", "valeur");
    expect(cache.get("cle")).toBe("valeur");
    horloge = 6_500; // au-delà du TTL
    expect(cache.get("cle")).toBeUndefined();
    expect(cache.taille).toBe(0); // purgée au passage
  });

  it("l'éviction LRU sort l'entrée la plus ancienne (max=2)", () => {
    let horloge = 1_000;
    const cache = new CacheMemoire<number>({ max: 2, ttlMs: 60_000, maintenant: () => horloge });
    cache.set("a", 1);
    cache.set("b", 2);
    horloge = 2_000;
    cache.get("a"); // a redevient récent
    cache.set("c", 3); // b est évincée, pas a
    expect(cache.get("a")).toBe(1);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBe(3);
    expect(cache.stats().evictions).toBe(1);
  });

  it("les stats mesurent coups, ratés et taux de réussite", () => {
    let horloge = 1_000;
    const cache = new CacheMemoire<number>({ ttlMs: 10_000, maintenant: () => horloge, nom: `test-stats-${Math.random()}` });
    cache.set("x", 7);
    cache.get("x"); // coup
    cache.get("x"); // coup
    cache.get("absent"); // raté
    horloge = 20_000;
    cache.get("x"); // raté (expirée)
    const s = cache.stats();
    expect(s.coups).toBe(2);
    expect(s.rates).toBe(2);
    expect(s.tauxReussite).toBe(50);
  });

  it("l'empreinte optionnelle sépare les variantes d'une même clef", () => {
    const cache = new CacheMemoire<string>({ ttlMs: 10_000, maintenant: () => 1_000 });
    cache.set("gabarit", "vitrine-tech", "tech");
    cache.set("gabarit", "vitrine-sante", "sante");
    expect(cache.get("gabarit", "tech")).toBe("vitrine-tech");
    expect(cache.get("gabarit", "sante")).toBe("vitrine-sante");
    expect(cache.get("gabarit")).toBeUndefined(); // sans empreinte : pas de valeur brute
  });

  it("le registre global expose les caches nommés (monitoring /api/perf)", () => {
    const nom = `registre-${Math.random().toString(36).slice(2)}`;
    const c = cacheMemoire<number>({ nom, max: 4, ttlMs: 1_000 });
    c.set("k", 1);
    c.get("k");
    const actifs = cachesActifs().filter((s) => s.nom === nom);
    expect(actifs).toHaveLength(1);
    expect(actifs[0].coups).toBe(1);
    expect(actifs[0].taille).toBe(1);
  });

  it("vider supprime tout mais conserve les compteurs de frappe", () => {
    const cache = new CacheMemoire<string>({ ttlMs: 10_000, maintenant: () => 1_000 });
    cache.set("a", "1");
    cache.get("a");
    cache.vider();
    expect(cache.taille).toBe(0);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.stats().coups).toBe(1);
    expect(cache.stats().rates).toBe(1);
  });
});
