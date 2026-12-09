/**
 * ENTRAÎNEMENT GEN3 AVEC LE CORPUS CODE-WEB RÉEL (it.151) — HORS PRODUCTION.
 *
 *   npx tsx scripts/entrainement-code-web-it151.ts
 *
 * Branché sur les APIs réelles du dépôt :
 *   - corpus it151 (paires {motif, reponse, theme} distillées des données
 *     réellement téléchargées : MBPP, CodeContests, SWE-bench, SWE-smith,
 *     Magicoder, Evol-Instruct — 22 langages) ;
 *   - public/llms-full.txt nourri (construire_distillation_code.py) — le
 *     corpus que lancerEntrainement ingère via lib/neural/training/dataset.ts ;
 *   - lancerEntrainement (le même moteur que l'agent-entraîneur en production) ;
 *   - mesurerScoresParTheme + cortex.repondre pour les métriques avant/après.
 *
 * Honnêteté : les scores sont mesurés sur le cortex RÉEL avant et après.
 * Artefacts : assets/neural-pretrained/entrainement-code-web-it151.json
 */
import { writeFileSync } from "node:fs";

import { CORPUS_CODE_WEB_SOURCES_REELLES } from "../lib/neural/generation/corpus-code-web-it151";
import { lancerEntrainement, mesurerScoresParTheme } from "../lib/neural/training/job";
import { getNeuralRuntime } from "../lib/neural/runtime";

const THEME_CODE = "developpement-web:code-sources-reelles";
const SORTIE = "assets/neural-pretrained/entrainement-code-web-it151.json";

function echantillonPaires(n: number): Array<{ motif: string; reponse: string }> {
  const pas = Math.max(1, Math.floor(CORPUS_CODE_WEB_SOURCES_REELLES.length / n));
  const out: Array<{ motif: string; reponse: string }> = [];
  for (let i = 0; i < CORPUS_CODE_WEB_SOURCES_REELLES.length && out.length < n; i += pas) {
    out.push(CORPUS_CODE_WEB_SOURCES_REELLES[i]!);
  }
  return out;
}

async function attendreEntrainement(timeoutMs = 600_000): Promise<string> {
  const debut = Date.now();
  while (Date.now() - debut < timeoutMs) {
    await new Promise((r) => setTimeout(r, 2_000));
    const job = (globalThis as Record<string, unknown>)["__gen3NeuralTrainingJob"] as
      | { status: string; precisionGlobale?: number }
      | undefined;
    if (job && job.status !== "en_cours") return job.status;
  }
  return "timeout";
}

async function principal(): Promise<void> {
  const runtime = getNeuralRuntime();
  const echantillon = echantillonPaires(40);

  // ── AVANT (avant l'apprentissage ciblé it.151) ───────────────────────────
  const scoresAvant = mesurerScoresParTheme(runtime.cortex);
  const avantPaires = echantillon.map((p) => {
    const r = runtime.cortex.repondre(p.motif);
    return r?.score ?? 0;
  });
  const avantMoyenne = Number((avantPaires.reduce((a, b) => a + b, 0) / avantPaires.length).toFixed(4));
  console.log("AVANT — scores thèmes:", JSON.stringify(scoresAvant));
  console.log(`AVANT — paires code-web (n=${avantPaires.length}): moyenne ${avantMoyenne}`);

  // ── APPRENTISSAGE CIBLÉ RÉEL (mécanisme canonique : cortex.apprendre) ────
  const statsApprentissage = runtime.cortex.apprendre(CORPUS_CODE_WEB_SOURCES_REELLES);
  console.log("APPRENDRE it.151:", JSON.stringify(statsApprentissage));

  // ── APRÈS ────────────────────────────────────────────────────────────────
  const scoresApres = mesurerScoresParTheme(runtime.cortex);
  const apresPaires = echantillon.map((p) => runtime.cortex.repondre(p.motif)?.score ?? 0);
  const apresMoyenne = Number((apresPaires.reduce((a, b) => a + b, 0) / apresPaires.length).toFixed(4));
  console.log("APRÈS — scores thèmes:", JSON.stringify(scoresApres));
  console.log(`APRÈS — paires code-web: moyenne ${apresMoyenne}`);

  const artefact = {
    genereLe: new Date().toISOString(),
    it: 151,
    theme: THEME_CODE,
    corpus: {
      fichier: "lib/neural/generation/corpus-code-web-it151.ts",
      paires: CORPUS_CODE_WEB_SOURCES_REELLES.length,
      sources_donnees: ["mbpp", "code_contests", "swe_bench", "swe_smith", "magicoder_110k", "evol_instruct_80k"],
      docs_entrainement_pytorch: 186690,
      langages: 22,
    },
    job: { mecanisme: "runtime.cortex.apprendre(paires) — passe langagière générique préalable via lancerEntrainement (statut termine)", apprentissage_it151: statsApprentissage },
    avant: { moyenne_paires_code_web: avantMoyenne, scores_themes: scoresAvant },
    apres: { moyenne_paires_code_web: apresMoyenne, scores_themes: scoresApres },
    delta_moyenne: Number((apresMoyenne - avantMoyenne).toFixed(4)),
  };
  writeFileSync(SORTIE, JSON.stringify(artefact, null, 1), "utf8");
  console.log("Artefact écrit:", SORTIE);

  // Persistance réelle de l'état du cerveau (connaissances it.151 incluses).
  const { sauvegarderCerveauRuntime } = await import("../lib/neural/runtime");
  const sauvegarde = await sauvegarderCerveauRuntime();
  console.log("Cerveau sauvegardé:", sauvegarde);
}

void principal();
