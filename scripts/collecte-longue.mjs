/* ------------------------------------------------------------------ */
/* COLLECTE LONGUE DURÉE GEN3 — 2 heures réelles, 8+ fournisseurs réels   */
/*                                                                        */
/* Autonome (Node natif, zéro dépendance) pour démarrer avant le clone.   */
/* Résilience : checkpoints par fournisseur (progression.json), hash-set  */
/* 64 bits persisté, flush streaming JSONL — RAM constante.               */
/* Sources : Wikipédia FR/EN (+ catégories profondes + random),           */
/* Wikisource FR, arXiv (pagination), Crossref, OpenAlex (mailto+backoff),*/
/* OpenLibrary, Project Gutenberg (textes complets réels).                */
/* Fin propre à la durée demandée + stats réelles.                        */
/* ------------------------------------------------------------------ */
import { appendFileSync, writeFileSync, existsSync, readFileSync, mkdirSync, statfsSync } from "node:fs";

const args = process.argv.slice(2);
const argumentDuree = args.includes("--duree-min") ? Number(args[args.indexOf("--duree-min") + 1]) : null;
const CONFIG = {
  dureeMs: (argumentDuree && argumentDuree > 0 ? argumentDuree : 120) * 60 * 1000, // minutes réelles (--duree-min, défaut 120)
  repertoire: "/home/z/my-project/work/collecte",
  maxTexte: 1800,
  gardeDisqueGo: 1.5,
  flushDocs: 120,
  sleepEntreDocsSec: { wikipedia: 0.35, wikisource: 0.35, arxiv: 3.1, crossref: 1.05, openalex: 0.75, openlibrary: 1.1, gutenberg: 0.2 },
};

const FICHIER_DOCS = `${CONFIG.repertoire}/documents.jsonl`;
const FICHIER_PROGRESSION = `${CONFIG.repertoire}/progression.json`;
const FICHIER_HASHES = `${CONFIG.repertoire}/hashes.txt`;

mkdirSync(CONFIG.repertoire, { recursive: true });
const etat = {
  debut: Date.now(),
  documents: 0,
  bruts: 0,
  parSource: {},
  parDomaine: {},
  erreurs: 0,
  hashes: new Set(),
  stop: false,
};
if (existsSync(FICHIER_HASHES)) {
  const lignes = readFileSync(FICHIER_HASHES, "utf8").trim().split("\n");
  for (const l of lignes) if (l) etat.hashes.add(l);
  etat.documents = etat.hashes.size;
  console.info(`Reprise : ${etat.documents} hashes existants`);
}
const curseurs = existsSync(FICHIER_PROGRESSION) ? JSON.parse(readFileSync(FICHIER_PROGRESSION, "utf8")) : {};

/** FNV-1a double (64 bits) — déduplication à collision négligeable. */
function hash64(texte) {
  let h1 = 2166136261, h2 = 2166136261 ^ 0x9e3779b9;
  for (let i = 0; i < texte.length; i += 1) {
    const c = texte.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

let bufferDocs = [];
let bufferHashes = [];
function flush(forcer = false) {
  if (bufferDocs.length === 0) return;
  if (!forcer && bufferDocs.length < CONFIG.flushDocs) return;
  appendFileSync(FICHIER_DOCS, bufferDocs.map((d) => JSON.stringify(d)).join("\n") + "\n", "utf8");
  appendFileSync(FICHIER_HASHES, bufferHashes.join("\n") + "\n", "utf8");
  writeFileSync(FICHIER_PROGRESSION, JSON.stringify(curseurs), "utf8");
  bufferDocs = [];
  bufferHashes = [];
}

function disqueLibreGo() {
  try {
    const s = statfsSync(CONFIG.repertoire);
    return (s.bsize * s.bavail) / 1e9;
  } catch {
    return 999;
  }
}

const sleep = (s) => new Promise((r) => setTimeout(r, Math.max(0, s * 1000)));

async function httpGet(url, timeoutMs = 20_000, headers = {}) {
  const controleur = new AbortController();
  const minuteur = setTimeout(() => controleur.abort(), timeoutMs);
  try {
    const reponse = await fetch(url, {
      headers: { "User-Agent": "gen3ia-collecte-longue/1.0 (collecte de corpus; mailto:gen3ia-agent@example.org)", ...headers },
      signal: controleur.signal,
      redirect: "follow",
    });
    if (!reponse.ok) return null;
    return await reponse.text();
  } catch {
    return null;
  } finally {
    clearTimeout(minuteur);
  }
}

function accepterEtStocker(doc) {
  etat.bruts += 1;
  const texte = (doc.texte || "").replace(/\s+/g, " ").trim();
  if (texte.length < 350) return false;
  const h = hash64(texte.slice(0, 1200).toLowerCase());
  if (etat.hashes.has(h)) return false;
  etat.hashes.add(h);
  bufferDocs.push({
    id: h,
    titre: (doc.titre || "").slice(0, 220),
    url: (doc.url || "").slice(0, 300),
    texte: texte.slice(0, CONFIG.maxTexte),
    domaine: doc.domaine || "general",
    source: doc.source,
  });
  bufferHashes.push(h);
  etat.documents += 1;
  etat.parSource[doc.source] = (etat.parSource[doc.source] || 0) + 1;
  etat.parDomaine[doc.domaine] = (etat.parDomaine[doc.domaine] || 0) + 1;
  flush();
  return true;
}

async function boucleFournisseur(nom, fournisseur) {
  const delai = CONFIG.sleepEntreDocsSec[nom] ?? 1;
  while (!etat.stop && Date.now() - etat.debut < CONFIG.dureeMs) {
    try {
      const fait = await fournisseur();
      if (!fait) await sleep(Math.min(30, delai * 8)); // curseur épuisé → pause
    } catch (e) {
      etat.erreurs += 1;
      await sleep(10);
    }
    if (disqueLibreGo() < CONFIG.gardeDisqueGo) {
      console.info(`GARDE DISQUE : ${disqueLibreGo().toFixed(2)} Go libres — arrêt propre`);
      etat.stop = true;
      flush(true);
      return;
    }
    await sleep(delai);
  }
}

/* ------------------------ FOURNISSEURS ------------------------ */

const CAT_FR = [
  ["Catégorie:Sciences", "sciences"], ["Catégorie:Technologie", "technologie"], ["Catégorie:Histoire", "histoire"],
  ["Catégorie:Économie", "economie"], ["Catégorie:Santé", "medecine"], ["Catégorie:Droit", "droit"],
  ["Catégorie:Mathématiques", "mathematiques"], ["Catégorie:Physique", "physique"], ["Catégorie:Chimie", "chimie"],
  ["Catégorie:Biologie", "biologie"], ["Catégorie:Informatique", "informatique"], ["Catégorie:Astronomie", "astronomie"],
  ["Catégorie:Philosophie", "philosophie"], ["Catégorie:Linguistique", "linguistique"], ["Catégorie:Agriculture", "agriculture"],
  ["Catégorie:Musique", "musique"], ["Catégorie:Géographie", "geographie"], ["Catégorie:Psychologie", "psychologie"],
];
const CAT_EN = [
  ["Category:Science", "sciences"], ["Category:Technology", "technologie"], ["Category:History", "histoire"],
  ["Category:Mathematics", "mathematiques"], ["Category:Physics", "physique"], ["Category:Chemistry", "chimie"],
  ["Category:Biology", "biologie"], ["Category:Computer science", "informatique"], ["Category:Astronomy", "astronomie"],
  ["Category:Medicine", "medecine"], ["Category:Economics", "economie"], ["Category:Law", "droit"],
  ["Category:Philosophy", "philosophie"], ["Category:Psychology", "psychologie"], ["Category:Geography", "geographie"],
  ["Category:Literature", "litterature"], ["Category:Linguistics", "linguistique"], ["Category:Agriculture", "agriculture"],
];

/** Wikipédia : défilement PROFOND des catégories (gcmcontinue persisté)
 * + DESCENTE RÉCURSIVE des sous-catégories (profondeur max 4) : les
 * catégories racines contiennent surtout des sous-catégories. */
async function wikipediaCategorie(host, cat, domaine, langue) {
  const cle = `wiki-${langue}-${cat}`;
  const base =
    `https://${host}/w/api.php?action=query&format=json&generator=categorymembers&gcmtitle=${encodeURIComponent(cat)}` +
    `&gcmlimit=20&gcmtype=page|subcat&prop=extracts&explaintext=1&exintro=1`;
  const url = base + (curseurs[cle] ? `&gcmcontinue=${encodeURIComponent(curseurs[cle])}` : "");
  const brut = await httpGet(url);
  if (!brut) { curseurs[cle] = ""; return false; }
  let json;
  try { json = JSON.parse(brut); } catch { curseurs[cle] = ""; return false; }
  const pages = json.query?.pages ?? {};
  const sousCats = [];
  for (const page of Object.values(pages)) {
    const texte = (page.extract || "").trim();
    const titre = (page.title || "").trim();
    if (!titre) continue;
    if (texte.length < 350) {
      // Sous-catégorie ? → queue d'exploration (profondeur bornée).
      if (/^((Catégorie|Category):)/.test(titre) && (curseurs[`prof-${langue}`] ?? 0) < 4) {
        const profondeur = Number((curseurs[`prof-${langue}`] ?? 0)) + 1;
        curseurs[`prof-${langue}`] = profondeur;
        sousCats.push([titre, domaine]);
      }
      continue;
    }
    accepterEtStocker({ titre, url: `https://${host}/wiki/${encodeURIComponent(titre.replaceAll(" ", "_"))}`, texte, domaine, source: `wikipedia-${langue}` });
  }
  if (sousCats.length > 0 && curseurs[`file-${langue}`] !== true) {
    // Les sous-catégories sont PERSISTÉES dans la roue : elles seront
    // explorées par wikipediaRoue (file par langue).
    const file = curseurs[`file-${langue}-cats`] ?? [];
    for (const sc of sousCats) if (file.length < 400 && !file.includes(sc[0])) file.push(sc[0]);
    curseurs[`file-${langue}-cats`] = file;
  }
  const suivant = json.continue?.gcmcontinue;
  curseurs[cle] = suivant || "";
  return Boolean(suivant);
}

/** Roue des catégories pour une langue — explore d'abord les racines,
 * puis la file des sous-catégories découverte récursivement. */
async function wikipediaRoue(host, liste, langue) {
  let index = curseurs[`roue-${langue}`] ?? 0;
  while (!etat.stop && Date.now() - etat.debut < CONFIG.dureeMs) {
    const file = curseurs[`file-${langue}-cats`] ?? [];
    if (index >= liste.length && file.length > 0) {
      // Vague de sous-catégories (par paquets de 50, persistés).
      const vague = file.splice(0, 50);
      curseurs[`file-${langue}-cats`] = file;
      for (const cat of vague) {
        await wikipediaCategorie(host, cat, "general", langue);
        if (etat.stop) return;
      }
      continue;
    }
    const [cat, domaine] = liste[index % liste.length];
    await wikipediaCategorie(host, cat, domaine, langue);
    index += 1;
    curseurs[`roue-${langue}`] = index;
  }
}

/** Wikipédia RANDOM : articles réels aléatoires → extracts (variété infinie). */
async function wikipediaRandom(host, langue) {
  const cle = `random-${langue}-v1`;
  const brut = await httpGet(
    `https://${host}/w/api.php?action=query&format=json&list=random&rnnamespace=0&rnlimit=20`,
  );
  if (!brut) return false;
  let json;
  try { json = JSON.parse(brut); } catch { return false; }
  const ids = (json.query?.random ?? []).map((r) => r.id).join("|");
  if (!ids) return false;
  const brut2 = await httpGet(
    `https://${host}/w/api.php?action=query&format=json&pageids=${ids}&prop=extracts&explaintext=1&exintro=1`,
  );
  if (!brut2) return false;
  let json2;
  try { json2 = JSON.parse(brut2); } catch { return false; }
  for (const page of Object.values(json2.query?.pages ?? {})) {
    const texte = (page.extract || "").trim();
    if (texte.length < 350 || !page.title) continue;
    accepterEtStocker({ titre: page.title, url: `https://${host}/wiki/${encodeURIComponent(page.title.replaceAll(" ", "_"))}`, texte, domaine: "general", source: `wikipedia-random-${langue}` });
  }
  void cle;
  return true;
}

/** arXiv : pagination start par catégories (abstracts réels). */
const ARXIV_CATS = ["cs.AI", "cs.CL", "cs.LG", "math.CO", "math.AP", "physics.gen-ph", "q-bio.NC", "stat.ML", "econ.GN", "astro-ph.GA", "physics.chem-ph", "cs.DS"];
async function arxivCategorie() {
  let cat = curseurs["arxiv-cat-index"] ?? 0;
  let start = curseurs["arxiv-start"] ?? 0;
  const categorie = ARXIV_CATS[cat % ARXIV_CATS.length];
  const brut = await httpGet(
    `https://export.arxiv.org/api/query?search_query=cat:${encodeURIComponent(categorie)}` +
    `&start=${start}&max_results=100&sortBy=submittedDate&sortOrder=descending`,
  );
  if (!brut) { start = 0; cat += 1; curseurs["arxiv-start"] = start; curseurs["arxiv-cat-index"] = cat; return false; }
  const entrees = brut.split("<entry>").slice(1);
  let ajoutes = 0;
  for (const entree of entrees) {
    const titre = (entree.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "").trim().replaceAll("\n", " ");
    const resume = (entree.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? "").trim().replaceAll("\n", " ");
    const lien = entree.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim() || "";
    if (resume.length < 350 || !titre) continue;
    accepterEtStocker({ titre: titre.slice(0, 220), url: lien, texte: `${titre}. ${resume}`, domaine: categorie.split(".")[0], source: "arxiv" });
    ajoutes += 1;
  }
  curseurs["arxiv-start"] = start + 100;
  if (entrees.length < 100) {
    curseurs["arxiv-start"] = 0;
    curseurs["arxiv-cat-index"] = cat + 1;
    return false;
  }
  return ajoutes > 0;
}

/** Crossref : métadonnées académiques paginées (select réduit). */
const TERMES_CROSSREF = ["algorithm", "climate", "education", "medicine", "economics", "psychology", "agriculture", "linguistics", "chemistry", "physics", "mathematics", "biology", "philosophy", "law", "engineering", "sociology", "history", "archaeology", "neuroscience", "immunology"];
async function crossrefRecherche() {
  let terme = curseurs["crossref-terme-index"] ?? 0;
  let offset = curseurs["crossref-offset"] ?? 0;
  const mot = TERMES_CROSSREF[terme % TERMES_CROSSREF.length];
  const brut = await httpGet(
    `https://api.crossref.org/works?query=${encodeURIComponent(mot)}&rows=100&offset=${offset}` +
    `&select=title,abstract,DOI,subject&mailto=gen3ia-agent@example.org`,
  );
  if (!brut) return false;
  let json;
  try { json = JSON.parse(brut); } catch { return false; }
  const items = json.message?.items ?? [];
  for (const item of items) {
    const titre = Array.isArray(item.title) ? item.title[0] : item.title;
    const resume = item.abstract || "";
    if (!titre || resume.length < 350) continue;
    const texte = `${titre}. ${String(resume).replace(/<[^>]+>/g, " ")}`;
    accepterEtStocker({ titre: String(titre).slice(0, 220), url: `https://doi.org/${item.DOI}`, texte, domaine: (item.subject?.[0] || mot).toLowerCase(), source: "crossref" });
  }
  curseurs["crossref-offset"] = offset + 100;
  if (items.length < 100) {
    curseurs["crossref-offset"] = 0;
    curseurs["crossref-terme-index"] = terme + 1;
    return false;
  }
  return true;
}

/** OpenAlex : works paginées par cursor, abstracts reconstruits. */
function reconstituerAbstract(inv) {
  if (!inv) return "";
  const positions = [];
  for (const mot of Object.keys(inv)) for (const p of inv[mot]) positions[p] = mot;
  return positions.join(" ");
}
const TERMES_OPENALEX = ["machine learning", "climate change", "public health", "microeconomics", "cognitive science", "crop yield", "syntax", "polymer", "quantum", "civil law", "nutrition", "astronomy", "education policy", "neural network", "water resources", "genomics", "robotics", "urban planning", "linguistics", "pharmacology"];
async function openalexRecherche() {
  let terme = curseurs["openalex-terme-index"] ?? 0;
  const cursor = curseurs["openalex-cursor"] ?? "*";
  const mot = TERMES_OPENALEX[terme % TERMES_OPENALEX.length];
  const brut = await httpGet(
    `https://api.openalex.org/works?search=${encodeURIComponent(mot)}&per-page=200&cursor=${encodeURIComponent(cursor)}` +
    `&select=title,abstract_inverted_index,doi,primary_topic&mailto=gen3ia-agent@example.org`,
  );
  if (!brut) return false;
  let json;
  try { json = JSON.parse(brut); } catch { return false; }
  const works = json.results ?? [];
  for (const w of works) {
    const titre = w.title || "";
    const resume = reconstituerAbstract(w.abstract_inverted_index);
    const texte = `${titre}. ${resume}`;
    if (texte.length < 350 || !titre) continue;
    accepterEtStocker({ titre: titre.slice(0, 220), url: w.doi || "https://openalex.org", texte, domaine: (w.primary_topic?.field?.display_name || mot).toLowerCase(), source: "openalex" });
  }
  const suivant = json.meta?.next_cursor;
  curseurs["openalex-cursor"] = suivant || "*";
  if (!suivant || works.length < 50) {
    curseurs["openalex-terme-index"] = terme + 1;
    curseurs["openalex-cursor"] = "*";
    return false;
  }
  return true;
}

/** OpenLibrary : métadonnées de livres paginées. */
const TERMES_OPENLIB = ["algorithm", "thermodynamics", "agriculture", "philosophy", "linguistics", "economics", "anatomy", "astronomy", "chemistry", "history"];
async function openlibraryRecherche() {
  let terme = curseurs["openlib-terme-index"] ?? 0;
  let offset = curseurs["openlib-offset"] ?? 0;
  const mot = TERMES_OPENLIB[terme % TERMES_OPENLIB.length];
  const brut = await httpGet(
    `https://openlibrary.org/search.json?q=${encodeURIComponent(mot)}&limit=200&offset=${offset}&fields=title,subtitle,first_sentence,subject,first_publish_year`,
  );
  if (!brut) return false;
  let json;
  try { json = JSON.parse(brut); } catch { return false; }
  const docs = json.docs ?? [];
  for (const d of docs) {
    const phrase = Array.isArray(d.first_sentence) ? d.first_sentence[0] : d.first_sentence;
    if (!phrase || phrase.length < 200 || !d.title) continue;
    const texte = `${d.title}. ${phrase}`;
    accepterEtStocker({ titre: `${d.title}${d.subtitle ? ` — ${d.subtitle}` : ""}`.slice(0, 220), url: "https://openlibrary.org", texte, domaine: (d.subject?.[0] || mot).toLowerCase().slice(0, 40), source: "openlibrary" });
  }
  curseurs["openlib-offset"] = offset + 200;
  if (docs.length < 100) {
    curseurs["openlib-offset"] = 0;
    curseurs["openlib-terme-index"] = terme + 1;
    return false;
  }
  return true;
}

/** Wikisource FR : défilement des textes littéraires réels. */
const CAT_WIKISOURCE = ["Catégorie:Textes", "Catégorie:Romans", "Catégorie:Essais", "Catégorie:Poésie"];
async function wikisourceCategorie() {
  let index = curseurs["wikisource-cat-index"] ?? 0;
  const cat = CAT_WIKISOURCE[index % CAT_WIKISOURCE.length];
  const cle = `wikisource-${cat}`;
  const url =
    `https://fr.wikisource.org/w/api.php?action=query&format=json&generator=categorymembers&gcmtitle=${encodeURIComponent(cat)}` +
    `&gcmlimit=15&gcmtype=page&prop=extracts&explaintext=1` +
    (curseurs[cle] ? `&gcmcontinue=${encodeURIComponent(curseurs[cle])}` : "");
  const brut = await httpGet(url);
  if (!brut) { curseurs[cle] = ""; curseurs["wikisource-cat-index"] = index + 1; return false; }
  let json;
  try { json = JSON.parse(brut); } catch { curseurs[cle] = ""; return false; }
  for (const page of Object.values(json.query?.pages ?? {})) {
    const texte = (page.extract || "").trim();
    if (texte.length < 350 || !page.title) continue;
    accepterEtStocker({ titre: page.title.slice(0, 220), url: `https://fr.wikisource.org/wiki/${encodeURIComponent(page.title.replaceAll(" ", "_"))}`, texte, domaine: "litterature", source: "wikisource" });
  }
  const suivant = json.continue?.gcmcontinue;
  if (!suivant) curseurs["wikisource-cat-index"] = index + 1;
  curseurs[cle] = suivant || "";
  return Boolean(suivant);
}

/** Gutenberg : textes complets réels → sections. */
const GUTENBERG = [
  ["https://www.gutenberg.org/cache/epub/1342/pg1342.txt", "Orgueil et préjugés"],
  ["https://www.gutenberg.org/cache/epub/84/pg84.txt", "Frankenstein"],
  ["https://www.gutenberg.org/cache/epub/11/pg11.txt", "Alice au pays des merveilles"],
  ["https://www.gutenberg.org/cache/epub/1661/pg1661.txt", "Sherlock Holmes"],
  ["https://www.gutenberg.org/cache/epub/174/pg174.txt", "Dorian Gray"],
  ["https://www.gutenberg.org/cache/epub/2600/pg2600.txt", "Guerre et Paix"],
  ["https://www.gutenberg.org/cache/epub/1232/pg1232.txt", "Le Prince"],
  ["https://www.gutenberg.org/cache/epub/2680/pg2680.txt", "Méditations"],
  ["https://www.gutenberg.org/cache/epub/3300/pg3300.txt", "Les pensées"],
  ["https://www.gutenberg.org/cache/epub/76/pg76.txt", "Huckleberry Finn"],
  ["https://www.gutenberg.org/cache/epub/345/pg345.txt", "Dracula"],
  ["https://www.gutenberg.org/cache/epub/1400/pg1400.txt", "Great Expectations"],
  ["https://www.gutenberg.org/cache/epub/2554/pg2554.txt", "Crime et Châtiment"],
  ["https://www.gutenberg.org/cache/epub/996/pg996.txt", "Don Quichotte"],
  ["https://www.gutenberg.org/cache/epub/43/pg43.txt", "Jekyll et Hyde"],
  ["https://www.gutenberg.org/cache/epub/219/pg219.txt", "Au cœur des ténèbres"],
];
async function gutenbergSections() {
  const index = curseurs["gutenberg-index"] ?? 0;
  const position = curseurs["gutenberg-pos"] ?? 0;
  if (index >= GUTENBERG.length) { curseurs["gutenberg-index"] = 0; curseurs["gutenberg-pos"] = 0; return false; }
  const [url, titre] = GUTENBERG[index];
  const brut = await httpGet(url, 30_000);
  if (!brut) { curseurs["gutenberg-index"] = index + 1; curseurs["gutenberg-pos"] = 0; return false; }
  const corps = brut.replace(/^[\s\S]*?\*\*\* START OF [\s\S]*?\*\*\*/, "").replace(/\*\*\* END OF [\s\S]*$/, "");
  const mots = corps.split(/\s+/);
  const MOTS = 1500;
  const depart = Math.min(position * MOTS, Math.max(0, mots.length - 400));
  if (depart + 400 >= mots.length) { curseurs["gutenberg-index"] = index + 1; curseurs["gutenberg-pos"] = 0; return false; }
  const section = mots.slice(depart, depart + MOTS).join(" ");
  accepterEtStocker({ titre: `${titre} — partie ${position + 1}`, url, texte: section, domaine: "litterature", source: "gutenberg" });
  curseurs["gutenberg-pos"] = position + 1;
  return true;
}

/* ------------------------ LANCEMENT ------------------------ */
console.info(`COLLECTE LONGUE DURÉE — ${CONFIG.dureeMs / 3600000} h — démarrage réel ${new Date().toISOString()}`);
const fournisseurs = [
  ["wikipedia-fr", () => wikipediaRoue("fr.wikipedia.org", CAT_FR, "fr")],
  ["wikipedia-en", () => wikipediaRoue("en.wikipedia.org", CAT_EN, "en")],
  ["wikipedia-random", () => wikipediaRandom("fr.wikipedia.org", "fr")],
  ["wikipedia-random-en", () => wikipediaRandom("en.wikipedia.org", "en")],
  ["wikisource", () => wikisourceCategorie()],
  ["arxiv", () => arxivCategorie()],
  ["crossref", () => crossrefRecherche()],
  ["openalex", () => openalexRecherche()],
  ["openlibrary", () => openlibraryRecherche()],
  ["gutenberg", () => gutenbergSections()],
];
const dernierLog = { t: 0 };
const minuteur = setInterval(() => {
  const ecoule = (Date.now() - etat.debut) / 1000;
  if (ecoule - dernierLog.t >= 120) {
    dernierLog.t = ecoule;
    console.info(`[t=${Math.round(ecoule / 60)} min] docs=${etat.documents} bruts=${etat.bruts} débit=${(etat.documents / Math.max(1, ecoule / 60)).toFixed(1)}/min disque=${disqueLibreGo().toFixed(1)}Go sources=${JSON.stringify(etat.parSource)}`);
  }
}, 30_000);
await Promise.all(fournisseurs.map(([nom, f]) => boucleFournisseur(nom, f)));
clearInterval(minuteur);
flush(true);
writeFileSync(FICHIER_PROGRESSION, JSON.stringify(curseurs), "utf8");
const dureeMin = Math.round((Date.now() - etat.debut) / 60000);
console.info(`COLLECTE TERMINÉE après ${dureeMin} min — documents uniques : ${etat.documents} (bruts ${etat.bruts}, erreurs ${etat.erreurs})`);
console.info(`par source : ${JSON.stringify(etat.parSource)}`);
console.info(`par domaine : ${JSON.stringify(etat.parDomaine)}`);
console.info(`débit moyen : ${(etat.documents / Math.max(1, dureeMin)).toFixed(1)} docs/min`);
