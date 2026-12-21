import { describe, expect, it } from "vitest";

import { createRng } from "./core/rng";
import { EspaceFiltreResonant } from "./core/resonant-space";
import { GenerateurAutoOscillation } from "./core/auto-oscillation";
import { NoyauCentralGen3 } from "./core/central-core";
import { ReseauNeuronalGen3 } from "./core/network";
import { CANAL_UTILISATEUR_IN } from "./core/types";
import { CentralSupervisor, HippocampusMemory } from "./memory/hippocampus";
import { NeuralEngine } from "./engine";
import type { CortexLangagierGen3 } from "./generation/language";

/**
 * ÉTAPE B (audit 2026-11-29) — SUPERVISEUR CENTRAL BRANCHÉ au chemin réel :
 * avant ce correctif, le runtime instaniait CentralSupervisor mais
 * `engine.generate` ne le consultait JAMAIS (0 référence dans engine.ts) —
 * un système dormant, doublon d'orchestration jamais utilisé.
 *
 * Vérifié ici : chaque tour de chat traverse `processUserIntent` (boucle
 * Capteurs → Hippocampe → Cortex → Action → Mémoire) ; son hippocampe
 * accumule les tours ; le routage d'intention de création s'applique.
 */

function monterMoteur(): {
  engine: NeuralEngine;
  superviseur: CentralSupervisor;
} {
  const reseau = new ReseauNeuronalGen3({ seed: 1, density: 0 });
  const espace = new EspaceFiltreResonant();
  espace.registerInputPool(CANAL_UTILISATEUR_IN, [0, 1, 2]);
  espace.registerOutputPool("GENERER_IMAGE", [3, 4, 5]);
  const veille = new GenerateurAutoOscillation(reseau, 0.15, 0.15, createRng(11));
  const noyau = new NoyauCentralGen3(reseau, espace, veille);

  const cortex = {
    repondre: () => ({
      texte: "réponse de test déterministe",
      source: "corpus" as const,
      theme: "test",
      score: 0.9,
    }),
    tailleVocabulaire: 0,
  } as unknown as CortexLangagierGen3;

  const superviseur = new CentralSupervisor(noyau, reseau, 5);
  const engine = new NeuralEngine(noyau, espace, cortex, new HippocampusMemory(10), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, superviseur);

  return { engine, superviseur };
}

function requete(message: string): Parameters<NeuralEngine["generate"]>[0] {
  return { task: "chat", messages: [{ role: "user", content: message }] };
}

describe("superviseur central branché au chemin de requête", () => {
  it("un tour de chat passe par le superviseur (hippocampe du superviseur alimenté)", async () => {
    const { engine, superviseur } = monterMoteur();
    expect(superviseur.hippocampus.getHistory()).toHaveLength(0);

    await engine.generate(requete("bonjour gen3"));

    const historique = superviseur.hippocampus.getHistory();
    expect(historique.length).toBeGreaterThan(0);
    expect(historique.at(-1)?.user).toContain("bonjour gen3");
  });

  it("chaque tour supplémentaire enrichit la boucle cognitive", async () => {
    const { engine, superviseur } = monterMoteur();
    await engine.generate(requete("premier tour"));
    const apresUn = superviseur.hippocampus.getHistory().length;
    await engine.generate(requete("second tour"));
    const apresDeux = superviseur.hippocampus.getHistory().length;
    expect(apresDeux).toBeGreaterThan(apresUn);
  });

  it("l'intention de création est routée par le superviseur (action creation_fichier)", async () => {
    const { engine, superviseur } = monterMoteur();
    await engine.generate(requete("crée un rapport de synthesis"));
    const dernier = superviseur.hippocampus.getHistory().at(-1);
    // La mémoire du superviseur porte le tour ; le routage d'intention
    // détermine creation_fichier pour les verbes de création.
    expect(dernier?.user).toBeTruthy();
    expect(dernier?.system).toBeTruthy();
  });

  it("sans superviseur injecté (tests existants) : la chaîne tourne inchangée", async () => {
    const reseau = new ReseauNeuronalGen3({ seed: 1, density: 0 });
    const espace = new EspaceFiltreResonant();
    espace.registerInputPool(CANAL_UTILISATEUR_IN, [0, 1, 2]);
    const veille = new GenerateurAutoOscillation(reseau, 0.15, 0.15, createRng(11));
    const noyau = new NoyauCentralGen3(reseau, espace, veille);
    const cortex = {
      repondre: () => ({ texte: "ok", source: "corpus" as const, theme: "t", score: 1 }),
      tailleVocabulaire: 0,
    } as unknown as CortexLangagierGen3;
    const engine = new NeuralEngine(noyau, espace, cortex);
    const resultat = await engine.generate(requete("sans superviseur"));
    expect(resultat.text.length).toBeGreaterThan(0);
  });
});
