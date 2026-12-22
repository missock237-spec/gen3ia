#!/usr/bin/env node
/**
 * CONVERTISSEUR — corpus collecté (JSONL documents) → paires motif/réponse
 * pour le cortex de gen3.
 *
 * RÈGLES HONNÊTES :
 *  · la réponse = les phrases réelles du document source (jamais inventées) ;
 *  · pages d'homonymie et ébauches filtrées (boilerplate inutile) ;
 *  · chaque paire porte sa source + URL (provenance CC BY-SA tracée) ;
 *  · réponse bornée (≈ 3 phrases, 420 caractères) — style corpus canonique.
 *
 * SORTIE : var/corpus/collecte/paires-<lang>.jsonl
 *   {"motif","reponse","theme","source","url","date"}
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const SORTIE_DIR = path.join(process.cwd(), "var", "corpus", "collecte");
const LIMITE_REPONSE = 420;

const HOMONYMIE = [
  /cette page d'homonymie/i, /liste des sujets et articles partageant/i,
  /this disambiguation page/i, /may refer to:/i, /peut désigner/i,
  /wikimedia .* est un projet/i, /wikipedia/i,
];

function phraseBornes(texte) {
  // coupe sur la frontière de phrase, ≤ LIMITE_REPONSE caractères, ≥ 1 phrase
  const phrases = texte.split(/(?<=[.!?])\s+/).filter((p) => p.length > 25);
  let acc = "";
  for (const p of phrases) {
    if ((acc + " " + p).trim().length > LIMITE_REPONSE) break;
    acc = (acc + " " + p).trim();
  }
  return acc || "";
}

function convertirFichier(chemin, lang) {
  const paires = [];
  const lignes = readFileSync(chemin, "utf8").split("\n").filter(Boolean);
  for (const ligne of lignes) {
    let doc;
    try { doc = JSON.parse(ligne); } catch { continue; }
    if (HOMONYMIE.some((r) => r.test(doc.texte))) continue;
    const reponse = phraseBornes(doc.texte);
    if (reponse.length < 140) continue;
    const titre = (doc.titre ?? "").trim();
    if (!titre || titre.length > 80) continue;
    const motif = lang === "en"
      ? `What is ${titre}? Tell me about ${titre.toLowerCase()}.`
      : `Qu'est-ce que ${titre} ? Que sais-tu sur ${titre.toLowerCase()} ?`;
    paires.push({
      motif,
      reponse,
      theme: `collecte:${doc.source}:${lang}`,
      source: doc.url ?? doc.source,
      date: doc.date,
    });
  }
  return paires;
}

let totalPaires = 0;
for (const fichier of readdirSync(SORTIE_DIR).filter((f) => f.startsWith("corpus-") && f.endsWith(".jsonl"))) {
  const lang = fichier.includes("-en") ? "en" : "fr";
  const paires = convertirFichier(path.join(SORTIE_DIR, fichier), lang);
  const cible = path.join(SORTIE_DIR, `paires-${fichier.slice(7, -6)}.jsonl`);
  writeFileSync(cible, paires.map((p) => JSON.stringify(p)).join("\n") + (paires.length ? "\n" : ""), "utf8");
  totalPaires += paires.length;
  console.log(`[conversion] ${fichier} → ${paires.length} paire(s)`);
}
console.log(`[conversion] TERMINÉ — ${totalPaires} paires prêtes pour l'entraînement.`);
