/**
 * TEST P2-7 — FUSION MULTIMODALE RÉELLE : un événement commun relie
 * perception visuelle, analyse audio et compréhension linguistique avec des
 * ARTEFACTS RÉELLEMENT DÉCODABLES (PNG par signatures, WAV par chunks RIFF)
 * et une vérification croisée des modalités.
 *
 * HONNÊTETÉ : le WAV est un design sonore de scène (PAS de parole) ; le PNG
 * est structurel (PAS du photoréalisme) — les tests vérifient ce qui est
 * réel, jamais des capacités simulées.
 */

import { expect, it } from "vitest";
import { writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { construireEvenementCommun } from "@/lib/neural/multimodal/evenement-commun";
import { capturerSnapshot } from "@/lib/neural/generation/snapshot";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

it(
  "P2-7 — événement commun : image+audio décodables, description liée, cohérence croisée",
  { timeout: 180000 },
  async () => {
    const runtime = getNeuralRuntime();
    const snapshot = capturerSnapshot(runtime.reseau, "événement multimodal de test");
    const evenement = await construireEvenementCommun("Un phare sur une falaise au coucher de soleil, bruit des vagues", snapshot);

    // ARTEFACTS RÉELS ET DÉCODABLES (octet par octet) :
    expect(evenement.artefacts.image.decodeValide, "PNG décodé par signatures réelles").toBe(true);
    expect(evenement.artefacts.image.largeur).toBeGreaterThan(0);
    expect(evenement.artefacts.image.hauteur).toBeGreaterThan(0);
    expect(evenement.artefacts.audio.decodeValide, "WAV décodé par chunks RIFF/fmt réels").toBe(true);
    expect(evenement.artefacts.audio.frequenceEchantillonnage).toBeGreaterThanOrEqual(8000);
    expect(Math.abs(evenement.artefacts.audio.dureeSecondesCalculee - 3)).toBeLessThanOrEqual(0.2);

    // REPRÉSENTATION COMMUNE : toutes les modalités décrivent le MÊME événement :
    expect(evenement.scene.sujet).not.toBe("");
    expect(evenement.audio.nature).toBe("son");
    expect(evenement.description.length).toBeGreaterThan(20);

    // VÉRIFICATION CROISÉE (raisons honnêtes, cohérence réelle) :
    expect(evenement.coherenceCroisee.accepte, `raisons: ${evenement.coherenceCroisee.raisons.join("; ")}`).toBe(true);

    // ARCHIVAGE des artefacts réels :
    const dossier = join(process.cwd(), "var", "multimodal");
    mkdirSync(dossier, { recursive: true });
    const evenementJson = join(dossier, "evenement-commun.json");
    writeFileSync(evenementJson, JSON.stringify(evenement, null, 2));
    copyFileSync(evenementJson, `${destinationPreuves()}/evenement-commun-multimodal.json`);
  },
);
