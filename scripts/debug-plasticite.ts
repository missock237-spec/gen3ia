/** DEBUG — pourquoi la plasticité ne bouge-t-elle pas les résonances ? */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ReseauNeuronalGen3 } from "../lib/neural/core/network";
import { Synapse } from "../lib/neural/core/synapse";
import { EspaceFiltreResonant } from "../lib/neural/core/resonant-space";
import { GenerateurAutoOscillation } from "../lib/neural/core/auto-oscillation";
import { NoyauCentralGen3 } from "../lib/neural/core/central-core";
import { createRng } from "../lib/neural/core/rng";
import { encodeText } from "../lib/neural/encoding/text-encoder";
import { poidsResonanceParCycle } from "../lib/neural/decoding/response-decoder";
import { SEUIL_POOL_DOMAINE, TAILLE_RESEAU_GEN3, ZONE_DOMAINES } from "../lib/neural/core/types";

const POOLS: Record<string, readonly number[]> = {
  DOM_GENERATION_IMAGES: [100, 101], DOM_VIDEO: [102, 103], DOM_SON: [104, 105],
};

const DIR_FW = join(process.cwd(), "training/frameworks-gen3");
const corpus = readFileSync(join(DIR_FW, "data/corpus-unifie.jsonl"), "utf8")
  .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const train = corpus.filter((e) => e.split === "train");

const reseau = new ReseauNeuronalGen3({ seed: 42, size: TAILLE_RESEAU_GEN3 });
const espace = new EspaceFiltreResonant();
for (let id = ZONE_DOMAINES.debut; id <= ZONE_DOMAINES.fin; id++) {
  const n = reseau.neurones.get(id);
  if (n) n.threshold = SEUIL_POOL_DOMAINE;
}
const veille = new GenerateurAutoOscillation(reseau, 0.15, 0.15, createRng(43));
const noyau = new NoyauCentralGen3(reseau, espace, veille);
for (const [label, pool] of Object.entries(POOLS)) espace.registerOutputPool(label, [...pool]);

const baseline = JSON.parse(readFileSync("assets/neural-pretrained/brain-domaines-v1.json", "utf8"));
for (const [s, t, w] of baseline.synapses) reseau.synapses.push(new Synapse(s, t, w));

const propager = (texte: string) => {
  for (const n of reseau.neurones.values()) n.energy = 0;
  const encodage = encodeText(texte);
  const ctx = { prompt: texte, __fenetreNeuronale: { id: "dbg" } };
  const resonances: Record<string, number> = {};
  for (let c = 0; c < 4; c++) {
    const requete = c === 0 ? { intensite: 0, inputsDirects: encodage.inputs } : { intensite: 0 };
    const spiked = noyau.executerCycle(requete, ctx).spikedNeurones;
    const poids = poidsResonanceParCycle(c);
    for (const [label] of Object.entries(POOLS)) {
      const score = espace.readResonance(spiked, label) * poids;
      if (score > (resonances[label] ?? 0)) resonances[label] = score;
    }
  }
  return { encodage, resonances };
};

for (const e of train.slice(0, 5)) {
  const { encodage, resonances } = propager(e.texte);
  console.log(`[${e.domaine}] texte="${e.texte}" inputs=${Object.keys(encodage.inputs).length} zones, résonances=${JSON.stringify(resonances)}`);
}

// Renforcer un sample de DOM_VIDEO et re-propager
const cible = train.find((e) => e.domaine === "video" && e.texte.split(" ").length >= 3)!;
console.log(`\nCible apprentissage : [${cible.domaine}] "${cible.texte}"`);
const avant = propager(cible.texte);
console.log("résonances AVANT renforcement:", JSON.stringify(avant.resonances));
for (const src of Object.keys(avant.encodage.inputs).map(Number))
  for (const tgt of POOLS.DOM_VIDEO) {
    const existante = reseau.synapses.find((s) => s.sourceId === src && s.targetId === tgt);
    if (existante) existante.weight = Math.min(1, existante.weight + 0.15);
    else reseau.synapses.push(new Synapse(src, tgt, 0.15));
  }
const apres = propager(cible.texte);
console.log("résonances APRÈS renforcement:", JSON.stringify(apres.resonances));
console.log(`synapses totales réseau: ${reseau.synapses.length}`);
// Poids des synapses vers DOM_VIDEO après renforcement
const versVideo = reseau.synapses.filter((s) => POOLS.DOM_VIDEO.includes(s.targetId));
console.log(`synapses → DOM_VIDEO: ${versVideo.length}, poids moyens ${versVideo.reduce((a, s) => a + s.weight, 0) / Math.max(1, versVideo.length)}`);
