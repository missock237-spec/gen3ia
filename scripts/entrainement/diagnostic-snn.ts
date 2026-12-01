/**
 * DIAGNOSTIC SNN — pourquoi le routage de domaine n'apprend pas sur les
 * textes du corpus ? Trois variantes de fenêtrage lexical testées avec
 * trainDomaines/evaluerEchantillonsDomaines sur des données réelles du corpus.
 *
 * Usage : npx tsx scripts/entrainement/diagnostic-snn.ts
 */
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { join } from "node:path";

import { enregistrerPoolsDIntention, enregistrerPoolsDomaines, NeuralTrainer } from "../../lib/neural/training/trainer";
import { ReseauNeuronalGen3 } from "../../lib/neural/core/network";
import { EspaceFiltreResonant } from "../../lib/neural/core/resonant-space";
import { GenerateurAutoOscillation } from "../../lib/neural/core/auto-oscillation";
import { NoyauCentralGen3 } from "../../lib/neural/core/central-core";
import { createRng } from "../../lib/neural/core/rng";

const MAPPE: Record<string, string> = {
  mathematiques: "DOM_RECHERCHE_SCIENTIFIQUE",
  logique: "DOM_MULTIMODAL",
  algorithmique: "DOM_DEVELOPPEMENT_WEB",
  statistiques: "DOM_ANALYSE_DONNEES",
  langage: "DOM_REDACTION_DOCUMENTS",
  "sciences-fondamentales": "DOM_SCIENCES_HUMAINES",
};

async function textesDuCorpus(fenetreMots: number) {
  const out: Array<{ text: string; label: string }> = [];
  for (const index of [0, 1, 2, 3]) {
    const flux = createReadStream(join("var/corpus", `gen3-corpus-${String(index).padStart(4, "0")}.jsonl`), "utf8");
    const lignes = createInterface({ input: flux });
    let pris = 0;
    let i = 0;
    for await (const ligne of lignes) {
      if (!ligne.trim()) continue;
      const doc = JSON.parse(ligne);
      if (doc.type === "fin-de-fichier") break;
      const label = MAPPE[doc.domaine];
      if (!label || pris >= 20 || i % 2000 !== 0) { i++; continue; }
      const mots = doc.question.toLowerCase().replace(/\d+/g, "n").replace(/[^a-z\s-]/g, " ").split(/\s+/).filter(Boolean);
      out.push({ text: mots.slice(0, fenetreMots).join(" "), label });
      pris++;
      i++;
    }
    lignes.close(); flux.destroy();
  }
  return out;
}

function assembler() {
  const reseau = new ReseauNeuronalGen3({ seed: 5, density: 0.05 });
  const espace = new EspaceFiltreResonant();
  espace.registerInputPool("utilisateur_in", [38, 39]);
  enregistrerPoolsDIntention(espace);
  enregistrerPoolsDomaines(espace);
  const veille = new GenerateurAutoOscillation(reseau, 0.15, 0.15, createRng(31));
  const noyau = new NoyauCentralGen3(reseau, espace, veille);
  return new NeuralTrainer(reseau, espace, veille, noyau);
}

async function main() {
for (const fenetre of [4, 8, 12]) {
  const train = await textesDuCorpus(fenetre);
  const val: Array<{ text: string; label: string }> = [];
  // validation : 6 textes du fichier 10 (jamais entraîné)
  const flux = createReadStream(join("var/corpus", "gen3-corpus-0010.jsonl"), "utf8");
  const lignes = createInterface({ input: flux });
  let pris = 0;
  let i = 0;
  for await (const ligne of lignes) {
    if (!ligne.trim()) continue;
    const doc = JSON.parse(ligne);
    if (doc.type === "fin-de-fichier") break;
    const label = MAPPE[doc.domaine];
    if (!label || pris >= 6 || i % 3000 !== 0) { i++; continue; }
    const mots = doc.question.toLowerCase().replace(/\d+/g, "n").replace(/[^a-z\s-]/g, " ").split(/\s+/).filter(Boolean);
    val.push({ text: mots.slice(0, fenetre).join(" "), label });
    pris++; i++;
  }
  lignes.close(); flux.destroy();

  const entraineur = assembler();
  const aFroid = entraineur.evaluerEchantillonsDomaines(val, 4);
  for (let c = 0; c < 3; c++) await entraineur.trainDomaines(train, { epochs: 4, lrBoost: 0.15, testRatio: 0 });
  const apres = entraineur.evaluerEchantillonsDomaines(val, 4);
  console.log(`fenêtre ${fenetre} mots : train ${train.length} · val ${val.length} · à froid ${(aFroid * 100).toFixed(0)} % → après ${(apres * 100).toFixed(0)} %`);
}
}
main();
