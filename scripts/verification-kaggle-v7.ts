/**
 * VÉRIFICATION KAGGLE v7 (Job 478451, session 2026-12-09) — le cerveau a-t-il
 * réellement appris les 4 datasets Kaggle du 2ᵉ site fourni ? Méthodologie
 * IDENTIQUE à verification-relance-478451.ts (paires ingérées vs questions
 * JAMAIS vues, règle des 3 tokens communs), plus un TÉMOIN (cortex neuf sans
 * ingestion) pour prouver que les hits viennent de l'apprentissage réel, pas
 * du hasard ni du corpus de base.
 *
 * Usage : npx tsx scripts/verification-kaggle-v7.ts
 * Sortie : var/rapports/verification-kaggle-v7.json
 */
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { CortexLangagierGen3 } from "../lib/neural/generation/language";
import { cleMotif } from "../lib/neural/generation/language";
import { tokenize } from "../lib/neural/encoding/text-encoder";

const SOURCES_KAGGLE_V7 = [
  "kaggle_service_client",
  "kaggle_pratiques_ml",
  "kaggle_raisonnement_verbal",
  "kaggle_problem_solving",
];

interface ResultatDataset {
  dataset: string;
  pairesIngestees: number;
  questionsTenuesALecart: number;
  hits: number;
  hitsTemoin: number;
}

function pairesDepuis(lignes: string[]): Array<{ motif: string; reponse: string; theme: string }> {
  const paires: Array<{ motif: string; reponse: string; theme: string }> = [];
  const vues = new Set<string>();
  for (const ligne of lignes) {
    try {
      const o = JSON.parse(ligne) as { instruction: string; input: string; output: string };
      const motif = [o.instruction, o.input].filter(Boolean).join(" — ").trim();
      if (motif.length >= 10 && typeof o.output === "string" && o.output.length >= 10) {
        // Dédup identique à celle du cortex (cleMotif) : la mesure de
        // rétention ne sonde que les paires RÉELLEMENT stockées.
        const cle = cleMotif(motif.slice(0, 500));
        if (vues.has(cle)) continue;
        vues.add(cle);
        paires.push({ motif: motif.slice(0, 500), reponse: o.output.slice(0, 500), theme: "kaggle-v7" });
      }
    } catch { /* ligne illisible ignorée honnêtement */ }
  }
  return paires;
}

function evaluerDatasetsKaggle(): ResultatDataset[] {
  const resultats: ResultatDataset[] = [];
  const cortex = new CortexLangagierGen3();
  const temoin = new CortexLangagierGen3();
  const tests: Array<{ dataset: string; question: string; attendu: string }> = [];

  for (const dataset of SOURCES_KAGGLE_V7) {
    const chemin = join(process.cwd(), "datasets", dataset, "train.jsonl");
    if (!existsSync(chemin)) continue;
    const lignes = readFileSync(chemin, "utf8").split("\n").filter(Boolean);
    const coupe = Math.floor(lignes.length * 0.8);
    const pairesEntrainement = pairesDepuis(lignes.slice(0, coupe));
    const stats = cortex.apprendre(pairesEntrainement.map((p) => ({ ...p, theme: `kaggle-v7:${dataset}` })) as never);
    const pairesAjoutees = (stats as { pairesAjoutees: number }).pairesAjoutees;
    // tenu à l'écart : la queue (jamais ingérée dans CE cortex d'épreuve)
    const queue = lignes.slice(coupe);
    let pris = 0;
    for (const ligne of queue) {
      try {
        const o = JSON.parse(ligne) as { instruction: string; input: string; output: string };
        const motif = o.instruction.split(/[.!?]/)[0].trim();
        if (motif.length >= 12) tests.push({ dataset, question: motif, attendu: o.output });
      } catch { /* ignore */ }
      if (++pris >= 160) break;
    }
    resultats.push({
      dataset, pairesIngestees: pairesAjoutees,
      questionsTenuesALecart: 0, hits: 0, hitsTemoin: 0,
    });
  }

  for (const r of resultats) {
    for (const t of tests.filter((x) => x.dataset === r.dataset)) {
      const rep = cortex.repondre(t.question, {});
      const temoinRep = temoin.repondre(t.question, {});
      r.questionsTenuesALecart++;
      if (rep) {
        const attendus = new Set(tokenize(t.attendu).filter((x) => x.length >= 4));
        const vus = new Set(tokenize(rep.texte));
        let communs = 0;
        for (const x of attendus) if (vus.has(x)) communs++;
        if (communs >= 3) r.hits++;
      }
      if (temoinRep) {
        const attendus = new Set(tokenize(t.attendu).filter((x) => x.length >= 4));
        const vus = new Set(tokenize(temoinRep.texte));
        let communs = 0;
        for (const x of attendus) if (vus.has(x)) communs++;
        if (communs >= 3) r.hitsTemoin++;
      }
    }
  }
  return resultats;
}

/**
 * MESURE COMPLÉMENTAIRE HONNÊTE — repos EXACT des paires apprises : on
 * repose TEXTUELLEMENT une paire apprise (bonus BONUS_MOTIF_EXACT du cortex)
 * et on compare la réponse à la sortie attendue. Cela mesure la RÉTENTION du
 * stockage (pas la généralisation — cf. la règle des 3 tokens pour ça).
 */
function reposExact(): Record<string, { posees: number; exactes: number; taux: number }> {
  const cortex = new CortexLangagierGen3();
  const resultats: Record<string, { posees: number; exactes: number; taux: number }> = {};
  for (const dataset of SOURCES_KAGGLE_V7) {
    const chemin = join(process.cwd(), "datasets", dataset, "train.jsonl");
    if (!existsSync(chemin)) continue;
    const lignes = readFileSync(chemin, "utf8").split("\n").filter(Boolean);
    const coupe = Math.floor(lignes.length * 0.8);
    const paires = pairesDepuis(lignes.slice(0, coupe));
    cortex.apprendre(paires.map((p) => ({ ...p, theme: `repos:${dataset}` })) as never);
    let posees = 0;
    let exactes = 0;
    const pas = Math.max(1, Math.floor(paires.length / 120));
    for (let i = 0; i < paires.length; i += pas) {
      const p = paires[i];
      const rep = cortex.repondre(p.motif, {});
      posees++;
      if (rep && rep.texte.trim() === p.reponse.trim()) exactes++;
    }
    resultats[dataset] = { posees, exactes, taux: posees ? Number((exactes / posees).toFixed(3)) : 0 };
  }
  return resultats;
}

async function principale(): Promise<void> {
  const t0 = Date.now();
  console.log("[1/3] Q&A Kaggle v7 — appris vs tenu à l'écart + témoin...");
  const datasets = evaluerDatasetsKaggle();
  for (const r of datasets) {
    const taux = r.questionsTenuesALecart ? Number((r.hits / r.questionsTenuesALecart).toFixed(3)) : 0;
    const tauxTemoin = r.questionsTenuesALecart ? Number((r.hitsTemoin / r.questionsTenuesALecart).toFixed(3)) : 0;
    console.log(`  ${r.dataset}: ${r.hits}/${r.questionsTenuesALecart} (taux ${taux}) — témoin ${r.hitsTemoin}/${r.questionsTenuesALecart} (${tauxTemoin}) — ${r.pairesIngestees} paires apprises`);
  }
  const totalQ = datasets.reduce((a, r) => a + r.questionsTenuesALecart, 0);
  const totalH = datasets.reduce((a, r) => a + r.hits, 0);
  const totalT = datasets.reduce((a, r) => a + r.hitsTemoin, 0);

  console.log("[2/3] Repos EXACT des paires apprises (rétention du stockage)...");
  const repos = reposExact();
  for (const [ds, r] of Object.entries(repos)) {
    console.log(`  ${ds}: ${r.exactes}/${r.posees} exactes (taux ${r.taux})`);
  }

  console.log("[3/3] Rapport + projections honnêtes...");
  const dureeQaMs = Date.now() - t0;
  const debitQaParSeconde = Number((totalQ / Math.max(0.001, dureeQaMs / 1000)).toFixed(1));
  const rapport = {
    date: new Date().toISOString(),
    job: "478451-relance-kaggle-v7",
    methode: "identique à verification-relance-478451.ts : 80 % ingérées dans un cortex RÉEL, 20 % de queue tenue à l'écart, règle des 3 tokens communs, témoin = cortex neuf sans ingestion. Complément : repos EXACT des paires apprises (mesure de rétention, jamais de généralisation).",
    datasetsKaggleV7: datasets.map((r) => ({
      ...r,
      taux: r.questionsTenuesALecart ? Number((r.hits / r.questionsTenuesALecart).toFixed(3)) : 0,
      tauxTemoin: r.questionsTenuesALecart ? Number((r.hitsTemoin / r.questionsTenuesALecart).toFixed(3)) : 0,
    })),
    reposExactPairesApprises: repos,
    global: {
      questionsTenuesALecart: totalQ,
      hits: totalH,
      hitsTemoin: totalT,
      taux: Number((totalH / Math.max(1, totalQ)).toFixed(4)),
      tauxTemoin: Number((totalT / Math.max(1, totalQ)).toFixed(4)),
    },
    projections: {
      cible: "1 M de questions par domaine (demande propriétaire)",
      debitQaMesureParSeconde: debitQaParSeconde,
      minutesPour1MQaParDomaine: debitQaParSeconde > 0 ? Number((1_000_000 / debitQaParSeconde / 60).toFixed(1)) : null,
      methode: "débit mesuré réel sur la session × extrapolation linéaire — jamais un comptage inventé",
    },
  };
  mkdirSync(join(process.cwd(), "var", "rapports"), { recursive: true });
  writeFileSync(join(process.cwd(), "var", "rapports", "verification-kaggle-v7.json"), JSON.stringify(rapport, null, 1), "utf8");
  console.log("Rapport: var/rapports/verification-kaggle-v7.json");
}

void principale();
