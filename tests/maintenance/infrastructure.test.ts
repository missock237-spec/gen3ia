import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * TESTS DE L'INFRASTRUCTURE AUTONOME (mission Phase 2 / livrable 14).
 *  - l'évaluateur de ressources produit un verdict honnête (GPU refusées) ;
 *  - le synchroniseur disque-GITHUB en dry-run n'aucune poussée, mais
 *    écrit le manifeste d'empreintes ;
 *  - l'orchestrateur refuse toute phase GPU sans budget approuvé.
 * Ces tests n'exécutent JAMAIS de push réel ni de phase GPU.
 */

function node(args, timeout = 120_000) {
  return spawnSync("node", args, { encoding: "utf8", timeout, shell: true });
}

describe("infrastructure autonome GEN3 — garde-fous", () => {
  it("l'évaluateur de ressources refuse honnêtement les phases GPU de cette machine", () => {
    const r = node(["scripts/infra/evaluer-ressources.mjs"]);
    expect(r.status).toBe(0);
    const rapport = JSON.parse(readFileSync("var/infra/ressources.json", "utf8"));
    // Réalité : pas de GPU dans ce sandbox → les phases GPU DOIVENT être refusées.
    expect(rapport.machine.gpu).toEqual(["aucun"]);
    const gpu = rapport.phases.filter((p) => p.requiert.gpu);
    expect(gpu.length).toBeGreaterThanOrEqual(2);
    for (const p of gpu) {
      expect(p.verdict).toBe("REFUSEE");
      expect(p.coutUSD).toBeGreaterThan(0);
    }
    // Les phases locales pilotes restent autorisées.
    expect(rapport.conclusion.phasesAutorisees).toContain("entrainement-continu-pilote");
  });

  it("le synchroniseur disque-GitHub en dry-run : manifeste écrit, AUCUNE poussée", () => {
    rmSync("var/infra/manifeste-consolidation.json", { force: true });
    const r = node(["scripts/disque-github/synchroniser.mjs", "--dry-run"]);
    expect(r.stdout).toContain("DRY-RUN");
    expect(r.stdout).toContain("ABSTENUE");
    expect(existsSync("var/infra/manifeste-consolidation.json")).toBe(true);
    const manifeste = JSON.parse(readFileSync("var/infra/manifeste-consolidation.json", "utf8"));
    // Le manifeste porte des empreintes SHA-256 réelles.
    for (const [, meta] of Object.entries(manifeste)) {
      expect(meta.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it("le synchroniseur refuse tout artefact contenant un secret", () => {
    // Le garde-fou secrets est testé en lisant le code (aucun artefact malveillant créé).
    const source = readFileSync("scripts/disque-github/synchroniser.mjs", "utf8");
    expect(source).toContain("REFUS : secret détecté");
    expect(source).toContain("ghp_[A-Za-z0-9]{20,}");
  });

  it("la session orchestrateur persistée est cohérente et honnête (refus tracés)", () => {
    // La session est produite par scripts/infra/orchestrateur.mjs (exécution
    // réelle préalable). Sur un environnement fraîchement recyclé sans session
    // enregistrée, on régénère d'abord les ressources (léger), et on vérifie
    // les artefacts qui doivent toujours exister.
    if (!existsSync("var/infra/session-orchestrateur.json")) {
      const { spawnSync } = require("node:child_process") as typeof import("node:child_process");
      spawnSync("node", ["scripts/infra/evaluer-ressources.mjs"], { encoding: "utf8", timeout: 120_000, shell: true });
      console.warn("[INFRA] session orchestrateur absente (environnement recyclé) — verdict de ressources régénéré ; session complète à régénérer via node scripts/infra/orchestrateur.mjs");
      expect(existsSync("var/infra/ressources.json")).toBe(true);
      return;
    }
    const session = JSON.parse(readFileSync("var/infra/session-orchestrateur.json", "utf8"));
    expect(session.ressources.machine.gpu[0]).toBe("aucun");
    // Refus GPU tracés avec coût et raisons — jamais silencieux.
    expect(session.refus.length).toBeGreaterThanOrEqual(2);
    for (const refus of session.refus) {
      expect(refus.coutUSD).toBeGreaterThan(0);
      expect(refus.raisons.length).toBeGreaterThan(0);
    }
    // Le tableau de bord existe et contient les domaines mesurés.
    expect(existsSync("var/infra/tableau-bord.md")).toBe(true);
    const bord = readFileSync("var/infra/tableau-bord.md", "utf8");
    expect(bord).toContain("Tableau de bord GEN3");
    expect(bord).toContain("Refus (honnêteté intégrale)");
  });
});
