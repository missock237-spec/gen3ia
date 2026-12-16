#!/usr/bin/env node
/**
 * AUDIT DE VIEILLESSEMENT DES BRANCHES — Gen3ia (recommandation 7 de
 * l'audit 2026-12-16, zéro dépendance npm).
 *
 * Objectif : empêcher la recréation du schéma de « pourriture » constaté
 * par l'audit (travaux réels laissés glisser de 385 à 1 801 commits de
 * retard). Règle de la politique (BRANCH_POLICY.md) : une branche vivante
 * doit être rebasée sur main au moins TOUTES LES DEUX SEMAINES.
 *
 * DÉTECTION (mesures Git réelles, pas d'opinion) :
 *   1. `git fetch --prune origin`            — refs distantes à jour ;
 *   2. pour chaque branche ≠ main :
 *      - `git rev-list --count origin/main..<branche>`  — avance ;
 *      - `git rev-list --count <branche>..origin/main`  — RETARD ;
 *      - date du dernier commit de la branche ;
 *   3. une branche est VIEILLE si : retard > 0 ET dernier commit > 14 jours
 *      — elle viole la politique (aucun rebase récent alors que main avance).
 *
 * RAPPORT : une SEULE issue GitHub « 🧹 Vieillissement des branches » est
 * créée puis MISE À JOUR (jamais de spam hebdomadaire — le corps est
 * réécrit) ; sans branche en vieillissement, l'issue existante est fermée.
 *
 * MODES :
 *   DRY_RUN=1 (DÉFAUT) — n'affiche que le rapport, ne touche pas à GitHub.
 *   DRY_RUN=0          — crée/met à jour l'issue (workflow hebdomadaire).
 *
 * SORTIE : 0 si aucune branche ne vieillit, 1 sinon (visibilité en CI).
 */

import { execFileSync } from "node:child_process";

/** Seuil de la politique : âge maximum du dernier commit d'une branche
 *  qui a du retard (BRANCH_POLICY.md §1). */
const SEUIL_JOURS = 14;

/** Libellé de l'issue unique (recherche exacte sur ce titre). */
const TITRE_ISSUE = "🧹 Vieillissement des branches — audit hebdomadaire";

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

/** Détermine « owner/repo » : GITHUB_REPOSITORY (CI) sinon l'URL d'origin. */
function repo() {
  const depuisEnv = process.env.GITHUB_REPOSITORY;
  if (depuisEnv) return depuisEnv;
  const url = git(["remote", "get-url", "origin"]);
  const m = url.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/);
  if (!m) throw new Error("impossible de déterminer owner/repo — définir GITHUB_REPOSITORY.");
  return m[1];
}

/** Collecte les mesures de chaque branche distante ≠ main. */
function mesures() {
  git(["fetch", "--prune", "origin"]);
  const branches = git(["branch", "-r", "--format=%(refname:short)"])
    .split("\n")
    .filter((b) => b && b !== "origin/main" && !b.includes("HEAD"));
  const maintenant = Date.now();
  const lignes = [];
  for (const b of branches) {
    const nom = b.replace(/^origin\//, "");
    let retard = 0, avance = 0, dernier = "";
    try {
      retard = Number(git(["rev-list", "--count", `${b}..origin/main`])) || 0;
      avance = Number(git(["rev-list", "--count", `origin/main..${b}`])) || 0;
      dernier = git(["log", "-1", "--format=%as", b]);
    } catch {
      continue; // ref disparue entre-temps (course) — ignorée, anti-course
    }
    const ageMs = maintenant - Date.parse(dernier);
    const ageJours = Math.floor(ageMs / 86_400_000);
    if (retard > 0 && ageJours > SEUIL_JOURS) {
      lignes.push({ nom, retard, avance, dernier, ageJours });
    }
  }
  lignes.sort((a, b2) => b2.retard - a.retard);
  return lignes;
}

/** Corps de l'issue : tableau markdown des branches en violation. */
function corps(lignes) {
  if (lignes.length === 0) {
    return "Aucune branche ne viole la politique de vieillissement (retard > 0 ET dernier commit > " +
      `${SEUIL_JOURS} jours). Politique : BRANCH_POLICY.md.`;
  }
  const tete = [
    `${lignes.length} branche(s) viole(nt) la politique de vieillissement : retard sur main ET aucun`,
    `commit depuis plus de ${SEUIL_JOURS} jours. Chaque semaine d'attente aggrave les conflits de fusion`,
    "(audit 2026-12-16 : jusqu'à 1 801 commits de retard constatés).",
    "",
    "| Branche | Retard sur main | Avance | Dernier commit | Âge (jours) |",
    "|---|---|---|---|---|",
  ];
  const corpsTab = lignes.map((l) =>
    `| \`${l.nom}\` | ${l.retard} | ${l.avance} | ${l.dernier} | ${l.ageJours} |`
  );
  const pied = [
    "",
    "Action attendue (BRANCH_POLICY.md) : rebase sur main sous 7 jours, ou archivage",
    "(tag `archive/…`) puis suppression si le travail est abandonné.",
    "_Rapport généré automatiquement par scripts/audit-vieillissement-branches.mjs._",
  ];
  return [...tete, ...corpsTab, ...pied].join("\n");
}

/** API GitHub — fetch natif Node ≥ 18, zéro dépendance. */
async function api(chemin, methode = "GET", corpsJson = null) {
  const rep = await fetch(`https://api.github.com${chemin}`, {
    method: methode,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    },
    body: corpsJson ? JSON.stringify(corpsJson) : undefined,
  });
  const data = await rep.json().catch(() => ({}));
  if (!rep.ok) throw new Error(`API ${methode} ${chemin} → ${rep.status} : ${data.message ?? ""}`);
  return data;
}

async function publier(lignes) {
  const [owner, repoNom] = repo().split("/");
  // Issue unique : chercher par titre (état ouverts, puis fermées).
  const cherchees = await api(
    `/repos/${owner}/${repoNom}/issues?creator=${owner}&per_page=100`
  );
  const existante = cherchees.find((i) => i.title === TITRE_ISSUE);
  if (lignes.length === 0 && existante) {
    await api(`/repos/${owner}/${repoNom}/issues/${existante.number}`, "PATCH", {
      state: "closed",
    });
    console.log(`issue #${existante.number} fermée : plus de branche en vieillissement.`);
    return;
  }
  if (existante) {
    await api(`/repos/${owner}/${repoNom}/issues/${existante.number}`, "PATCH", {
      body: corps(lignes),
      state: "open",
    });
    console.log(`issue #${existante.number} mise à jour (${lignes.length} branche(s)).`);
    return;
  }
  const creee = await api(`/repos/${owner}/${repoNom}/issues`, "POST", {
    title: TITRE_ISSUE,
    body: corps(lignes),
    labels: ["tech-debt"],
  });
  console.log(`issue #${creee.number} créée (${lignes.length} branche(s)).`);
}

const lignes = mesures();
const dryRun = process.env.DRY_RUN !== "0";
console.log(corps(lignes));
if (dryRun) {
  console.log(`\nDRY_RUN — GitHub non touché. (${lignes.length} branche(s) en violation)`);
} else {
  await publier(lignes);
}
process.exit(lignes.length > 0 ? 1 : 0);
