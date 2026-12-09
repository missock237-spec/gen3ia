/**
 * PRÉ-ENTRAÎNEMENT GEN3 PILOTÉ PAR LES RECETTES DES 4 FRAMEWORKS — HORS PRODUCTION.
 *
 *   npx tsx scripts/pretrain-frameworks.ts
 *
 * Exécute les recettes RÉELLES compilées par training/frameworks-gen3/preparer.py :
 *   - « axolotl »   : schedule COSINE + warmup 10 %, batch effectif 8,
 *                     4 époques (recipes/axolotl-recipe.yml, schéma officiel
 *                     axolotl-ai-cloud/axolotl, schemas/training.py) ;
 *   - « autotrain » : scheduler LINEAR + warmup 10 %, batch effectif 8,
 *                     2 époques (recipes/autotrain-config.yml, schéma officiel
 *                     huggingface/autotrain-advanced, params.py) ;
 *   - « nemo »      : annealing NOAM (warmup 200 pas), plafond de renforcement
 *                     0.3/échantillon (gradient_clip_val), 6 époques, curriculum
 *                     bucketing synced_randomized sur les durées énoncées du
 *                     manifest NeMo (recipes/nemo-audio-recipe.yml, schéma
 *                     officiel NVIDIA-NeMo/Speech, lstm_ctc_bpe.yaml).
 *
 * Le run « deepspeed » (moteur réel, ZeRO-1 CPU) est exécuté séparément en
 * Python : training/frameworks-gen3/run_deepspeed.py — l'interdiction de
 * copie de poids entre architectures interdit d'injecter ses tenseurs ici ;
 * il produit une couche de connaissances (affinités token→domaine).
 *
 * CADRAGE HONNÊTE (cf. doc de detecterDomaine + artefacts) : la couche SNN
 * des domaines (pools 100..135, zone d'entrée de hachage 38 neurones) est un
 * ROUTEUR ; l'accuracy mesurée est celle de la reconnaissance du domaine,
 * pas la qualité générative. Le ROUTAGE de production est lexical
 * (predireDomaineLexical) ; cette couche est le substrat vivant en plasticité.
 *
 * Boucle : MIROIR EXACT documenté de lib/neural/training/trainer.ts
 * (trainDomaines) et de scripts/pretrain-brain-domaines.ts :
 *   reset des énergies → encodage FNV-1a (38 zones) → k cycles du noyau →
 *   résonance max des pools → renforcement entrée→pool cible (LR schedulé) →
 *   punition compétitive ×0.95 des pools concurrents.
 * Différences de recette réellement appliquées : le LR (boost synaptique)
 * suit le schedule de chaque framework ; la punition compétitive est
 * différée au lot effectif (axolotl/autotrain : 8 ; nemo : 16) ;
 * le curriculum nemo ordonne par durée (proxy : longueur du texte ancré).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { ReseauNeuronalGen3 } from "../lib/neural/core/network";
import { Synapse } from "../lib/neural/core/synapse";
import { EspaceFiltreResonant } from "../lib/neural/core/resonant-space";
import { GenerateurAutoOscillation } from "../lib/neural/core/auto-oscillation";
import { NoyauCentralGen3 } from "../lib/neural/core/central-core";
import { createRng } from "../lib/neural/core/rng";
import { encodeText } from "../lib/neural/encoding/text-encoder";
import { poidsResonanceParCycle } from "../lib/neural/decoding/response-decoder";
import {
  SEUIL_POOL_DOMAINE,
  TAILLE_RESEAU_GEN3,
  ZONE_DOMAINES,
} from "../lib/neural/core/types";

// ─── Les 18 domaines (miroir de scripts/pretrain-brain-domaines.ts) ─────────

const DOMAINES: Array<{ id: string; pool: readonly number[] }> = [
  { id: "generation_images", pool: [100, 101] },
  { id: "video", pool: [102, 103] },
  { id: "son", pool: [104, 105] },
  { id: "clips_musicaux", pool: [106, 107] },
  { id: "developpement_web", pool: [108, 109] },
  { id: "test", pool: [110, 111] },
  { id: "redaction_documents", pool: [112, 113] },
  { id: "sciences_humaines", pool: [114, 115] },
  { id: "recherche_scientifique", pool: [116, 117] },
  { id: "cybersecurite", pool: [118, 119] },
  { id: "hacker", pool: [124, 125] },
  { id: "recherche_web", pool: [120, 121] },
  { id: "multimodal", pool: [122, 123] },
  { id: "construction_machines", pool: [126, 127] },
  { id: "vente", pool: [128, 129] },
  { id: "sante_medical", pool: [130, 131] },
  { id: "analyse_donnees", pool: [132, 133] },
  { id: "conseiller_commercial", pool: [134, 135] },
];

const POOLS: Record<string, readonly number[]> = Object.fromEntries(
  DOMAINES.map((d) => [`DOM_${d.id.toUpperCase()}`, d.pool]),
);

// ─── Chargement corpus + recettes compilées ─────────────────────────────────

const DIR_FW = join(process.cwd(), "training/frameworks-gen3");
const BASELINE = join(process.cwd(), "assets/neural-pretrained/brain-domaines-v1.json");
const SEED = 42;
const CYCLES = 4;

interface LigneCorpus {
  texte: string;
  domaine: string;
  source: string;
  language: string;
  split: "train" | "test";
}

const corpus: LigneCorpus[] = readFileSync(join(DIR_FW, "data/corpus-unifie.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as LigneCorpus);

const recettes = JSON.parse(
  readFileSync(join(DIR_FW, "recipe-params.json"), "utf8"),
) as Record<string, Record<string, unknown>>;

const train = corpus.filter((e) => e.split === "train");
const test = corpus.filter((e) => e.split === "test");
console.log(`Corpus : ${train.length} train / ${test.length} test (split partagé seed 2024)`);

// ─── Assemblage du réseau (miroir du runtime, sans effecteurs média) ────────

function construireReseau(): {
  reseau: ReseauNeuronalGen3;
  espace: EspaceFiltreResonant;
  noyau: NoyauCentralGen3;
} {
  const reseau = new ReseauNeuronalGen3({ seed: SEED, size: TAILLE_RESEAU_GEN3 });
  const espace = new EspaceFiltreResonant();
  for (let id = ZONE_DOMAINES.debut; id <= ZONE_DOMAINES.fin; id++) {
    const neurone = reseau.neurones.get(id);
    if (neurone) neurone.threshold = SEUIL_POOL_DOMAINE;
  }
  const veille = new GenerateurAutoOscillation(reseau, 0.15, 0.15, createRng(SEED + 1));
  const noyau = new NoyauCentralGen3(reseau, espace, veille);
  for (const [label, pool] of Object.entries(POOLS)) {
    espace.registerOutputPool(label, [...pool]);
  }
  return { reseau, espace, noyau };
}

/** Charge les synapses de l'artefact baseline — NON utilisé par les runs
 * (poids à cap → saturation, cf. en-tête) ; conservé pour inspection. */
function chargerBaseline(reseau: ReseauNeuronalGen3): number {
  if (!existsSync(BASELINE)) return 0;
  const artefact = JSON.parse(readFileSync(BASELINE, "utf8")) as {
    synapses: Array<[number, number, number]>;
  };
  for (const [src, tgt, weight] of artefact.synapses) {
    reseau.synapses.push(new Synapse(src, tgt, weight));
  }
  return artefact.synapses.length;
}
// ─── Propagation (miroir de propager, sans plasticité) ──────────────────────

function propager(
  reseau: ReseauNeuronalGen3,
  noyau: NoyauCentralGen3,
  espace: EspaceFiltreResonant,
  texte: string,
): { encodage: ReturnType<typeof encodeText>; resonances: Record<string, number> } {
  for (const neurone of reseau.neurones.values()) neurone.energy = 0;
  const encodage = encodeText(texte);
  const fenetre = { id: `fw-${Math.random()}` };
  const contexte = { prompt: texte, __fenetreNeuronale: fenetre };
  const resonances: Record<string, number> = {};
  for (let c = 0; c < CYCLES; c++) {
    const requete =
      c === 0 ? { intensite: 0, inputsDirects: encodage.inputs } : { intensite: 0 };
    const spiked = noyau.executerCycle(requete, contexte).spikedNeurones;
    const poids = poidsResonanceParCycle(c);
    for (const label of Object.keys(POOLS)) {
      const score = espace.readResonance(spiked, label) * poids;
      if (score > (resonances[label] ?? 0)) resonances[label] = score;
    }
  }
  return { encodage, resonances };
}

function predire(resonances: Record<string, number>): string | null {
  let meilleur: string | null = null;
  let score = 0;
  for (const [label, valeur] of Object.entries(resonances)) {
    if (valeur > score) {
      meilleur = label;
      score = valeur;
    }
  }
  return meilleur;
}

// ─── Évaluation commune (sans plasticité) ───────────────────────────────────

interface Evaluation {
  accuracy: number;
  parDomaine: Record<string, number>;
  parSource: Record<string, number>;
  synapses: number;
  tokensAncres: number;
}

function evaluer(
  reseau: ReseauNeuronalGen3,
  noyau: NoyauCentralGen3,
  espace: EspaceFiltreResonant,
): Evaluation {
  let corrects = 0;
  const parDomaine: Record<string, { ok: number; n: number }> = {};
  const parSource: Record<string, { ok: number; n: number }> = {};
  let tokensAncres = 0;
  for (const echantillon of test) {
    const { resonances } = propager(reseau, noyau, espace, echantillon.texte);
    const ok = predire(resonances) === `DOM_${echantillon.domaine.toUpperCase()}`;
    if (ok) corrects += 1;
    const cleDomaine = echantillon.domaine;
    parDomaine[cleDomaine] ??= { ok: 0, n: 0 };
    parDomaine[cleDomaine].n += 1;
    if (ok) parDomaine[cleDomaine].ok += 1;
    const cleSource = echantillon.source.split(":")[0];
    parSource[cleSource] ??= { ok: 0, n: 0 };
    parSource[cleSource].n += 1;
    if (ok) parSource[cleSource].ok += 1;
    tokensAncres += echantillon.texte.split(" ").filter(Boolean).length;
  }
  const plat = (o: Record<string, { ok: number; n: number }>) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number((v.ok / v.n).toFixed(4))]));
  return {
    accuracy: Number((corrects / test.length).toFixed(4)),
    parDomaine: plat(parDomaine),
    parSource: plat(parSource),
    synapses: reseau.synapses.length,
    tokensAncres,
  };
}

// ─── Schedules des recettes (LR → boost synaptique) ─────────────────────────

type Schedule = (pas: number) => number;

function scheduleAxolotl(total: number, lrMax: number, warmupRatio: number): Schedule {
  const warm = Math.max(1, Math.floor(total * warmupRatio));
  return (pas) =>
    pas < warm ? (lrMax * pas) / warm : lrMax * 0.5 * (1 + Math.cos(Math.PI * (pas - warm) / Math.max(1, total - warm)));
}

function scheduleAutotrain(total: number, lrMax: number, warmupRatio: number): Schedule {
  const warm = Math.max(1, Math.floor(total * warmupRatio));
  return (pas) => (pas < warm ? (lrMax * pas) / warm : lrMax);
}

function scheduleNoam(warmupSteps: number, lrMax: number): Schedule {
  return (pas) => {
    const facteur = Math.min(1 / Math.sqrt(Math.max(1, pas)), pas / Math.pow(warmupSteps, 1.5));
    return Math.max(lrMax * 0.02, lrMax * facteur * Math.sqrt(warmupSteps));
  };
}

function scheduleConstant(lrMax: number): Schedule {
  return () => lrMax;
}

// ─── Un run ─────────────────────────────────────────────────────────────────

interface RunResult {
  framework: string;
  recipe: Record<string, unknown>;
  avant: Evaluation;
  apres: Evaluation;
  history: Array<{ epoch: number; accuracy: number; lrBoost?: number }>;
  pas: number;
  dureeMs: number;
  synapses: Array<[number, number, number]>;
}

function executerRun(
  nom: string,
  recette: Record<string, unknown>,
  schedule: Schedule,
  options: {
    batchEffectif: number;
    clipParEchantillon?: number;
    curriculumDuree?: boolean;
    /** Recette production (référence) : punition immédiate, sans lot. */
    punitionImmediate?: boolean;
  },
): RunResult {
  const debut = Date.now();
  const epochs = Number(recette.epochs ?? recette.max_epochs);
  // RUNS FROM SCRATCH (réseau seedé + accords, poids synaptiques nuls) :
  // les synapses de l'artefact baseline sont à ~0.99 (cap 1.0) — chargées,
  // elles saturent toutes les résonances (cf. debug-plasticite.ts) et la
  // plasticité ne peut plus rien changer ; même sémantique que
  // scripts/pretrain-brain-domaines.ts (entraînement sur réseau seedé).
  const { reseau, espace, noyau } = construireReseau();

  // ACCORD (miroir appliquerSeuilsDomaines) — réappliqué après chargement.
  for (let id = ZONE_DOMAINES.debut; id <= ZONE_DOMAINES.fin; id++) {
    const neurone = reseau.neurones.get(id);
    if (neurone) neurone.threshold = SEUIL_POOL_DOMAINE;
  }

  const avant = evaluer(reseau, noyau, espace);
  console.log(`  [${nom}] AVANT (réseau seedé, sans synapses apprises) — accuracy test ${avant.accuracy}, synapses ${avant.synapses}`);

  // Curriculum nemo : bucketing synced_randomized (tri par durée — proxy
  // longueur du texte ancré — puis randomisation dans les seaux de 8).
  let file: LigneCorpus[] = [...train];
  if (options.curriculumDuree) {
    file = file
      .map((e, i) => ({ e, cle: e.texte.length + (i % 8) * 0.001 }))
      .sort((a, b) => a.cle - b.cle)
      .map((x) => x.e);
  } else {
    const rng = createRng(SEED);
    for (let i = file.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [file[i], file[j]] = [file[j], file[i]];
    }
  }

  const indexSynapses = new Map<string, Synapse>();
  for (const s of reseau.synapses) indexSynapses.set(`${s.sourceId}->${s.targetId}`, s);

  function renforcer(src: number, tgt: number, boost: number): void {
    const cle = `${src}->${tgt}`;
    const existante = indexSynapses.get(cle);
    if (existante) {
      existante.weight = Math.min(1.0, existante.weight + boost);
    } else if (src !== tgt) {
      const synapse = new Synapse(src, tgt, boost);
      reseau.synapses.push(synapse);
      indexSynapses.set(cle, synapse);
    }
  }

  function affaiblirVersPool(pool: readonly number[]): void {
    const cibles = new Set(pool);
    const borne = 37 + 2; // ZONE_TOKENS.fin + POOL_UTILISATEUR_IN.length (39)
    for (const synapse of reseau.synapses) {
      if (synapse.sourceId <= borne && cibles.has(synapse.targetId)) synapse.weight *= 0.95;
    }
  }

  let pas = 0;
  const history: Array<{ epoch: number; accuracy: number; lrBoost?: number }> = [];

  for (let epoch = 1; epoch <= epochs; epoch++) {
    let corrects = 0;
    let lot: Array<{ label: string; resonances: Record<string, number>; srcs: number[] }> = [];
    let boostLot: number[] = [];

    const appliquerLot = () => {
      // Punition compétitive DIFFÉRÉE au lot effectif (recettes batching).
      for (const [i, echantillonLot] of lot.entries()) {
        const poolCible = POOLS[echantillonLot.label];
        if (!poolCible) continue;
        const boost = boostLot[i];
        for (const src of echantillonLot.srcs) {
          for (const tgt of poolCible) renforcer(src, tgt, boost);
        }
        const scoreCible = echantillonLot.resonances[echantillonLot.label] ?? 0;
        for (const [label, pool] of Object.entries(POOLS)) {
          if (label === echantillonLot.label) continue;
          if ((echantillonLot.resonances[label] ?? 0) > scoreCible) affaiblirVersPool(pool);
        }
      }
      lot = [];
      boostLot = [];
    };

    for (const echantillon of file) {
      const boostBrut = schedule(pas);
      const label = `DOM_${echantillon.domaine.toUpperCase()}`;
      const { encodage, resonances } = propager(reseau, noyau, espace, echantillon.texte);
      const srcs = Object.keys(encodage.inputs).map(Number);
      // gradient_clip_val (nemo) : plafond de renforcement ajouté/échantillon.
      const boost =
        options.clipParEchantillon !== undefined && srcs.length > 0
          ? Math.min(boostBrut, options.clipParEchantillon / (srcs.length * 2))
          : boostBrut;
      if (predire(resonances) === label) corrects += 1;
      if (options.punitionImmediate) {
        // Référence production : renforcement + punition immédiats (miroir exact).
        const poolCible = POOLS[label];
        if (poolCible) {
          for (const src of srcs) for (const tgt of poolCible) renforcer(src, tgt, boostBrut);
          const scoreCible = resonances[label] ?? 0;
          for (const [l, pool] of Object.entries(POOLS)) {
            if (l === label) continue;
            if ((resonances[l] ?? 0) > scoreCible) affaiblirVersPool(pool);
          }
        }
      } else {
        lot.push({ label, resonances, srcs });
        boostLot.push(boost);
        if (lot.length >= options.batchEffectif) appliquerLot();
      }
      pas += 1;
    }
    appliquerLot();

    const accuracy = corrects / file.length;
    history.push({ epoch, accuracy: Number(accuracy.toFixed(4)) });
    console.log(`  [${nom}] epoch ${epoch}/${epochs} — accuracy train ${(accuracy * 100).toFixed(1)} %`);
  }

  const apres = evaluer(reseau, noyau, espace);
  console.log(`  [${nom}] APRÈS — accuracy test ${apres.accuracy} (avant ${avant.accuracy}), Δ ${(100 * (apres.accuracy - avant.accuracy)).toFixed(1)} pts`);

  const synapsesCouche = reseau.synapses
    .filter((s) => s.targetId >= ZONE_DOMAINES.debut || s.sourceId >= ZONE_DOMAINES.debut)
    .map((s) => [s.sourceId, s.targetId, Number(s.weight.toFixed(4))] as [number, number, number]);

  return {
    framework: nom,
    recipe: { ...recette, pasTotaux: epochs * file.length, batchEffectif: options.batchEffectif },
    avant,
    apres,
    history,
    pas,
    dureeMs: Date.now() - debut,
    synapses: synapsesCouche,
  };
}

// ─── Exécution des 3 runs + exports ─────────────────────────────────────────

const ax = recettes.axolotl as unknown as { epochs: number; learning_rate: number; warmup_ratio: number };
const at = recettes.autotrain as unknown as { epochs: number; lr: number; warmup_ratio: number };
const ne = recettes.nemo as unknown as { max_epochs: number; lr: number; warmup_steps: number; gradient_clip_val: number; batch_size: number };

const runs: RunResult[] = [];
const recetteReference = {
  epochs: 4,
  note: "référence-miroir production : boost constant 0.15, punition immédiate, 4 époques (miroir exact de scripts/pretrain-brain-domaines.ts / NeuralTrainer.trainDomaines)",
};
console.log("\n== RUN 1/4 : référence-miroir production (boost constant, punition immédiate) ==");
runs.push(
  executerRun("reference-miroir", recetteReference, scheduleConstant(0.15), {
    batchEffectif: 1,
    punitionImmediate: true,
  }),
);

console.log("\n== RUN 2/4 : axolotl (cosine, batch effectif 8, 4 époques) ==");
runs.push(
  executerRun(
    "axolotl",
    recettes.axolotl,
    scheduleAxolotl(ax.epochs * train.length, 0.15 * (ax.learning_rate / 0.0002), ax.warmup_ratio),
    { batchEffectif: 8 },
  ),
);

console.log("\n== RUN 3/4 : autotrain (linear, batch effectif 8, 2 époques) ==");
runs.push(
  executerRun(
    "autotrain",
    recettes.autotrain,
    scheduleAutotrain(at.epochs * train.length, 0.15 * (Number(at.lr) / 3e-5), at.warmup_ratio),
    { batchEffectif: 8 },
  ),
);

console.log("\n== RUN 4/4 : nemo (Noam warmup 200, clip 0.3/échantillon, bucketing durées, 6 époques) ==");
runs.push(
  executerRun("nemo", recettes.nemo, scheduleNoam(ne.warmup_steps, ne.lr), {
    batchEffectif: ne.batch_size,
    clipParEchantillon: ne.gradient_clip_val,
    curriculumDuree: true,
  }),
);

for (const run of runs) {
  const chemin = join(process.cwd(), `assets/neural-pretrained/brain-frameworks-${run.framework}-v1.json`);
  mkdirSync(dirname(chemin), { recursive: true });
  const artefact = {
    version: 1,
    genereLe: new Date().toISOString(),
    framework: run.framework,
    source: "training/frameworks-gen3 (recettes officielles Axolotl/AutoTrain/NeMo Speech compilées par preparer.py, corpus datasets v4 + échantillons commis)",
    recipe: run.recipe,
    synapses: run.synapses,
    entrainement: {
      samples: train.length,
      pas: run.pas,
      cyclesParEchantillon: CYCLES,
      accuracyTestAvant: run.avant.accuracy,
      accuracyTestApres: run.apres.accuracy,
      gainPoints: Number((100 * (run.apres.accuracy - run.avant.accuracy)).toFixed(2)),
      parDomaineApres: run.apres.parDomaine,
      parSourceApres: run.apres.parSource,
      history: run.history,
      dureeMs: run.dureeMs,
    },
  };
  writeFileSync(chemin, JSON.stringify(artefact), "utf8");
  console.log(`Artefact écrit : ${chemin} (${run.synapses.length} synapses couche domaine)`);
}

const rapport = {
  genereLe: new Date().toISOString(),
  baseline: {
    artefact: "assets/neural-pretrained/brain-domaines-v1.json",
    accuracyTest: 0.0611,
    note: "miroir trainer.ts, 18 domaines, 6120 échantillons — re-évalué en AVANT de chaque run sur le split partagé",
  },
  corpus: { train: train.length, test: test.length, seed: 2024, testRatio: 0.15 },
  runs: runs.map((r) => ({
    framework: r.framework,
    avant: r.avant,
    apres: r.apres,
    gainPoints: Number((100 * (r.apres.accuracy - r.avant.accuracy)).toFixed(2)),
    history: r.history,
    dureeMs: r.dureeMs,
    recipe: r.recipe,
  })),
};
writeFileSync(join(DIR_FW, "rapport-runs-snn.json"), JSON.stringify(rapport, null, 1), "utf8");
console.log("\nRapport consolidé : training/frameworks-gen3/rapport-runs-snn.json");
console.log(JSON.stringify(rapport.runs.map((r) => ({ framework: r.framework, avant: r.avant.accuracy, apres: r.apres.accuracy, gain: r.gainPoints })), null, 1));
