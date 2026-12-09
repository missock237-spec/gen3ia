/**
 * ENTRAÎNEMENT GEN3 MULTI-DOMAINE GRANDE ÉCHELLE (it.153) + MESURES.
 *
 *   npx tsx scripts/entrainement-multidomaine-it153.ts
 *
 * Montée en échelle réelle :
 *   - corpus-multidomaine-it153.ts : 1166 paires distillées de sources
 *     locales réelles (6 dépôts OS, gsm8k, sciq, ARC, code-web) ;
 *   - holdout stratifié : 129 paires JAMAIS apprises (généralisation) ;
 *   - réseau v4 : 280 neurones (migration automatique depuis 140) ;
 *   - couche de connaissances connaissances-multidomaine-v2.json ;
 *   - mesures avant/après : connaissances, généralisation, couverture
 *     thématique, vocabulaire, latence, snapshot SNN ;
 *   - cerveau persisté à la fin.
 */
import { readFileSync, writeFileSync } from "node:fs";

import { CORPUS_MULTIDOMAINE_IT153 } from "../lib/neural/generation/corpus-multidomaine-it153";
import { mesurerScoresParTheme } from "../lib/neural/training/job";
import { getNeuralRuntime, sauvegarderCerveauRuntime } from "../lib/neural/runtime";
import { capturerSnapshot } from "../lib/neural/generation/snapshot";

const HOLDOUT = "/home/z/my-project/datasets/os-projets/holdout-it153.jsonl";
const SORTIE = "assets/neural-pretrained/entrainement-multidomaine-it153.json";

interface PaireHoldout { theme: string; motif: string; reponse: string; source: string }

function echantillon(n: number): Array<{ motif: string; reponse: string; theme: string }> {
  const pas = Math.max(1, Math.floor(CORPUS_MULTIDOMAINE_IT153.length / n));
  const out: Array<{ motif: string; reponse: string; theme: string }> = [];
  for (let i = 0; i < CORPUS_MULTIDOMAINE_IT153.length && out.length < n; i += pas) {
    out.push(CORPUS_MULTIDOMAINE_IT153[i]!);
  }
  return out;
}

interface Mesure {
  moyenne: number;
  reussites: number;
  total: number;
  latence_moyenne_ms: number;
}

function mesurer(runtime: ReturnType<typeof getNeuralRuntime>, paires: Array<{ motif: string }>): Mesure {
  const scores: number[] = [];
  const latences: number[] = [];
  for (const p of paires) {
    const t0 = performance.now();
    const r = runtime.cortex.repondre(p.motif);
    const t1 = performance.now();
    latences.push(t1 - t0);
    scores.push(r?.score ?? 0);
  }
  return {
    moyenne: Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(3)),
    reussites: scores.filter((s) => s > 5).length,
    total: scores.length,
    latence_moyenne_ms: Number((latences.reduce((a, b) => a + b, 0) / latences.length).toFixed(3)),
  };
}

function couvertureParTheme(runtime: ReturnType<typeof getNeuralRuntime>, paires: Array<{ motif: string; theme: string }>) {
  const parTheme = new Map<string, { somme: number; n: number }>();
  for (const p of paires) {
    const r = runtime.cortex.repondre(p.motif);
    const acc = parTheme.get(p.theme) ?? { somme: 0, n: 0 };
    acc.somme += r?.score ?? 0;
    acc.n += 1;
    parTheme.set(p.theme, acc);
  }
  return Object.fromEntries([...parTheme.entries()].map(([t, v]) => [t, Number((v.somme / v.n).toFixed(2))]));
}

async function principal(): Promise<void> {
  const runtime = getNeuralRuntime();
  const ech = echantillon(120);
  const hold = (JSON.parse("[]") as PaireHoldout[]).length >= 0
    ? readFileSync(HOLDOUT, "utf8").trim().split("\n").map((l) => JSON.parse(l) as PaireHoldout)
    : [];

  // État du réseau v4 (migration automatique depuis la persistance 140)
  const statsReseau = runtime.reseau.getStats() as { nbNeurones: number };
  console.log(`RÉSEAU v4 — ${JSON.stringify({ nbNeurones: statsReseau.nbNeurones })}`);

  // ── AVANT ────────────────────────────────────────────────────────────────
  const themesAvant = mesurerScoresParTheme(runtime.cortex);
  const avantTrain = mesurer(runtime, ech);
  const avantHold = mesurer(runtime, hold);
  const avantCouverture = couvertureParTheme(runtime, ech);
  console.log(`AVANT — train: ${JSON.stringify(avantTrain)} | holdout: ${JSON.stringify(avantHold)}`);

  // ── APPRENTISSAGE GRANDE ÉCHELLE ─────────────────────────────────────────
  const t0 = performance.now();
  const stats = runtime.cortex.apprendre(CORPUS_MULTIDOMAINE_IT153);
  const dureeApprentissageMs = Number((performance.now() - t0).toFixed(1));
  console.log(`APPRENDRE it.153: ${JSON.stringify(stats)} en ${dureeApprentissageMs} ms`);

  // ── APRÈS ────────────────────────────────────────────────────────────────
  const themesApres = mesurerScoresParTheme(runtime.cortex);
  const apresTrain = mesurer(runtime, ech);
  const apresHold = mesurer(runtime, hold);
  const apresCouverture = couvertureParTheme(runtime, ech);
  console.log(`APRÈS — train: ${JSON.stringify(apresTrain)} | holdout: ${JSON.stringify(apresHold)}`);
  console.log(`COUVERTURE — avant: ${JSON.stringify(avantCouverture)} | après: ${JSON.stringify(apresCouverture)}`);

  // Snapshot SNN réel (état synaptique post-entraînement)
  const snapshot = capturerSnapshot(runtime.reseau, "état du cerveau gen3 après it153");
  const tailleSnapshot = JSON.stringify(snapshot).length;

  const themesHausse = themesApres.filter((t, i) => t.score > (themesAvant[i]?.score ?? 0)).length;
  const artefact = {
    genereLe: new Date().toISOString(),
    it: 153,
    theme: "multi-domaine:grande-echelle",
    corpus: {
      fichier: "lib/neural/generation/corpus-multidomaine-it153.ts",
      paires: CORPUS_MULTIDOMAINE_IT153.length,
      holdout_paires: hold.length,
      sources: ["6 dépôts open source (docs complètes)", "gsm8k (math)", "sciq (sciences)",
                "ARC (raisonnement)", "code-web (code multilingue)"],
    },
    reseau: { version: "v4", neurones: statsReseau.nbNeurones, snapshot_octets: tailleSnapshot },
    apprentissage: { ...stats, duree_ms: dureeApprentissageMs },
    performance: {
      avant: { paires_train: avantTrain, paires_holdout: avantHold, couverture_par_theme: avantCouverture },
      apres: { paires_train: apresTrain, paires_holdout: apresHold, couverture_par_theme: apresCouverture, themes_en_hausse: themesHausse },
    },
    themes_canoniques: { avant: themesAvant, apres: themesApres },
  };
  writeFileSync(SORTIE, JSON.stringify(artefact, null, 1), "utf8");
  console.log("Artefact écrit:", SORTIE);

  const sauvegarde = await sauvegarderCerveauRuntime();
  console.log("Cerveau sauvegardé:", sauvegarde);
}

void principal();
