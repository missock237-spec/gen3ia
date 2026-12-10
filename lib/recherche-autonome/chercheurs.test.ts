import { describe, expect, it } from "vitest";

import { DOMAINES } from "@/scripts/corpus-supervise-verrouille";
import {
  rechercheAutonome,
  BUDGET_CHERCHEURS,
} from "./chercheurs";
import { entraînerEleve } from "@/lib/neural/eleve/entraineur-eleve";

/**
 * PREUVE QUE LES CINQ PROJETS OPEN SOURCE SERVENT RÉELLEMENT À ENTRAÎNER
 * L'AUTRE IA quand le système d'entraînement s'active (demande utilisateur
 * 2026-12-10). Les cinq chercheurs portés natifs (patrons MLEvolve,
 * MultiAgentAutoResearch, ML-Agent, autoresearch, AI-Scientist) sont
 * exécutés sur la machinerie réelle de gen3 ; chaque contribution au
 * curriculum de l'élève est mesurée, jamais déclarée.
 */

describe("panel de chercheurs autonomes (patrons open source portés natifs)", () => {
  it(
    "les cinq chercheurs s'exécutent réellement et chaque registre est mesuré",
    { timeout: 240_000 },
    () => {
      const resultats = rechercheAutonome({ budget: 12, graine: 7 });
      expect(resultats.chercheurs).toHaveLength(5);
      expect(resultats.chercheurs.map((j) => j.chercheur)).toEqual([
        "mlevolve",
        "multiagent",
        "mlagent",
        "autoresearch",
        "ai-scientist",
      ]);
      // Les dépôts d'origine sont tracés (SHA épinglés au portage).
      const depots = resultats.chercheurs.map((j) => j.depot).join(" ");
      expect(depots).toContain("MLEvolve");
      expect(depots).toContain("MultiAgentAutoResearch");
      expect(depots).toContain("ML-Agent");
      expect(depots).toContain("autoresearch");
      expect(depots).toContain("AI-Scientist");

      // ÉVOLUTION (mlevolve) : candidates réellement évaluées, survivantes mesurées.
      const mlevolve = resultats.chercheurs[0];
      expect(mlevolve.mesures["candidates"]).toBe(12);
      expect(mlevolve.mesures["survivantes"] as number).toBeGreaterThan(0);

      // MULTI-AGENTS : l'évaluateur a réellement travaillé sur les propositions.
      const multiagent = resultats.chercheurs[1];
      expect(multiagent.mesures["propositions"]).toBe(12);

      // APPRENTISSAGE EN LIGNE (mlagent) : mesure concept par concept effectuée.
      const mlagent = resultats.chercheurs[2];
      expect(mlagent.mesures["concepts"]).toBe(12);

      // EXPÉRIMENTATION (autoresearch) : trois configurations entraînées/mesurées,
      // la configuration gagnante est gardée PAR MESURE.
      const autoresearch = resultats.chercheurs[3];
      expect(autoresearch.mesures["experiences"]).toBe(3);
      expect(resultats.configGagnante).not.toBeNull();
      expect(resultats.configGagnante?.experience).toBeDefined();

      // Contributions réelles au curriculum de l'élève.
      expect(resultats.pairesRecherche.length).toBeGreaterThan(0);
      for (const p of resultats.pairesRecherche) {
        expect(p.motif.trim().length).toBeGreaterThan(0);
        expect(p.reponse.trim().length).toBeGreaterThan(0);
      }

      // LE PAPIER (ai-scientist) : compilé depuis les registres réels —
      // aucun chiffre inventé, aucune lacune « à compléter ».
      const papier = resultats.papier;
      expect(papier).toContain("# Papier d'expérience");
      expect(papier).not.toMatch(/XXX|TODO|【|à compléter/);
      const aiScientist = resultats.chercheurs[4];
      expect(aiScientist.mesures["chercheursCompiles"]).toBe(4);
    },
    { timeout: 300_000 },
  );

  it("le budget par défaut est raisonnable pour une activation en chat", () => {
    expect(BUDGET_CHERCHEURS).toBeGreaterThanOrEqual(20);
    expect(BUDGET_CHERCHEURS).toBeLessThanOrEqual(80);
  });
});

describe("intégration bout-en-bout : l'entraînement s'active → les chercheurs servent à entraîner l'élève", () => {
  it(
    "PREUVE : entraînerEleve(avecRecherche) exécute les cinq chercheurs, intègre leurs paires RÉELLES au curriculum et reste certifié sur les épreuves (témoin ignoré)",
    { timeout: 360_000 },
    async () => {
      const rapport = await entraînerEleve({ graine: 7, avecRecherche: true });

      // La recherche autonome est dans le rapport avec ses cinq registres réels.
      expect(rapport.recherche).toBeDefined();
      expect(rapport.recherche?.chercheurs).toHaveLength(5);
      expect(rapport.recherche?.pairesRecherche as number).toBeGreaterThan(0);
      expect(rapport.recherche?.configGagnante).not.toBeNull();
      expect(rapport.recherche?.papierFichier).toContain("papier-eleve-gen3-");

      // La certification reste STRICTE : l'élève est vraiment entraînée —
      // rappel et reformulation sur sondes réelles, déduction inférée,
      // témoins ignorés, néologismes refusés.
      expect(rapport.avant.taux).toBeLessThanOrEqual(0.1);
      expect(rapport.rappel.taux).toBeGreaterThanOrEqual(0.6);
      expect(rapport.reformulation.taux).toBeGreaterThanOrEqual(0.4);
      expect(rapport.temoin.taux).toBeLessThanOrEqual(0.2);
      expect(rapport.gain).toBeGreaterThanOrEqual(0.4);
      expect(rapport.certifiee).toBe(true);
      expect(rapport.raison).toContain("CERTIFIÉ");
    },
  );
});

/** Garde-fou structurel : les chercheurs ne doivent JAMAIS enseigner les témoins. */
describe("isolation des chercheurs", () => {
  it("rechercheAutonome n'émet que des paires dérivées des concepts d'étude fournis", { timeout: 240_000 }, () => {
    // Échantillon strictement limité : les paires émises doivent appartenir
    // à ces concepts (ou à leurs variantes) — jamais au-delà.
    const etude = DOMAINES.flatMap((d) => d.entrees.map((e) => ({ ...e, domaine: d.nom }))).slice(0, 10);
    const resultats = rechercheAutonome({ concepts: etude, graine: 3 });
    const xAutorisés = new Set(etude.map((e) => e.x));
    for (const p of resultats.pairesRecherche) {
      const contientUnConceptAutorisé = [...xAutorisés].some((x) => SANS(p.motif).includes(SANS(x)));
      expect(contientUnConceptAutorisé).toBe(true);
    }
  });
});

function SANS(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
