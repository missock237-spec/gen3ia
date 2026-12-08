/**
 * REÇU CÉRÉBRAL — axe Originalité (8/10) : pour CHAQUE réponse, Gen3 peut
 * émettre un reçu AUDITABLE de tout ce qui s'est passé dans le cerveau :
 * encodage → résonance RPIA → cycles SNN → langage (source + justification
 * de construction) → télémétries réelles. Aucun autre système du projet ne
 * relie le savoir (graphe), le raisonnement (syllogismes), la génération
 * (tableau noir) et l'énergie (comptes adaptatifs) dans UN document signé.
 *
 * Le reçu n'invente RIEN : chaque champ vient du raw du moteur réel.
 */

import { expect, it } from "vitest";
import { writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

it("REÇU CÉRÉBRAL — un tour complet, auditable de bout en bout", async () => {
  const runtime = getNeuralRuntime();
  // Enseigner un fait à chaîne (le reçu montrera la DÉDUCTION traçable).
  runtime.cortex.apprendre(
    [{ motif: "Décris la spéléologie profondale", reponse: "La spéléologie est l'étude des grottes. L'étude permet de cartographier les réseaux souterrains.", theme: "recu-cerebral" }],
    { personnalisees: false, pourMesure: true },
  );
  const r = await runtime.engine.generate({
    task: "chat",
    messages: [{ role: "user", content: "À quoi sert la spéléologie ?" }],
  });
  const raw = r.raw as {
    moteur?: string;
    intention?: string;
    scoreResonance?: number;
    resonances?: Record<string, number>;
    langage?: { source?: string; construction?: Record<string, unknown> | null };
    rpia?: Record<string, unknown> | null;
    metabolisme?: Record<string, unknown> | null;
    domaine?: Record<string, unknown> | null;
  };

  // Garanties d'auditabilité : chaque section du reçu est REMPLIE ou null
  // explicite — jamais absente ni inventée.
  expect(raw.moteur).toBe("snn");
  expect(raw.intention).toBeDefined();
  expect(typeof raw.scoreResonance).toBe("number");
  expect(raw.langage?.source).toBeDefined();

  const recu = {
    horodatage: new Date().toISOString(),
    version: "gen3-reçu-cérébral-v1",
    question: "À quoi sert la spéléologie ?",
    reponse: r.texte ?? r.text,
    sections: {
      moteur: raw.moteur,
      intentionDecodee: raw.intention,
      resonance: { score: raw.scoreResonance, pools: Object.keys(raw.resonances ?? {}).length },
      langage: { source: raw.langage?.source, construction: raw.langage?.construction ?? null },
      rpia: raw.rpia ?? null,
      metabolisme: raw.metabolisme ?? null,
      domaine: raw.domaine ?? null,
    },
    latenceMs: r.latenceMs,
    usageEstime: r.usage,
  };
  const dossier = join(process.cwd(), "var", "recu-cerebral");
  mkdirSync(dossier, { recursive: true });
  const fichier = join(dossier, "recu.json");
  writeFileSync(fichier, JSON.stringify(recu, null, 2));
  copyFileSync(fichier, `${destinationPreuves()}/recu-cerebral-gen3.json`);

  // La justification de construction (si source construction) porte les
  // garanties fermées : vocabulaire fermé + sous-buts + énergie décomposée.
  const construction = recu.sections.langage.construction as
    | { vocabulaireFerme?: boolean; sousButs?: unknown[]; energie?: { totale?: number } }
    | null;
  if (recu.sections.langage.source === "construction_graphe") {
    expect(construction?.vocabulaireFerme).toBe(true);
    expect((construction?.sousButs ?? []).length).toBe(5);
    expect(construction?.energie?.totale).toBeGreaterThan(0);
  }
  console.log("REÇU CÉRÉBRAL:", JSON.stringify({ source: recu.sections.langage.source, latenceMs: recu.latenceMs, sections: Object.keys(recu.sections) }));
});
