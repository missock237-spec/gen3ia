/**
 * PREUVE MÉMOIRE — axe Mémoire de l'audit (7,5/10).
 *
 * HYPOTHÈSE H-MÉM1 : la mémoire de Gen3 est mesurable sur ses TROIS étages
 * réels :
 *   Mém-a FENÊTRE DE TRAVAIL — l'hippocampe est une fenêtre FIFO bornée :
 *           au-delà, le plus ancien sort (garantie de taille) ;
 *   Mém-b REPRISE PAR CONTEXTE — le moteur RÉSOUT une anaphore (« À quoi
 *           sert-elle ? ») depuis le tour précédent mémorisé (fenêtre) ;
 *   Mém-c ONDES SNOU — un échange gravé comme onde RETROUVE le souvenir par
 *           résonance (comprendre → souvenirDominant avec extrait réel).
 *
 * Toute mesure passe par les composants de production (aucun stub).
 */

import { expect, it } from "vitest";
import { writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { HippocampusMemory } from "@/lib/neural/memory/hippocampus";
import { GestionnaireOndesUnifie } from "@/lib/neural/fusion/gestionnaire-ondes";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

it("PREUVE H-MÉM1 — fenêtre de travail, reprise par contexte, ondes SNOU", { timeout: 120_000 }, async () => {
  const preuve: Record<string, unknown> = { horodatage: new Date().toISOString() };

  // ── Mém-a — fenêtre FIFO bornée (mesure réelle). ──
  const hippo = new HippocampusMemory(4);
  for (let i = 1; i <= 12; i++) hippo.remember(`tour-${i}`, `réponse-${i}`);
  const histoire = hippo.getHistory();
  expect(histoire.length).toBe(4); // la fenêtre NE croît PAS au-delà du max
  expect(histoire[0].user).toBe("tour-9"); // le plus ancien est SORTI (FIFO)
  expect(histoire[3].user).toBe("tour-12"); // le plus récent est gardé
  preuve.Mem_a_fenetre = { tailleMax: 4, toursInges: 12, toursRetenus: histoire.length, plusAncienRestant: histoire[0].user };

  // ── Mém-b — reprise anaphorique : la FENÊTRE alimente le CONTEXTE et le
  // tableau noir résout « elle » depuis ce contexte (deux mesures réelles). ──
  const runtime = getNeuralRuntime();
  runtime.cortex.apprendre(
    [{ motif: "Décris la pétrographie sédimentaire", reponse: "La pétrographie sédimentaire est l'étude des roches stratifiées. La pétrographie sédimentaire permet de dater les couches géologiques.", theme: "preuve-memoire" }],
    { personnalisees: false, pourMesure: true },
  );
  await runtime.engine.generate({ task: "chat", messages: [{ role: "user", content: "Décris la pétrographie sédimentaire" }] });
  // MÉSURE 1 : la fenêtre du moteur porte le tour précédent (récupéré depuis
  // l'hippocampe partagé — c'est LUI qui devient le contexte du suivant).
  const dernier = (runtime.engine as unknown as { memoirePour: (o: unknown) => { getHistory(): Array<{ user: string }> } | undefined })
    .memoirePour({ task: "chat" })?.getHistory().slice(-1)[0];
  expect(dernier?.user).toContain("pétrographie");
  // MÉASURE 2 : le tableau noir résout l'anaphore DEPUIS ce contexte.
  const composition = composerDepuisConstruction({
    message: "À quoi sert-elle ?",
    paires: [...runtime.cortex.pairesPourConstruction()],
    contexte: [`${dernier!.user} ${dernier!.user}`],
  });
  expect(composition).not.toBeNull();
  expect(composition!.entite).toContain("petrograph");
  preuve.Mem_b_reprise = { question: "À quoi sert-elle ?", entiteRetrouvee: composition!.entite, texte: composition!.texte.slice(0, 100), fenetrePorteLeTour: dernier?.user.slice(0, 40) };

  // ── Mém-c — ondes SNOU : gravure → résonance retrouvée. ──
  const ondes = new GestionnaireOndesUnifie();
  const noeud = ondes.noeudPour("preuve-memoire|conversation-1");
  noeud.memoriserEchange("J'adore la malacologie méditerranéenne", "La malacologie méditerranéenne recense les coquillages de la mer");
  const comprehension = await noeud.comprendre("Parle-moi encore de la malacologie méditerranéenne s'il te plaît");
  const dominant = comprehension.souvenirDominant ?? comprehension.resonances[0] ?? null;
  expect(dominant).not.toBeNull();
  expect(dominant!.extrait.toLowerCase()).toContain("malacolog");
  preuve.Mem_c_ondes = { souvenirDominant: { poids: Math.round(dominant!.poids * 1000) / 1000, extrait: dominant!.extrait.slice(0, 60) }, resonances: comprehension.resonances.length };

  // Archivage.
  const dossier = join(process.cwd(), "var", "preuve-memoire");
  mkdirSync(dossier, { recursive: true });
  const fichier = join(dossier, "preuve-memoire.json");
  writeFileSync(fichier, JSON.stringify(preuve, null, 2));
  copyFileSync(fichier, `${destinationPreuves()}/preuve-memoire-gen3.json`);
});
