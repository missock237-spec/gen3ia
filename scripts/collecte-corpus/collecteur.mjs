#!/usr/bin/env node
/**
 * COLLECTEUR DE CORPUS GEN3 — grande échelle, multi-sources, checkpoint.
 *
 * Mission 2026-12-22 : « récolter des données de manière CONSTANTE pour
 * entraîner gen3 dans la vision et son corpus à grande échelle ».
 *
 * SOURCES (API publiques MediaWiki, sans clé, licence CC BY-SA — les
 * textes collectés portent leur provenance dans chaque ligne JSONL) :
 *   · fr.wikipedia.org / en.wikipedia.org — articles encyclopédiques
 *   · fr.vikidia.org — encyclopédie simplifiée (formulations courtes)
 *   · fr.wikiquote.org — citations (phrases vérifiables, style direct)
 *
 * SORTIE : var/corpus/collecte/corpus-<source>.jsonl — 1 document/ligne :
 *   {"source","lang","titre","texte","url","pageid","octets","date"}
 * CHECKPOINT : var/corpus/collecte/.checkpoint.json — reprise exacte :
 *   les (domaine,lang) déjà traités ne sont pas re-collectés.
 *
 * POLITESSE : 130 ms entre requêtes, UA identifiable, exlimit légal.
 * USAGE : node scripts/collecte-corpus/collecteur.mjs --pages-par-domaine 40
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (nom, defaut) => {
  const i = args.indexOf(`--${nom}`);
  return i >= 0 ? args[i + 1] : defaut;
};
const PAGES_PAR_DOMAINE = Number(opt("pages-par-domaine", 40));
const LANGUES = (opt("langues", "fr,en")).split(",");
const MAX_MINUTES = Number(opt("max-minutes", 25));
const PAUSE_MS = Number(opt("pause-ms", 130));
const DEPART = Date.now();

const SORTIE_DIR = path.join(process.cwd(), "var", "corpus", "collecte");
mkdirSync(SORTIE_DIR, { recursive: true });
const CHECKPOINT = path.join(SORTIE_DIR, ".checkpoint.json");
const checkpoint = existsSync(CHECKPOINT) ? JSON.parse(readFileSync(CHECKPOINT, "utf8")) : { faits: [] };

// 2026-12-22 : Wikimedia rejette les UA non-ASCII (accents → 403/429 mesurés).
// UA ASCII avec URL du projet + contact — conforme à la politique bot.
const UA = "gen3ia-collecteur/1.0 (https://github.com/missock237-spec/gen3ia; exploitation@gen3ia.local)";

// Domaines de semences — couverture large (24 domaines) alignée sur la
// vocation de gen3 (connaissances générales + vie quotidienne + techniques).
const DOMAINES = {
  fr: [
    "astronomie", "biologie cellulaire", "chimie", "physique quantique", "mathématiques",
    "histoire de France", "géographie de l'Europe", "climat et météorologie", "médecine", "nutrition",
    "informatique", "intelligence artificielle", "énergie renouvelable", "transports", "architecture",
    "musique classique", "cinéma", "littérature française", "cuisine française", "sport",
    "économie", "droit français", "philosophie", "écologie",
  ],
  en: [
    "astronomy", "cell biology", "chemistry", "quantum physics", "mathematics",
    "world history", "geography", "climate science", "medicine", "nutrition",
    "computer science", "artificial intelligence", "renewable energy", "transportation", "architecture",
    "classical music", "cinema", "literature", "cooking", "sports",
    "economics", "law", "philosophy", "ecology",
  ],
};

const SOURCES = [
  ...LANGUES.filter((l) => l === "fr" || l === "en").flatMap((lang) => [
    { id: `wikipedia-${lang}`, api: `https://${lang}.wikipedia.org/w/api.php`, domaines: DOMAINES[lang] },
  ]),
  ...(LANGUES.includes("fr") ? [{ id: "vikidia-fr", api: "https://fr.vikidia.org/w/api.php", domaines: DOMAINES.fr.slice(0, 12) }] : []),
  ...(LANGUES.includes("fr") ? [{ id: "wikiquote-fr", api: "https://fr.wikiquote.org/w/api.php", domaines: ["sagesse", "science", "art", "nature", "courage", "liberté"] }] : []),
];

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function apiMediaWiki(api, params) {
  const url = new URL(api);
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const reponse = await fetch(url, { headers: { "User-Agent": UA } });
  if (!reponse.ok) throw new Error(`HTTP ${reponse.status} ${api}`);
  return reponse.json();
}

function nettoyer(texte) {
  return texte
    .replace(/\s+/g, " ")
    .replace(/\n+/g, " ")
    .trim();
}

async function collecterDomaine(source, domaine, langue, chemin) {
  const recherche = await apiMediaWiki(source.api, {
    action: "query", list: "search", srsearch: domaine, srlimit: PAGES_PAR_DOMAINE, srnamespace: 0,
  });
  const titres = (recherche.query?.search ?? []).map((s) => s.title);
  let ecrits = 0;
  // Extraits d'intro par lots de 20 (exintro + exlimit légal) : les intros
  // sont concises et factuelles — matière idéale pour des paires.
  for (let i = 0; i < titres.length; i += 20) {
    const lot = titres.slice(i, i + 20);
    if (lot.length === 0) break;
    const donnees = await apiMediaWiki(source.api, {
      action: "query", prop: "extracts", explaintext: 1, exintro: 1, exlimit: 20,
      titles: lot.join("|"), redirects: 1,
    });
    for (const page of Object.values(donnees.query?.pages ?? {})) {
      const texte = nettoyer(page.extract ?? "");
      if (texte.length < 180) continue; // ébauches et pages vides : inutiles
      const doc = {
        source: source.id,
        lang: langue,
        titre: page.title,
        texte,
        url: `https://${new URL(source.api).hostname}/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
        pageid: page.pageid,
        octets: Buffer.byteLength(texte, "utf8"),
        date: new Date().toISOString().slice(0, 10),
      };
      appendFileSync(chemin, JSON.stringify(doc) + "\n", "utf8");
      ecrits++;
    }
    await pause(PAUSE_MS);
    if ((Date.now() - DEPART) / 60000 > MAX_MINUTES) return ecrits;
  }
  return ecrits;
}

let totalDocs = 0;
let totalOctets = 0;
for (const source of SOURCES) {
  const chemin = path.join(SORTIE_DIR, `corpus-${source.id}.jsonl`);
  for (const domaine of source.domaines) {
    const cle = `${source.id}::${domaine}`;
    if (checkpoint.faits.includes(cle)) continue;
    try {
      const ecrits = await collecterDomaine(source, domaine, source.id.split("-")[1], chemin);
      checkpoint.faits.push(cle);
      writeFileSync(CHECKPOINT, JSON.stringify(checkpoint), "utf8");
      totalDocs += ecrits;
      console.log(`[collecte] ${cle} : ${ecrits} doc(s) — total session ${totalDocs}`);
    } catch (e) {
      console.warn(`[collecte] ${cle} ÉCHEC (conservé pour reprise): ${e.message}`);
    }
    if ((Date.now() - DEPART) / 60000 > MAX_MINUTES) {
      console.log(`[collecte] budget temps atteint (${MAX_MINUTES} min) — reprise possible : relancer la commande.`);
      process.exit(0);
    }
    await pause(PAUSE_MS);
  }
}
// volume final
for (const source of SOURCES) {
  const chemin = path.join(SORTIE_DIR, `corpus-${source.id}.jsonl`);
  if (existsSync(chemin)) totalOctets += Buffer.byteLength(readFileSync(chemin), "utf8");
}
console.log(`[collecte] TERMINÉ — session : ${totalDocs} doc(s) nouveaux, corpus cumulé ≈ ${(totalOctets / 1e6).toFixed(2)} Mo`);
