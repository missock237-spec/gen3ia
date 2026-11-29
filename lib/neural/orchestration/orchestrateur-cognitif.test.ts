/**
 * ORCHESTRATEUR COGNITIF — tests (ÉTAPE B).
 *
 * GARANTIES testées :
 *  O1. PLAN : ordre historique conservé EXACTEMENT (miroir de l'échelle du
 *      moteur) — la régression d'ordre est un bug de comportement.
 *  O2. ROUTAGE GÉNÉRATIF : construction / corpusPrioritaire / devWeb /
 *      compartiments ÉVITÉS (jamais appelés), pilotage→…→composer gardés.
 *  O3. ROUTAGE CALCUL : compartiments autorisés en position, rappels de
 *      faits évités.
 *  O4. EXÉCUTION : arrêt au premier organe qui répond (comme l'ancien ??) ;
 *      organes évités = JAMAIS appelés ; erreur d'un organe = tracée et la
 *      cascade continue ; latences mesurées ≥ 0.
 *  O5. RÉSUMÉ : organesEvités + gagnant + traces pour raw.orchestration.
 */

import { describe, expect, it } from "vitest";

import {
  executerRoutes,
  planifierRoutes,
  resumeOrchestration,
  estDemandeGenerative,
  estDemandeCalcul,
  type NomOrgane,
} from "./orchestrateur-cognitif";

const ORDRE_ATTENDU: NomOrgane[] = [
  "pilotage",
  "connaissances",
  "memoireUtilisateur",
  "compartiments",
  "corpusPrioritaire",
  "devWeb",
  "construction",
  "vocation",
  "composer",
];

describe("orchestrateur cognitif — planification", () => {
  it("O1 — plan par défaut : ordre historique exact, tout autorisé", () => {
    const ctx = planifierRoutes({ intention: "INTENTION_GENERALE", tache: "chat", aKnowledgeContext: false, estGeneratif: false, estCalcul: false });
    expect(ctx.routes.map((r) => r.organe)).toEqual(ORDRE_ATTENDU);
    expect(ctx.routes.every((r) => r.autorise)).toBe(true);
  });

  it("O2 — demande générative : rappels de faits évités, organes de génération gardés", () => {
    const ctx = planifierRoutes({ intention: "INTENTION_GENERALE", tache: "chat", aKnowledgeContext: false, estGeneratif: true, estCalcul: false });
    const evites = ctx.routes.filter((r) => !r.autorise).map((r) => r.organe);
    expect(evites).toEqual(expect.arrayContaining(["construction", "corpusPrioritaire", "devWeb", "compartiments"]));
    const autorises = ctx.routes.filter((r) => r.autorise).map((r) => r.organe);
    expect(autorises).toEqual(expect.arrayContaining(["pilotage", "vocation", "composer"]));
    // ORDRE global conservé même avec évitements :
    expect(ctx.routes.map((r) => r.organe)).toEqual(ORDRE_ATTENDU);
  });

  it("O3 — demande de calcul : compartiments en position, rappels évités", () => {
    const ctx = planifierRoutes({ intention: "INTENTION_GENERALE", tache: "chat", aKnowledgeContext: false, estGeneratif: false, estCalcul: true });
    const evites = ctx.routes.filter((r) => !r.autorise).map((r) => r.organe);
    expect(evites).toEqual(expect.arrayContaining(["corpusPrioritaire", "devWeb", "construction"]));
    expect(ctx.routes.find((r) => r.organe === "compartiments")?.autorise).toBe(true);
  });

  it("O-bis — détecteurs : génératif et calcul vus juste", () => {
    expect(estDemandeGenerative("Dessine-moi un phare au coucher du soleil")).toBe(true);
    expect(estDemandeGenerative("Qu'est-ce que la photosynthèse ?")).toBe(false);
    expect(estDemandeCalcul("Combien font 17 multiplié par 23 ?")).toBe(true);
    expect(estDemandeCalcul("Décris la chlorophylle")).toBe(false);
  });
});

describe("orchestrateur cognitif — exécution", () => {
  it("O4a — arrêt au premier organe qui répond (ordre conservé)", async () => {
    const ctx = planifierRoutes({ intention: "x", tache: "chat", aKnowledgeContext: false, estGeneratif: false, estCalcul: false });
    const appels: NomOrgane[] = [];
    const { resultat, organeGagnant } = await executerRoutes(ctx, {
      pilotage: () => { appels.push("pilotage"); return null; },
      connaissances: () => { appels.push("connaissances"); return null; },
      memoireUtilisateur: () => { appels.push("memoireUtilisateur"); return { texte: "réponse du studio" }; },
      compartiments: () => { appels.push("compartiments"); return { texte: "NE DOIT PAS ÊTRE ATTEINT" }; },
    });
    expect(appels).toEqual(["pilotage", "connaissances", "memoireUtilisateur"]);
    expect(organeGagnant).toBe("memoireUtilisateur");
    expect((resultat as { texte: string }).texte).toBe("réponse du studio");
    expect(ctx.traces.find((t) => t.organe === "memoireUtilisateur")?.statut).toBe("succes");
  });

  it("O4b — organes évités JAMAIS appelés (économie réelle)", async () => {
    const ctx = planifierRoutes({ intention: "x", tache: "chat", aKnowledgeContext: false, estGeneratif: true, estCalcul: false });
    let grapheScanne = false;
    const { organeGagnant } = await executerRoutes(ctx, {
      pilotage: () => null,
      connaissances: () => null,
      memoireUtilisateur: () => null,
      compartiments: () => null,
      corpusPrioritaire: () => { grapheScanne = true; return null; },
      devWeb: () => null,
      construction: () => { grapheScanne = true; return null; },
      vocation: () => null,
      composer: () => ({ texte: "réponse du composer" }),
    });
    expect(grapheScanne).toBe(false); // le graphe n'a PAS été scanné
    expect(organeGagnant).toBe("composer");
    expect(ctx.traces.filter((t) => t.statut === "evite")).toHaveLength(4);
  });

  it("O4c — erreur d'un organe : tracée, cascade continue (jamais de requête morte)", async () => {
    const ctx = planifierRoutes({ intention: "x", tache: "chat", aKnowledgeContext: false, estGeneratif: false, estCalcul: false });
    const { organeGagnant } = await executerRoutes(ctx, {
      pilotage: () => { throw new Error("pont indisponible"); },
      connaissances: () => null,
      memoireUtilisateur: () => null,
      compartiments: () => null,
      corpusPrioritaire: () => ({ texte: "réponse corpus après l'échec" }),
    });
    const tracePilotage = ctx.traces.find((t) => t.organe === "pilotage");
    expect(tracePilotage?.statut).toBe("echec");
    expect(tracePilotage?.detail).toContain("pont indisponible");
    expect(organeGagnant).toBe("corpusPrioritaire");
  });

  it("O5 — résumé pour raw.orchestration : évités, gagnant, ms cumulés", async () => {
    const ctx = planifierRoutes({ intention: "INTENTION_GENERALE", tache: "chat", aKnowledgeContext: false, estGeneratif: true, estCalcul: false });
    await executerRoutes(ctx, { pilotage: () => null, vocation: () => null, composer: () => ({ texte: "ok" }) });
    const resume = resumeOrchestration(ctx, "composer");
    expect(resume.organeGagnant).toBe("composer");
    expect((resume.organesEvites as string[]).length).toBeGreaterThan(0);
    expect((resume.traces as unknown[]).length).toBe(ctx.traces.length);
    expect(typeof resume.msOrganes).toBe("number");
    expect(resume.msOrganes).toBeGreaterThanOrEqual(0);
    expect((resume.signaux as Record<string, unknown>).estGeneratif).toBe(true);
  });
});
