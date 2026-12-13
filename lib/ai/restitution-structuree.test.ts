import { describe, expect, it } from "vitest";

import { sectionRestitutionStructuree } from "@/lib/ai/restitution-structuree";
import { sectionConditionExecution } from "@/lib/gen3/condition-execution";

/**
 * Garde de la restitution structurée (demande produit 2026-12-13) : le bloc
 * de raisonnement affiché et la structure en 4 niveaux sont injectés pour les
 * demandes substantielles, absents (version compacte) pour les demandes
 * simples ; la doctrine de données (R2 permanent, terminal d'abord, serveur
 * d'exécution uniquement pour le code) est présente dans la condition
 * permanente.
 */
describe("restitution-structuree", () => {
  it("niveau simple : version compacte sans bloc affiché ni 4 niveaux", () => {
    const section = sectionRestitutionStructuree("simple");
    expect(section).not.toContain("<raisonnement_profond>");
    expect(section).not.toContain("NIVEAU 4");
    expect(section).toContain("RESTITUTION CLAIRE");
  });

  it("niveaux avancés : bloc de raisonnement affiché + restitution 4 niveaux", () => {
    for (const niveau of ["avancee", "complexe", "extreme"] as const) {
      const section = sectionRestitutionStructuree(niveau);
      expect(section).toContain("<raisonnement_profond>");
      expect(section).toContain("RÉFLEXION NIVEAU 1");
      expect(section).toContain("RÉFLEXION NIVEAU 2");
      expect(section).toContain("RÉFLEXION NIVEAU 3");
      expect(section).toContain("NIVEAU 1 — ANCRAGE IMMÉDIAT");
      expect(section).toContain("NIVEAU 2 — ARCHITECTURE VISUELLE");
      expect(section).toContain("NIVEAU 3 — PROFONDEUR");
      expect(section).toContain("NIVEAU 4 — ACTIONNABILITÉ");
      expect(section).toContain("ADAPTATION (règle d'or)");
    }
  });

  it("le bloc affiché ne remplace jamais la réponse", () => {
    const section = sectionRestitutionStructuree("complexe");
    expect(section).toContain("ne remplace JAMAIS la réponse");
  });

  it("la doctrine de données est dans la condition permanente", () => {
    const section = sectionConditionExecution();
    expect(section).toContain("DOCTRINE DE DONNÉES");
    expect(section).toContain("STOCKAGE PERMANENT");
    expect(section).toContain("EN TEMPS RÉEL");
    expect(section).toContain("TERMINAL VIRTUEL");
    expect(section).toContain("UNIQUEMENT aux exécutions de code");
  });
});
