#!/usr/bin/env node
/**
 * COLLECTEUR VISION GEN3 — images réelles (Wikimedia Commons) pour
 * l'entraînement du cerveau à la vision.
 *
 * Chaîne honnête : images CC téléchargées → moteur vision RÉEL de gen3
 * (scene-analyzer + OCR local tesseract, voir tests/banc-vision-collecte)
 * → corpus vision mesuré (structure réelle + texte réellement lu).
 * AUCUNE description inventée : la légende source (métadonnée Commons)
 * sert de référence, la mesure gen3 sert de donnée d'entraînement.
 *
 * SORTIES :
 *   var/corpus/vision/brutes/*.jpg — les images (NON commitées : lourdes)
 *   var/corpus/vision/meta-vision.jsonl — 1 ligne/image :
 *     {"fichier","titre","description","url","licence","octets"}
 * CHECKPOINT : .checkpoint-vision.json (pages déjà traitées).
 *
 * USAGE : node scripts/collecte-corpus/collecteur-vision.mjs --par-sujet 15
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (nom, defaut) => (args.includes(`--${nom}`) ? args[args.indexOf(`--${nom}`) + 1] : defaut);
const PAR_SUJET = Number(opt("par-sujet", 15));
const MAX_MINUTES = Number(opt("max-minutes", 15));
const PAUSE_MS = Number(opt("pause-ms", 150));
const DEPART = Date.now();

const SORTIE = path.join(process.cwd(), "var", "corpus", "vision");
mkdirSync(path.join(SORTIE, "brutes"), { recursive: true });
const CHECKPOINT = path.join(SORTIE, ".checkpoint-vision.json");
const checkpoint = existsSync(CHECKPOINT) ? JSON.parse(readFileSync(CHECKPOINT, "utf8")) : { faits: [] };
const META = path.join(SORTIE, "meta-vision.jsonl");

// UA ASCII + URL + contact (Wikimedia rejette les UA non-ASCII — mesuré).
const UA = "gen3ia-collecteur-vision/1.0 (https://github.com/missock237-spec/gen3ia; exploitation@gen3ia.local)";

// Sujets PROCHES DES USAGES RÉELS de gen3 (écrans, documents, scènes) :
// le cerveau vision apprend ce que l'application voit vraiment.
const SUJETS = [
  "dashboard interface", "invoice document", "login screen", "error message screen",
  "spreadsheet screenshot", "bar chart", "city skyline", "traffic sign",
  "plant leaf", "food plate", "machine factory", "whiteboard meeting",
  "handwritten note", "street panel", "keyboard closeup",
];

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(params) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.searchParams.set("format", "json");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

let total = 0;
for (const sujet of SUJETS) {
  if (checkpoint.faits.includes(sujet)) continue;
  if ((Date.now() - DEPART) / 60000 > MAX_MINUTES) { console.log("[vision] budget temps atteint — reprise possible."); process.exit(0); }
  try {
    const recherche = await api({
      action: "query", generator: "search", gsrsearch: `filetype:bitmap ${sujet}`,
      gsrnamespace: 6, gsrlimit: PAR_SUJET, prop: "imageinfo",
      iiprop: "url|size|extmetadata", iiurlwidth: 640,
    });
    const pages = Object.values(recherche.query?.pages ?? {});
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info?.thumburl) continue;
      if ((info.width ?? 0) < 320 || (info.height ?? 0) < 240) continue; // trop petit pour OCR
      const nom = `img-${String(total + 1).padStart(5, "0")}.jpg`;
      const chemin = path.join(SORTIE, "brutes", nom);
      try {
        const img = await fetch(info.thumburl, { headers: { "User-Agent": UA } });
        if (!img.ok) continue;
        const buf = Buffer.from(await img.arrayBuffer());
        if (buf.length < 8_000) continue; // vignette cassée
        writeFileSync(chemin, buf);
        const meta = info.extmetadata ?? {};
        const propre = (v) => (v?.value ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
        const ligne = {
          fichier: nom,
          titre: page.title ?? "",
          description: propre(meta.ImageDescription) || propre(meta.ObjectName) || "",
          url: info.descriptionurl ?? "",
          licence: propre(meta.LicenseShortName) || "voir page source",
          largeur: info.thumbwidth ?? 0, hauteur: info.thumbheight ?? 0,
          octets: buf.length,
          sujet,
          date: new Date().toISOString().slice(0, 10),
        };
        appendFileSync(META, JSON.stringify(ligne) + "\n", "utf8");
        total++;
      } catch { /* image ignorée — la collecte continue */ }
      await pause(PAUSE_MS);
    }
    checkpoint.faits.push(sujet);
    writeFileSync(CHECKPOINT, JSON.stringify(checkpoint), "utf8");
    console.log(`[vision] ${sujet} : ok — total session ${total} image(s)`);
  } catch (e) {
    console.warn(`[vision] ${sujet} ÉCHEC (reprise possible) : ${e.message}`);
  }
}
console.log(`[vision] TERMINÉ — ${total} image(s) téléchargées dans var/corpus/vision/brutes/`);
