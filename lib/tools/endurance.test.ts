/* ------------------------------------------------------------------ */
/* TESTS GARDE D'ENDURANCE (session 11) — timeout réel (statut du       */
/* contrat), annulation forcée même sans coopération de l'outil,        */
/* troncation honnête, single-flight, cache TTL, limite de débit,       */
/* métriques p50/p95/taux de réussite.                                  */
/* ------------------------------------------------------------------ */
import { describe, expect, it, vi } from "vitest";

import {
  CacheEndurance,
  LimiteDebit,
  MetriquesEndurance,
  executerSousGarde,
  type OptionsGarde,
} from "./endurance";
import type { ToolContext, ToolDefinition } from "./types";

function outil(partiel: Partial<ToolDefinition>): ToolDefinition {
  return {
    id: "outil.test",
    name: "outil.test",
    description: "Outil de test du garde d'endurance.",
    category: "system",
    risk: "low",
    inputSchema: { parse: (v: unknown) => v } as ToolDefinition["inputSchema"],
    execute: async () => ({}),
    ...partiel,
  };
}

function garde(): OptionsGarde {
  return {
    cache: new CacheEndurance(),
    limites: new LimiteDebit(),
    metriques: new MetriquesEndurance(),
  };
}

const contexte: ToolContext = { userId: "test", executionId: "exec-1" };

describe("endurance — timeout universel", () => {
  it("un outil qui pend est interrompu : statut « timeout » du contrat réel", async () => {
    vi.useFakeTimers();
    try {
      const pendard = outil({
        execute: () => new Promise(() => undefined), // ne répond JAMAIS
        timeoutMs: 50,
      });
      const promesse = executerSousGarde(pendard, {}, contexte, garde(), (i, c) => pendard.execute(i as never, c));
      const assertion = expect(promesse).resolves.toMatchObject({ statut: "timeout" });
      await vi.advanceTimersByTimeAsync(60);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("l'annulation forcée rejette même si l'outil IGNORE context.signal", async () => {
    const controleur = new AbortController();
    const têtu = outil({
      execute: () => new Promise(() => undefined),
      timeoutMs: 60_000,
    });
    const promesse = executerSousGarde(
      têtu,
      {},
      { ...contexte, signal: controleur.signal },
      garde(),
      (i, c) => têtu.execute(i as never, c),
    );
    controleur.abort();
    const resultat = await promesse;
    expect(resultat).toMatchObject({ statut: "failed" });
    if (resultat.statut === "failed") expect(resultat.error).toContain("annulée");
  });
});

describe("endurance — plafond de sortie", () => {
  it("une sortie géante est tronquée honnêtement (taille bornée)", async () => {
    const bavard = outil({
      execute: async () => ({ texte: "x".repeat(2_000_000) }),
      plafondSortieOctets: 10_000,
    });
    const resultat = await executerSousGarde(bavard, {}, contexte, garde(), (i, c) => bavard.execute(i as never, c));
    expect(resultat.statut).toBe("success");
    if (resultat.statut !== "success") return;
    const taille = JSON.stringify(resultat.output).length;
    expect(taille).toBeLessThan(12_000); // borné
    expect(taille).toBeGreaterThan(5_000); // tronqué, pas vide
  });

  it("une sortie normale passe SANS troncation", async () => {
    const sage = outil({ execute: async () => ({ ok: true, texte: "court" }), plafondSortieOctets: 10_000 });
    const resultat = await executerSousGarde(sage, {}, contexte, garde(), (i, c) => sage.execute(i as never, c));
    if (resultat.statut !== "success") throw new Error("devrait réussir");
    expect(resultat.output).toEqual({ ok: true, texte: "court" });
  });
});

describe("endurance — single-flight et cache", () => {
  it("50 appels concurrents IDENTIQUES d'une lecture = 1 SEULE exécution", async () => {
    let executions = 0;
    const cher = outil({
      execute: async () => {
        executions += 1;
        await new Promise((r) => setTimeout(r, 30));
        return { calcul: "coûteux" };
      },
    });
    const g = garde();
    const appels = Array.from({ length: 50 }, () =>
      executerSousGarde(cher, { q: "même" }, contexte, g, (i, c) => cher.execute(i as never, c)),
    );
    const resultats = await Promise.all(appels);
    expect(executions).toBe(1); // anti-horde
    expect(resultats.every((r) => r.statut === "success")).toBe(true);
  });

  it("un outil cacheable ne recalcule PAS une entrée déjà vue (TTL)", async () => {
    let executions = 0;
    const deterministe = outil({
      cacheable: true,
      execute: async () => {
        executions += 1;
        return { n: executions };
      },
    });
    const g = garde();
    const premier = await executerSousGarde(deterministe, { x: 1 }, contexte, g, (i, c) => deterministe.execute(i as never, c));
    const second = await executerSousGarde(deterministe, { x: 1 }, contexte, g, (i, c) => deterministe.execute(i as never, c));
    expect(executions).toBe(1);
    if (premier.statut === "success" && second.statut === "success") {
      expect(second.output).toEqual(premier.output); // même résultat servi du cache
    } else throw new Error("devrait réussir");
  });

  it("une ENTRÉE DIFFÉRENTE n'est pas servie du cache (pas de collision)", async () => {
    let executions = 0;
    const deterministe = outil({
      cacheable: true,
      execute: async () => {
        executions += 1;
        return { n: executions };
      },
    });
    const g = garde();
    await executerSousGarde(deterministe, { x: 1 }, contexte, g, (i, c) => deterministe.execute(i as never, c));
    await executerSousGarde(deterministe, { x: 2 }, contexte, g, (i, c) => deterministe.execute(i as never, c));
    expect(executions).toBe(2);
  });
});

describe("endurance — limite de débit", () => {
  it("dépassement du plafond → refus honnête SANS exécution", async () => {
    let executions = 0;
    const limite = outil({
      appelsParMinute: 2,
      execute: async () => {
        executions += 1;
        return {};
      },
    });
    const g = garde();
    await executerSousGarde(limite, { i: 1 }, contexte, g, (i, c) => limite.execute(i as never, c));
    await executerSousGarde(limite, { i: 2 }, contexte, g, (i, c) => limite.execute(i as never, c));
    const refus = await executerSousGarde(limite, { i: 3 }, contexte, g, (i, c) => limite.execute(i as never, c));
    expect(executions).toBe(2); // le 3e n'a PAS exécuté
    expect(refus).toMatchObject({ statut: "denied" });
    if (refus.statut === "denied") expect(refus.error).toContain("plafond");
  });
});

describe("endurance — métriques", () => {
  it("succès/échec/timeout comptés avec p50/p95 et taux de réussite", async () => {
    const m = new MetriquesEndurance();
    const g: OptionsGarde = { cache: new CacheEndurance(), limites: new LimiteDebit(), metriques: m };
    const reussi = outil({ execute: async () => ({ ok: true }) });
    const rate = outil({
      id: "outil.rate",
      name: "outil.rate",
      execute: async () => {
        throw new Error("panne simulée");
      },
    });
    const executeurReussi = (i: unknown, c: ToolContext) => reussi.execute(i as never, c);
    const executeurRate = (i: unknown, c: ToolContext) => rate.execute(i as never, c);
    for (let i = 0; i < 5; i += 1) {
      await executerSousGarde(reussi, { i }, contexte, g, executeurReussi);
    }
    await executerSousGarde(rate, {}, contexte, g, executeurRate);
    const instantane = m.instantane();
    expect(instantane["outil.test"].succes).toBe(5);
    expect(instantane["outil.test"].p50Ms).toBeGreaterThanOrEqual(0);
    expect(instantane["outil.rate"].echecs).toBe(1);
    expect(instantane["outil.rate"].tauxReussite).toBe(0);
  });
});

describe("endurance — erreurs outils propagées proprement", () => {
  it("un échec métier reste un échec descriptif (pas un crash)", async () => {
    const fragile = outil({
      execute: async () => {
        throw new Error("entrée invalide : manifeste absent");
      },
    });
    const resultat = await executerSousGarde(fragile, {}, contexte, garde(), (i, c) => fragile.execute(i as never, c));
    expect(resultat).toMatchObject({ statut: "failed", error: "entrée invalide : manifeste absent" });
  });
});
