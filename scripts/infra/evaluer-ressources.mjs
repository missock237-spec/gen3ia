#!/usr/bin/env node
/**
 * ÉVALUATION RÉELLE DES RESSOURCES (Phase 2 / Étape 2 de la mission).
 *
 * Détecte CPU / RAM / disque / GPU de la machine COURANTE et produit un
 * verdict HONNÊTE par phase du protocole : exécutable ici, ou refusée
 * avec le coût documenté requis. L'orchestrateur lit ce verdict :
 * aucune phase non budgétée / non supportée n'est jamais lancée.
 *
 * Sortie : var/infra/ressources.json
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, statfsSync } from "node:fs";
import { totalmem, cpus } from "node:os";
import { join } from "node:path";

function sh(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 10_000 }).trim();
  } catch {
    return null;
  }
}

// --- Détections réelles ---
const cpu = cpus();
const cpuCores = cpu.length;
const cpuModel = cpu[0]?.model ?? "inconnu";
const ramOctets = totalmem();
const ramGo = ramOctets / 2 ** 30;

let disqueGo = null;
try {
  const s = statfsSync(process.cwd());
  disqueGo = (s.bsize * s.bavail) / 2 ** 30;
} catch { /* statfs indisponible */ }

const gpu = sh("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader"]);
const gpuListe = gpu ? gpu.split("\n").map((l) => l.trim()) : [];

// --- Verdict par phase (estimations d'ingénierie du protocole, §3.6) ---
const PHASES = [
  {
    id: "preparation-donnees-pilote",
    libelle: "Préparation de données (pilote : registres, gouvernance, empreintes)",
    requiert: { cpuCores: 2, ramGo: 2, disqueGo: 1, gpu: false },
    coutUSD: 0,
    executerLocalement: true,
  },
  {
    id: "entrainement-continu-pilote",
    libelle: "Entraînement continu GEN3 (cycles SNN + MLP, mémoire externe consolidée)",
    requiert: { cpuCores: 2, ramGo: 2, disqueGo: 0.5, gpu: false },
    coutUSD: 0,
    executerLocalement: true,
  },
  {
    id: "evaluation-harnais",
    libelle: "Évaluation : harnais 8 domaines × 5 sujets + preuve de boucle",
    requiert: { cpuCores: 2, ramGo: 2, disqueGo: 0.5, gpu: false },
    coutUSD: 0,
    executerLocalement: true,
  },
  {
    id: "stage1-alignment-8gpu",
    libelle: "Étape 1 du curriculum : alignement des projecteurs (8× H100, 4 semaines)",
    requiert: { cpuCores: 2, ramGo: 8, disqueGo: 1, gpu: true, gpuTotalGo: 640 },
    coutUSD: 55_000,
    executerLocalement: false,
    note: "exige 8× H100 80 Go (640 Go VRAM) — voir protocole §3.1",
  },
  {
    id: "stage2-pretrain-256gpu",
    libelle: "Étape 2 : pré-entraînement entrelacé GEN3-S (256× H100, ~8 semaines)",
    requiert: { cpuCores: 2, ramGo: 8, disqueGo: 1, gpu: true, gpuTotalGo: 20_480 },
    coutUSD: 1_350_000,
    executerLocalement: false,
    note: "exige 256× H100 + réseau IB 400G — ~3,6×10²⁴ FLOPs",
  },
];

function verdict(phase) {
  const gpuOk = phase.requiert.gpu
    ? gpuListe.length > 0 && gpuListe.some((g) => {
        const mem = Number(g.split(",")[1]);
        return phase.requiert.gpuTotalGo ? false : true; // GPU cloud requis : jamais détecté ici
      })
    : true;
  const ok =
    cpuCores >= phase.requiert.cpuCores &&
    ramGo >= phase.requiert.ramGo &&
    (disqueGo ?? 0) >= phase.requiert.disqueGo &&
    (phase.requiert.gpu ? gpuListe.length > 0 && !phase.requiert.gpuTotalGo : true) &&
    (gpuOk || !phase.requiert.gpu);
  const reasons = [];
  if (cpuCores < phase.requiert.cpuCores) reasons.push(`CPU insuffisant (${cpuCores} < ${phase.requiert.cpuCores})`);
  if (ramGo < phase.requiert.ramGo) reasons.push(`RAM insuffisante (${ramGo.toFixed(1)} Go < ${phase.requiert.ramGo} Go)`);
  if ((disqueGo ?? 0) < phase.requiert.disqueGo) reasons.push(`disque insuffisant (${disqueGo?.toFixed(1)} Go < ${phase.requiert.disqueGo})`);
  if (phase.requiert.gpu && gpuListe.length === 0) reasons.push("GPU requis : aucun GPU détecté sur cette machine");
  if (phase.requiert.gpuTotalGo) reasons.push(`exige un cluster GPU distant (${phase.requiert.gpuTotalGo} Go VRAM) — coût estimé ${phase.coutUSD.toLocaleString("fr-FR")} $, validation budgétaire requise`);
  return { ...phase, verdict: reasons.length === 0 ? "AUTORISEE" : "REFUSEE", raisons: reasons };
}

const rapport = {
  horodatage: new Date().toISOString(),
  machine: {
    cpuCores,
    cpuModel,
    ramGo: Number(ramGo.toFixed(2)),
    disqueGo: disqueGo === null ? null : Number(disqueGo.toFixed(2)),
    gpu: gpuListe.length > 0 ? gpuListe : ["aucun"],
  },
  phases: PHASES.map(verdict),
  conclusion: null,
};

const autorisees = rapport.phases.filter((p) => p.verdict === "AUTORISEE").map((p) => p.id);
const refusees = rapport.phases.filter((p) => p.verdict === "REFUSEE");
rapport.conclusion = {
  phasesAutorisees: autorisees,
  phasesRefusees: refusees.map((p) => p.id),
  message:
    `Machine : ${cpuCores} vCPU, ${ramGo.toFixed(1)} Go RAM, ${disqueGo?.toFixed(1)} Go disque, GPU : ${gpuListe.length === 0 ? "aucun" : gpuListe.join(", ")}. ` +
    `Exécutable ici : ${autorisees.join(", ") || "rien"}. Les phases GPU (${refusees.map((p) => p.id).join(", ") || "aucune"}) exigent un cluster distant budgété — voir phase1-protocole §3.6.`,
};

mkdirSync("var/infra", { recursive: true });
writeFileSync(join("var/infra", "ressources.json"), JSON.stringify(rapport, null, 2));
console.log(rapport.conclusion.message);
for (const p of rapport.phases) {
  console.log(`  ${p.verdict === "AUTORISEE" ? "OK  " : "REFU"} ${p.id} ${p.verdict === "REFUSEE" ? "— " + p.raisons.join(" ; ") : ""}`);
}
