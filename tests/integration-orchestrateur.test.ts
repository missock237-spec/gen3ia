/**
 * INTÉGRATION ORCHESTRATEUR × MOTEUR (ÉTAPE B) : une requête réelle traverse
 * le plan cognitif et sa TRAÇABILITÉ sort dans raw.orchestration — organes
 * évités visibles de l'extérieur, gagnant identifié, signaux enregistrés.
 * Passer par l'orchestrateur ne doit RIEN changer aux réponses historiques
 * (les mêmes questions donnent les mêmes sources).
 */

import { expect, it } from "vitest";
import { writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

interface OrchestrationVue {
  signaux: Record<string, unknown>;
  organesEvites: string[];
  organeGagnant: string | null;
  traces: Array<{ organe: string; statut: string; ms: number }>;
}

async function orchestrationDe(prompt: string): Promise<{ orchestration: OrchestrationVue; texte: string; source: string }> {
  const runtime = getNeuralRuntime();
  const r = await runtime.engine.generate({ task: "chat", messages: [{ role: "user", content: prompt }] });
  const raw = r.raw as { orchestration?: OrchestrationVue; langage?: { source?: string } };
  expect(raw.orchestration, "la traçabilité cognitive doit être présente sur chaque tour").toBeDefined();
  return { orchestration: raw.orchestration!, texte: r.text, source: raw.langage?.source ?? "?" };
}

it("INTÉGRATION — traçabilité cognitive sur requête de connaissance", async () => {
  const { orchestration, texte } = await orchestrationDe("Décris la photosynthèse");
  expect(orchestration.signaux).toBeDefined();
  expect(orchestration.traces.length).toBeGreaterThan(0);
  expect(orchestration.organeGagnant).not.toBeNull();
  expect(texte.length).toBeGreaterThan(0);
  // Le plan d'une question de connaissance AUTORISE la construction.
  const traceConstruction = orchestration.traces.find((t) => t.organe === "construction");
  expect(traceConstruction?.statut).not.toBe("evite");
});

it("INTÉGRATION — demande générative : le graphe n'est PAS scanné (organe évité tracé)", async () => {
  const { orchestration } = await orchestrationDe("Dessine-moi un phare au bord de la mer, s'il te plaît");
  expect(orchestration.organesEvites).toContain("construction");
  expect(orchestration.organesEvites).toContain("corpusPrioritaire");
  expect(orchestration.organesEvites).toContain("compartiments");
  // Le gagnant doit être un organe GARDÉ (vocation porte la charte créative
  // et peut répondre avant composer — les évités ne répondent jamais).
  expect(orchestration.organeGagnant).not.toBeNull();
  expect(orchestration.organesEvites).not.toContain(orchestration.organeGagnant ?? "");
});

it("INTÉGRATION — demande de calcul : compartiments autorisés, construction évitée", async () => {
  const { orchestration } = await orchestrationDe("Calcule la somme de 137 et 259");
  expect(orchestration.organesEvites).toContain("construction");
  const traceCompartiments = orchestration.traces.find((t) => t.organe === "compartiments");
  expect(traceCompartiments?.statut).not.toBe("evite");
});

it("ARCHIVAGE — preuve d'orchestration copiée dans download/", async () => {
  const { orchestration, texte, source } = await orchestrationDe("Qu'est-ce que le DNS ?");
  const preuve = {
    horodatage: new Date().toISOString(),
    question: "Qu'est-ce que le DNS ?",
    source: source,
    texte: texte.slice(0, 120),
    orchestration,
  };
  const dossier = join(process.cwd(), "var", "orchestration");
  mkdirSync(dossier, { recursive: true });
  const fichier = join(dossier, "preuve-orchestration.json");
  writeFileSync(fichier, JSON.stringify(preuve, null, 2));
  copyFileSync(fichier, `${destinationPreuves()}/preuve-orchestration-gen3.json`);
  expect(orchestration.organeGagnant).not.toBeNull();
});
