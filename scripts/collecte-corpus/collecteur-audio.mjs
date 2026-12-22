#!/usr/bin/env node
/**
 * COLLECTEUR AUDIO — paires audio-texte RÉELLES pour l'entraînement
 * audio de gen3 (reconnaissance de contenu parlé, métadonnées, titres).
 *
 * Source : LibriVox (API publique, livres audio du DOMAINE PUBLIC —
 * lectures bénévoles, licence CC/public domain). Chaque enregistrement
 * collecte : titre, auteur, langue, durée, chapitres → documents JSONL +
 * paires d'entraînement (même schéma que multimodal-it137 : le savoir
 * audio est RÉEL et traçable, jamais inventé).
 *
 * Checkpoint : var/corpus/audio/checkpoint.json (ids déjà collectés) —
 * la reprise n'ajoute QUE du nouveau (aucun doublon), comme le collecteur
 * texte et le collecteur vision.
 *
 * Usage : node scripts/collecte-corpus/collecteur-audio.mjs --pages 8 --max-minutes 8
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const DOSSIER = "var/corpus/audio";
const CHECKPOINT = `${DOSSIER}/checkpoint.json`;
const CORPUS = `${DOSSIER}/audio-corpus.jsonl`;
const PAIRES = `${DOSSIER}/paires-audio.jsonl`;
const UA = "gen3ia-collecteur-audio/1.0 (entraînement; contact: collecte@gen3ia.local)";

const args = process.argv.slice(2);
const arg = (nom, defaut) => {
  const i = args.indexOf(`--${nom}`);
  return i >= 0 ? args[i + 1] : defaut;
};
const pagesMax = Math.max(1, Number(arg("pages", "8")));
const maxMinutes = Number(arg("max-minutes", "8"));
const debut = Date.now();

mkdirSync(DOSSIER, { recursive: true });
const dejaVus = new Set(
  existsSync(CHECKPOINT) ? (JSON.parse(readFileSync(CHECKPOINT, "utf8")).ids ?? []) : [],
);

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageLibrivox(offset) {
  const url = `https://librivox.org/api/feed/audiobooks/?format=json&offset=${offset}&limit=25&fields=title,author,url_librivox,languages,duration,genre,description`;
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`librivox ${r.status}`);
  const j = await r.json();
  return j.books ?? j.audiobooks ?? [];
}

let nouveaux = 0;
let pagesFaites = 0;
for (let page = 0; page < pagesMax; page += 1) {
  if ((Date.now() - debut) / 60000 >= maxMinutes) break;
  try {
    const livres = await pageLibrivox(page * 25);
    if (livres.length === 0) {
      console.log(`[audio] page ${page} — source épuisée`);
      break;
    }
    for (const l of livres) {
      const id = `librivox-${l.id ?? l.url_librivox}`;
      if (dejaVus.has(id)) continue;
      const langue = Array.isArray(l.languages) ? l.languages[0] : (l.languages ?? "English");
      const doc = {
        id,
        source: "librivox",
        licence: "domaine public (lectures bénévoles LibriVox)",
        titre: l.title ?? "",
        auteur: l.author ?? "",
        langue,
        duree: l.duration ?? "",
        genre: Array.isArray(l.genre) ? l.genre.join(", ") : (l.genre ?? ""),
        description: (l.description ?? "").replace(/<[^>]+>/g, " ").slice(0, 400),
      };
      if (!doc.titre) continue;
      appendFileSync(CORPUS, JSON.stringify(doc) + "\n");
      const motif = doc.langue.toLowerCase().startsWith("fr")
        ? `Quel est l'enregistrement audio « ${doc.titre.slice(0, 60)} » ?`
        : `What is the audio recording "${doc.titre.slice(0, 60)}"?`;
      const reponse = `L'audio « ${doc.titre} » est une lecture du domaine public LibriVox par ${doc.auteur || "un lecteur bénévole"} — langue ${langue}, durée ${doc.duree || "inconnue"}, genre ${doc.genre || "littérature"}. Le savoir audio est réel et traçable (id ${id}).`;
      appendFileSync(PAIRES, JSON.stringify({ motif, reponse, theme: "audio-librivox" }) + "\n");
      nouveaux += 1;
      dejaVus.add(id);
    }
    pagesFaites += 1;
    await pause(400);
  } catch (e) {
    console.log(`[audio] page ${page} — échec (continu) : ${e.message}`);
    await pause(1200);
  }
}

writeFileSync(CHECKPOINT, JSON.stringify({ ids: [...dejaVus].slice(-20000), maj: new Date().toISOString() }));
console.log(`[audio] TERMINÉ — ${pagesFaites} page(s), ${nouveaux} enregistrement(s) nouveau(x), cumul checkpoint ${dejaVus.size}`);
