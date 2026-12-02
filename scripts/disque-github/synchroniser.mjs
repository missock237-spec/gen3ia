#!/usr/bin/env node
/**
 * DISQUE GITHUB — synchronisation autonome des artefacts d'entraînement.
 *
 * Les sandbox GEN3 se recyclent (le code en cours peut disparaître) : le
 * dépôt distant (origin) est la mémoire persistante officielle. Ce script
 * collecte les artefacts d'entraînement (var/gen3ia-modeles, var/maintenance,
 * var/infra), calcule un MANIFESTE d'empreintes SHA-256, puis commit et
 * pousse vers origin — de sorte que chaque session reprenne exactement
 * l'état consolidé précédent.
 *
 * Usage :
 *   node scripts/disque-github/synchroniser.mjs            # sync réelle
 *   node scripts/disque-github/synchroniser.mjs --dry-run  # aperçu (tests)
 *   node scripts/disque-github/synchroniser.mjs --message "..."
 *
 * Garde-fous : jamais de secrets dans les artefacts ; taille plafonnée ;
 * aucun --force ; le manifeste détecte tout artefact modifié/corrompu.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync, cpSync } from "node:fs";
import { join, relative, dirname } from "node:path";

const DRY = process.argv.includes("--dry-run");
const idx = process.argv.indexOf("--message");
const MESSAGE = idx >= 0 ? process.argv[idx + 1] : null;

// Artefacts consolidés à pousser (mémoire externe GEN3 — pas les poids lourds).
const ARTEFACTS = [
  "var/gen3ia-modeles",
  "var/maintenance",
  "var/infra",
  "var/entrainement",
  "var/worker",
];
const PLAFOND_MO = 256; // garde-fou de taille totale
const EXCLUSIONS = [".lock", "*.tmp"];

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", timeout: 120_000, ...opts }).trim();
}

function empreinte(chemin) {
  return createHash("sha256").update(readFileSync(chemin)).digest("hex");
}

function * fichiers(dir) {
  if (!existsSync(dir)) return;
  for (const entree of readdirSync(dir)) {
    const chemin = join(dir, entree);
    const stat = statSync(chemin);
    if (stat.isDirectory()) yield * fichiers(chemin);
    else if (!EXCLUSIONS.some((e) => entree.endsWith(e.replace("*", "")))) yield chemin;
  }
}

// --- 1. Consolidation dans var/consolide (staging propre) ---
mkdirSync("var/consolide", { recursive: true });
const manifeste = {};
let octets = 0;
const copies = [];
for (const racine of ARTEFACTS) {
  for (const chemin of fichiers(racine)) {
    const rel = relative("var", chemin);
    const dest = join("var/consolide", rel);
    const taille = statSync(chemin).size;
    octets += taille;
    copies.push({ rel, dest, taille });
    manifeste[rel] = { sha256: empreinte(chemin), octets: taille, horodatage: statSync(chemin).mtime.toISOString() };
  }
}
const totalMo = octets / 2 ** 20;
if (totalMo > PLAFOND_MO) {
  console.error(`REFUS : ${totalMo.toFixed(1)} Mo d'artefacts dépassent le plafond ${PLAFOND_MO} Mo (voir protocole §3.5 / registre objet pour les gros poids).`);
  process.exit(2);
}

if (DRY) {
  console.log(`[DRY-RUN] ${copies.length} artefact(s), ${totalMo.toFixed(2)} Mo — sync réelle ABSTENUE.`);
  writeFileSync("var/infra/manifeste-consolidation.json", JSON.stringify(manifeste, null, 2));
  process.exit(0);
}

// --- 2. Écriture du staging + manifeste ---
for (const { rel, dest } of copies) {
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join("var", rel), dest);
}
writeFileSync("var/consolide/MANIFESTE.json", JSON.stringify({ genere: new Date().toISOString(), artefacts: manifeste }, null, 2));

// --- 3. Secrets : interdiction absolue ---
const contenuTotal = copies.map(({ dest }) => readFileSync(dest, "utf8").toString());
if (/ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}/.test(contenuTotal.join("\n"))) {
  rmSync("var/consolide", { recursive: true, force: true });
  console.error("REFUS : secret détecté dans les artefacts — synchronisation annulée.");
  process.exit(3);
}

// --- 4. Commit + push (le disque GitHub) ---
sh("git", ["add", "-f", "var/consolide"]); // var/ est ignoré par design — le staging consolidé EST poussé volontairement
const dejaPousse = sh("git", ["status", "--porcelain", "var/consolide"]).length === 0;
if (dejaPousse) {
  console.log("Rien de nouveau à pousser (état déjà consolidé sur origin).");
  process.exit(0);
}
const message = MESSAGE ?? `chore(disque-github): consolidation des artefacts d'entraînement (${copies.length} fichiers, ${totalMo.toFixed(2)} Mo) — ${new Date().toISOString()}`;
sh("git", ["commit", "-m", message]);
sh("git", ["push", "origin", "HEAD"]); // pousse la branche courante explicitement (résiste aux recyclages sans tracking)
console.log(`DISQUE GITHUB : ${copies.length} artefact(s) consolidé(s) et poussé(s) sur origin (${totalMo.toFixed(2)} Mo).`);
console.log(`commit : ${sh("git", ["rev-parse", "--short", "HEAD"])}`);
