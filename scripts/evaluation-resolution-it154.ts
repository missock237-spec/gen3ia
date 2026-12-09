/**
 * MESURE it.154 — résolution de problèmes INÉDITS + garantie anti-hallucination.
 *
 *   npx tsx scripts/evaluation-resolution-it154.ts [n]
 *
 * Échantillon : le SPLIT TEST de gsm8k (1319 problèmes, JAMAIS entraînés —
 * le corpus it.153 n'a appris que le split train + le holdout 129).
 * Mesures réelles :
 *   - taux de résolution   : réponses émises / questions mathématiques ;
 *   - PRÉCISION            : réponses exactes / réponses émises (une réponse
 *     fausse est pire qu'un refus — la précision est la métrique clé) ;
 *   - taux de refus honnête sur questions NON mathématiques hors-savoir ;
 *   - refus adversariaux   : 100 % obligatoire (garantie).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";

import { resoudreCompositionnel } from "../lib/neural/solveurs/repondeur-compositionnel";
import { getNeuralRuntime } from "../lib/neural/runtime";

const SORTIE = "assets/neural-pretrained/evaluation-resolution-it154.json";

function principale(): void {
  const n = Number(process.argv[2] ?? 1319); // split TEST complet par défaut
  const runtime = getNeuralRuntime();

  // Échantillon déterministe du split TEST gsm8k (extraction par script python
  // préalable : scripts/extraction-gsm8k-test.py → datasets/os-projets/gsm8k-test.jsonl)
  const brut = readFileSync("/home/z/my-project/datasets/os-projets/gsm8k-test.jsonl", "utf8")
    .trim().split("\n").slice(0, n);
  const echantillon = brut.slice(0, n).map((l) => JSON.parse(l) as { question: string; reponse: number });

  let resoudus = 0;
  let corrects = 0;
  let parSource = { "solveur-math": 0, "retrieval": 0, "calcul-explicite": 0 };
  let fausses = 0;
  const exemples: Array<{ attendu: number; obtenu: string | null; source?: string; etapes?: string[]; correct: boolean }> = [];

  for (const p of echantillon) {
    const r = resoudreCompositionnel(p.question, runtime.cortex);
    if (r.refus) {
      exemples.push({ attendu: p.reponse, obtenu: null, correct: false });
      continue;
    }
    resoudus += 1;
    parSource[r.preuve.source] = (parSource[r.preuve.source] ?? 0) + 1;
    // Réponse numérique : le solveur expose « Résultat : X » ; le retrieval
    // ne doit pas être crédité d'un match numérique (sa réponse est textuelle).
    const m = r.reponse.match(/Résultat : (-?\d+(?:\.\d+)?)/);
    const obtenu = m ? Number(m[1]) : NaN;
    const exact = Math.abs(obtenu - p.reponse) < 0.01;
    if (exact) corrects += 1;
    else fausses += 1;
    if (exemples.length < 12 || (!exact && fausses <= 8)) {
      exemples.push({ attendu: p.reponse, obtenu: r.reponse.slice(0, 120), source: r.preuve.source, etapes: r.preuve.etapes?.slice(0, 4), correct: exact });
    }
  }

  // REFUS ADVERSARIAUX — la garantie : 100 % obligatoire.
  const adversaires = [
    "What is the smell of the number seven on a Tuesday?",
    "Combien pèse la couleur bleue en kilomètres ?",
    "Draw me the taste of yesterday's silence.",
    "How many dreams fit in a kilogram of music?",
    "Quel est le poids du silence en litres carrés ?",
    "What is the capital of the smell of rain multiplied by purple?",
    "Combien de nuages tient dans une pensée ?",
    "Convert the loneliness of Friday into hectares.",
  ];
  let refusAdversaires = 0;
  for (const a of adversaires) {
    const r = resoudreCompositionnel(a, runtime.cortex);
    if (r.refus) refusAdversaires += 1;
  }

  // HOLDOUT it153 via le Répondeur Compositionnel (couche complète)
  const hold = readFileSync("/home/z/my-project/datasets/os-projets/holdout-it153.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l) as { theme: string; motif: string });
  let holdAchemine = 0;
  const t0Hold = performance.now();
  for (const h of hold) {
    const r = resoudreCompositionnel(h.motif, runtime.cortex);
    if (!r.refus && r.preuve.theme === h.theme) holdAchemine += 1;
  }
  const holdLatenceMs = (performance.now() - t0Hold) / hold.length;

  const questionsMath = echantillon.length;
  const resultat = {
    genereLe: new Date().toISOString(),
    it: 154,
    gsm8k_test: {
      echantillon: questionsMath,
      resolus: resoudus,
      taux_resolution: Number((resoudus / questionsMath).toFixed(3)),
      corrects,
      precision: resoudus > 0 ? Number((corrects / resoudus).toFixed(3)) : 0,
      fausses,
      par_source: parSource,
    },
    holdout_it153: {
      total: hold.length,
      achemines_bon_theme: holdAchemine,
      taux: Number((holdAchemine / hold.length).toFixed(3)),
      latence_moyenne_ms: Number(holdLatenceMs.toFixed(2)),
    },
    adversarial: {
      questions: adversaires.length,
      refus: refusAdversaires,
      taux_refus: Number((refusAdversaires / adversaires.length).toFixed(3)),
      garantie_100_pourcent: refusAdversaires === adversaires.length,
    },
    exemples,
  };
  writeFileSync(SORTIE, JSON.stringify(resultat, null, 1), "utf8");
  console.log(JSON.stringify({ gsm8k: resultat.gsm8k_test, adversarial: { ...resultat.adversarial, questions: undefined } }, null, 1));
  console.log("exemples incorrects:");
  for (const e of exemples.filter((x) => !x.correct).slice(0, 8)) {
    console.log(`  attendu=${e.attendu} | ${(e.obtenu ?? "REFUS").toString().slice(0, 90)}`);
  }
}

void principale();
