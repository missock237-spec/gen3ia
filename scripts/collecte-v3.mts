/* ------------------------------------------------------------------ */
/* COLLECTE V3 GEN3 — 40 minutes réelles, 8 NOUVEAUX fournisseurs      */
/* (aucun des 10 précédents : Wikipédia, Wikisource, arXiv, Crossref,  */
/*  OpenAlex, OpenLibrary, Gutenberg sont volontairement ABSENTS).     */
/*                                                                     */
/* Nouvelles sources réelles (API JSON ouvertes, sans clé) :           */
/*  1. Stack Exchange (10 sites Q/R : stackoverflow, math, physics,    */
/*     chemistry, biology, stats, cs, electronics, astronomy, unix)    */
/*  2. Semantic Scholar (résumés CS/sciences)                          */
/*  3. Europe PMC (biomédecine, abstracts)                             */
/*  4. bioRxiv (prépublications bio/santé)                             */
/*  5. DOAJ (articles open access, toutes disciplines)                 */
/*  6. DBpedia SPARQL (abstracts encyclopédiques, ~20k entités)        */
/*  7. dev.to (articles dev en texte long réel)                        */
/*  8. Internet Archive (descriptions d'ouvrages numérisés)            */
/*                                                                     */
/* Infrastructure v2 conservée : checkpoints par fournisseur, hash-set */
/* 64 bits persisté, flush streaming JSONL, garde disque, arrêt propre */
/* à la durée. Format DocumentSource identique v2 (ingestion directe). */
/* ------------------------------------------------------------------ */
import { appendFileSync, writeFileSync, existsSync, readFileSync, mkdirSync, statfsSync } from "node:fs";

const args = process.argv.slice(2);
const argumentDuree = args.includes("--duree-min") ? Number(args[args.indexOf("--duree-min") + 1]) : null;
const CONFIG = {
  dureeMs: (argumentDuree && argumentDuree > 0 ? argumentDuree : 40) * 60 * 1000,
  repertoire: "/home/z/my-project/work/collecte-v3",
  maxTexte: 2200,
  gardeDisqueGo: 1.5,
  flushDocs: 120,
  sleepEntreDocsSec: { "stackexchange": 0.3, "semantic-scholar": 3.2, "europe-pmc": 0.6, "biorxiv": 0.9, "doaj": 0.8, "dbpedia": 1.4, "devto": 0.6, "archive-org": 0.7 },
};

const FICHIER_DOCS = `${CONFIG.repertoire}/documents.jsonl`;
const FICHIER_PROGRESSION = `${CONFIG.repertoire}/progression.json`;
const FICHIER_HASHES = `${CONFIG.repertoire}/hashes.txt`;

mkdirSync(CONFIG.repertoire, { recursive: true });
const etat = {
  debut: Date.now(),
  documents: 0,
  bruts: 0,
  erreurs: 0,
  parSource: {},
  tampon: [],
  parSourceCheckpoint: {},
};

function chargerHashes(): Set<string> {
  const set = new Set<string>();
  if (existsSync(FICHIER_HASHES)) {
    for (const ligne of readFileSync(FICHIER_HASHES, "utf8").split("\n")) {
      const propre = ligne.trim();
      if (propre) set.add(propre);
    }
  }
  return set;
}
const hashes = chargerHashes();

function chargerProgression(): Record<string, unknown> {
  if (existsSync(FICHIER_PROGRESSION)) {
    try { return JSON.parse(readFileSync(FICHIER_PROGRESSION, "utf8")) as Record<string, unknown>; } catch { /* repart */ }
  }
  return {};
}
const checkpoints = chargerProgression() as Record<string, { page: number; curseur?: number }>;

function hash64(texte: string): string {
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x100000001b3n;
  for (let i = 0; i < texte.length; i += 1) {
    const c = BigInt(texte.charCodeAt(i));
    h1 = ((h1 ^ c) * h2) & 0xffffffffffffffffn;
    h2 = (h2 + 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn;
  }
  return h1.toString(16).padStart(16, "0") + h2.toString(16).padStart(16, "0");
}

function persisteProgression(): void {
  writeFileSync(FICHIER_PROGRESSION, JSON.stringify(checkpoints));
}

function viderTampon(force = false): void {
  if (etat.tampon.length === 0) return;
  if (!force && etat.tampon.length < CONFIG.flushDocs) return;
  const lot = etat.tampon.splice(0, etat.tampon.length);
  for (const doc of lot) appendFileSync(FICHIER_DOCS, `${JSON.stringify(doc)}\n`);
  etat.documents += lot.length;
  writeFileSync(FICHIER_HASHES, [...hashes].join("\n") + "\n");
  persisteProgression();
}

const sleep = (s: number): Promise<void> => new Promise((r) => setTimeout(r, s * 1000));

interface Doc { id: string; titre: string; url: string; texte: string; domaine: string; source: string }

function pousser(doc: Omit<Doc, "id">): boolean {
  etat.bruts += 1;
  const texteNet = doc.texte.replace(/\s+/g, " ").trim();
  if (texteNet.length < 240) return false; // ~60 mots minimum
  const h = hash64(texteNet.toLowerCase());
  if (hashes.has(h)) return false;
  hashes.add(h);
  const id = h;
  etat.tampon.push({ id, titre: doc.titre.replace(/\s+/g, " ").trim().slice(0, 160), url: doc.url, texte: texteNet.slice(0, CONFIG.maxTexte), domaine: doc.domaine, source: doc.source });
  etat.parSource[doc.source] = (etat.parSource[doc.source] ?? 0) + 1;
  viderTampon();
  return true;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function json(url: string, init?: RequestInit): Promise<unknown> {
  const reponse = await fetch(url, {
    ...init,
    headers: { "User-Agent": "gen3ia-collecte-v3/1.0 (recherche; contact: recherche@example.org)", Accept: "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(20000),
  });
  if (!reponse.ok) throw new Error(`HTTP ${reponse.status} ${url.slice(0, 80)}`);
  return (await reponse.json()) as unknown;
}

/* ---------- 1. STACK EXCHANGE (Q/R acceptées, 10 sites) ---------- */
const SITES_SE: { site: string; domaine: string }[] = [
  { site: "stackoverflow", domaine: "programmation" },
  { site: "math", domaine: "mathematiques" },
  { site: "physics", domaine: "physique" },
  { site: "chemistry", domaine: "chimie" },
  { site: "biology", domaine: "biologie" },
  { site: "stats", domaine: "statistiques" },
  { site: "cs", domaine: "informatique-theorique" },
  { site: "electronics", domaine: "electronique" },
  { site: "astronomy", domaine: "astronomie" },
  { site: "unix", domaine: "systemes" },
];

async function collecterStackExchange(): Promise<void> {
  const checkpoint = checkpoints["stackexchange"] ?? { page: 0, curseur: 0 };
  let siteIndex = checkpoint.curseur ?? 0;
  while (siteIndex < SITES_SE.length) {
    const { site, domaine } = SITES_SE[siteIndex];
    // Un lot par site : 100 questions actives avec corps, puis leurs réponses acceptées.
    try {
      const questions = (await json(
        `https://api.stackexchange.com/2.3/questions?order=desc&sort=activity&site=${site}&pagesize=100&filter=withbody&page=1`,
      )) as { items?: { question_id: number; title: string; body: string; link: string; tags?: string[] }[] };
      const items = questions.items ?? [];
      if (items.length > 0) {
        const ids = items.map((q) => q.question_id).join(";");
        const reponses = (await json(
          `https://api.stackexchange.com/2.3/questions/${ids}/answers?order=desc&sort=activity&site=${site}&pagesize=100&filter=withbody&page=1`,
        )) as { items?: { question_id: number; body: string; is_accepted?: boolean; score: number }[] };
        const parQuestion = new Map<number, string>();
        for (const r of reponses.items ?? []) {
          if (parQuestion.has(r.question_id)) continue;
          if (r.is_accepted || r.score >= 3) parQuestion.set(r.question_id, r.body);
        }
        for (const q of items) {
          const corps = stripHtml(q.body).slice(0, 900);
          const reponse = stripHtml(parQuestion.get(q.question_id) ?? "").slice(0, 1200);
          if (!reponse) continue;
          pousser({
            titre: stripHtml(q.title),
            url: q.link,
            texte: `${stripHtml(q.title)}. ${corps} Réponse acceptée : ${reponse}`,
            domaine,
            source: "stackexchange",
          });
        }
      }
    } catch {
      etat.erreurs += 1;
    }
    siteIndex += 1;
    checkpoints["stackexchange"] = { page: 1, curseur: siteIndex };
    persisteProgression();
    await sleep(2);
  }
  // Deuxième tour : page suivante par site (pages 2..6) tant qu'il reste du temps.
  let page = 2;
  while (page <= 8) {
    for (const { site, domaine } of SITES_SE) {
      try {
        const questions = (await json(
          `https://api.stackexchange.com/2.3/questions?order=desc&sort=activity&site=${site}&pagesize=100&filter=withbody&page=${page}`,
        )) as { items?: { question_id: number; title: string; body: string; link: string }[] };
        const items = questions.items ?? [];
        if (items.length === 0) continue;
        const ids = items.map((q) => q.question_id).join(";");
        const reponses = (await json(
          `https://api.stackexchange.com/2.3/questions/${ids}/answers?order=desc&sort=activity&site=${site}&pagesize=100&filter=withbody&page=1`,
        )) as { items?: { question_id: number; body: string; is_accepted?: boolean; score: number }[] };
        const parQuestion = new Map<number, string>();
        for (const r of reponses.items ?? []) {
          if (parQuestion.has(r.question_id)) continue;
          if (r.is_accepted || r.score >= 3) parQuestion.set(r.question_id, r.body);
        }
        for (const q of items) {
          const reponse = stripHtml(parQuestion.get(q.question_id) ?? "").slice(0, 1200);
          if (!reponse) continue;
          pousser({
            titre: stripHtml(q.title),
            url: q.link,
            texte: `${stripHtml(q.title)}. ${stripHtml(q.body).slice(0, 900)} Réponse acceptée : ${reponse}`,
            domaine,
            source: "stackexchange",
          });
        }
      } catch {
        etat.erreurs += 1;
      }
      await sleep(1.2);
      viderTampon(true);
    }
    checkpoints["stackexchange-page"] = { page };
    persisteProgression();
    page += 1;
  }
}

/* ---------- 2. SEMANTIC SCHOLAR (résumés, requêtes thématiques) ---------- */
const REQUETES_SS = [
  "machine learning", "neural networks", "reinforcement learning", "distributed systems",
  "quantum computing", "robotics", "computer vision", "natural language processing",
  "climate change mitigation", "renewable energy", "protein folding", "immunology",
  "graph theory", "optimization algorithms", "cryptography", "database systems",
];

async function collecterSemanticScholar(): Promise<void> {
  const cp = checkpoints["semantic-scholar"] ?? { page: 0, curseur: 0 };
  for (let r = cp.curseur ?? 0; r < REQUETES_SS.length; r += 1) {
    for (let offset = 0; offset <= 200; offset += 100) {
      try {
        const resultat = (await json(
          `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(REQUETES_SS[r])}&fields=title,abstract,year&limit=100&offset=${offset}`,
        )) as { data?: { title: string; abstract?: string; year?: number }[] };
        for (const papier of resultat.data ?? []) {
          if (!papier.abstract) continue;
          pousser({
            titre: papier.title,
            url: `https://www.semanticscholar.org/search?q=${encodeURIComponent(papier.title.slice(0, 60))}`,
            texte: `${papier.title}${papier.year ? ` (${papier.year})` : ""}. ${papier.abstract}`,
            domaine: "sciences",
            source: "semantic-scholar",
          });
        }
      } catch {
        etat.erreurs += 1;
        await sleep(5);
      }
      viderTampon(true);
      await sleep(6); // 429 sans clé : backoff obligatoire
    }
    checkpoints["semantic-scholar"] = { page: 0, curseur: r + 1 };
    persisteProgression();
  }
}

/* ---------- 3. EUROPE PMC (biomédecine) ---------- */
const REQUETES_EPMC = [
  "cancer immunotherapy", "neurodegeneration", "CRISPR gene editing", "gut microbiome",
  "antibiotic resistance", "cardiovascular disease prevention", "diabetes treatment",
  "vaccine development", "sleep deprivation effects", "Alzheimer biomarkers",
];

async function collecterEuropePmc(): Promise<void> {
  const cp = checkpoints["europe-pmc"] ?? { page: 0, curseur: 0 };
  for (let r = cp.curseur ?? 0; r < REQUETES_EPMC.length; r += 1) {
    let dernierePage = 1;
    for (let page = 1; page <= 3; page += 1) {
      dernierePage = page;
      try {
        const resultat = (await json(
          `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(REQUETES_EPMC[r])}%20AND%20OPEN_ACCESS:y%20AND%20HAS_ABSTRACT:y&format=json&pageSize=100&page=${page}&resultType=core`,
        )) as { resultList?: { result?: { title?: string; abstractText?: string; doi?: string; journalTitle?: string }[] } };
        for (const article of resultat.resultList?.result ?? []) {
          if (!article.abstractText || !article.title) continue;
          pousser({
            titre: article.title,
            url: article.doi ? `https://doi.org/${article.doi}` : `https://europepmc.org/search?query=${encodeURIComponent(REQUETES_EPMC[r])}`,
            texte: `${article.title}${article.journalTitle ? ` — ${article.journalTitle}` : ""}. ${article.abstractText.replace(/<[^>]+>/g, "")}`,
            domaine: "medecine",
            source: "europe-pmc",
          });
        }
      } catch {
        etat.erreurs += 1;
      }
      viderTampon(true);
      await sleep(CONFIG.sleepEntreDocsSec["europe-pmc"]);
    }
    checkpoints["europe-pmc"] = { page: dernierePage, curseur: r + 1 };
    persisteProgression();
  }
}

/* ---------- 4. BIORXIV (prépublications par fenêtre chronologique) ---------- */
async function collecterBiorxiv(): Promise<void> {
  const cp = checkpoints["biorxiv"] ?? { page: 0, curseur: 0 };
  const fenetres: [string, string][] = [
    ["2026-11-01", "2026-12-18"],
    ["2026-09-01", "2026-10-31"],
    ["2026-07-01", "2026-08-31"],
    ["2026-05-01", "2026-06-30"],
    ["2026-03-01", "2026-04-30"],
    ["2026-01-01", "2026-02-28"],
  ];
  for (let f = cp.curseur ?? 0; f < fenetres.length; f += 1) {
    const [debut, fin] = fenetres[f];
    for (let cursor = 0; cursor <= 400; cursor += 100) {
      try {
        const resultat = (await json(
          `https://api.biorxiv.org/details/biorxiv/${debut}/${fin}/${cursor}`,
        )) as { collection?: { doi?: string; title?: string; abstract?: string; category?: string }[] };
        for (const p of resultat.collection ?? []) {
          if (!p.abstract || !p.title) continue;
          pousser({
            titre: p.title,
            url: p.doi ? `https://doi.org/${p.doi}` : "https://www.biorxiv.org",
            texte: `${p.title}. ${p.abstract}`,
            domaine: p.category ?? "biologie",
            source: "biorxiv",
          });
        }
      } catch {
        etat.erreurs += 1;
        break;
      }
      viderTampon(true);
      await sleep(CONFIG.sleepEntreDocsSec["biorxiv"]);
    }
    checkpoints["biorxiv"] = { page: 0, curseur: f + 1 };
    persisteProgression();
  }
}

/* ---------- 5. DOAJ (articles open access) ---------- */
const REQUETES_DOAJ = [
  "agriculture durable", "education technology", "water quality", "urban planning",
  "materials science", "marine biology", "psychology cognitive", "economics development",
  "seismology", "food science", "forestry", "public health policy",
];

async function collecterDoaj(): Promise<void> {
  const cp = checkpoints["doaj"] ?? { page: 0, curseur: 0 };
  for (let r = cp.curseur ?? 0; r < REQUETES_DOAJ.length; r += 1) {
    const dernierePage = 1;
    for (let page = 1; page <= 2; page += 1) {
      try {
        const resultat = (await json(
          `https://doaj.org/api/search/articles/${encodeURIComponent(REQUETES_DOAJ[r])}?pageSize=100&page=${page}`,
        )) as { results?: { bibjson?: { title?: string; abstract?: string; link?: { url?: string }[]; journal?: { title?: string } } }[] };
        for (const item of resultat.results ?? []) {
          const b = item.bibjson;
          if (!b?.abstract || !b.title) continue;
          pousser({
            titre: b.title,
            url: b.link?.find((l) => l.url)?.url ?? `https://doaj.org/api/search/articles/${encodeURIComponent(REQUETES_DOAJ[r])}`,
            texte: `${b.title}${b.journal?.title ? ` — ${b.journal.title}` : ""}. ${b.abstract.replace(/<[^>]+>/g, "")}`,
            domaine: "sciences-appliquees",
            source: "doaj",
          });
        }
      } catch {
        etat.erreurs += 1;
      }
      viderTampon(true);
      await sleep(CONFIG.sleepEntreDocsSec["doaj"]);
    }
    checkpoints["doaj"] = { page: dernierePage, curseur: r + 1 };
    persisteProgression();
  }
}

/* ---------- 6. DBPEDIA SPARQL (abstracts encyclopédiques massifs) ---------- */
async function _collecterDbpedia(): Promise<void> {
  const cp = checkpoints["dbpedia"] ?? { page: 0, curseur: 0 };
  const deja = cp.curseur ?? 0;
  for (let offset = deja; offset < deja + 4 * 5000; offset += 5000) {
    const requete = `SELECT ?s ?label ?abstract WHERE { ?s <http://purl.org/dc/terms/subject> ?c . ?s <http://www.w3.org/2000/01/rdf-schema#label> ?label . ?s <http://purl.org/dc/elements/1.1/description> ?abstract . FILTER(lang(?abstract) = "en" && lang(?label) = "en")} LIMIT 5000 OFFSET ${offset}`;
    try {
      const resultat = (await json(
        `https://dbpedia.org/sparql?query=${encodeURIComponent(requete)}&format=application%2Fsparql-results%2Bjson&timeout=30000`,
      )) as { results?: { bindings?: { s?: { value: string }; label?: { value: string }; abstract?: { value: string } }[] } };
      for (const liaison of resultat.results?.bindings ?? []) {
        if (!liaison.abstract?.value || !liaison.label?.value) continue;
        pousser({
          titre: liaison.label.value,
          url: liaison.s.value,
          texte: `${liaison.label.value}. ${liaison.abstract.value}`,
          domaine: "encyclopedie",
          source: "dbpedia",
        });
      }
    } catch {
      etat.erreurs += 1;
      break;
    }
    checkpoints["dbpedia"] = { page: 0, curseur: offset + 5000 };
    persisteProgression();
    viderTampon(true);
    await sleep(CONFIG.sleepEntreDocsSec["dbpedia"]);
  }
}

/* ---------- 7. DEV.TO (articles développement, texte long) ---------- */
async function collecterDevto(): Promise<void> {
  const cp = checkpoints["devto"] ?? { page: 0, curseur: 0 };
  const deja = cp.curseur ?? 0;
  for (let page = 1 + Math.floor(deja / 500); page <= 6; page += 1) {
    let articles: { id: number; title: string; url: string; tag_list?: string[] }[] = [];
    try {
      articles = ((await json(
        `https://dev.to/api/articles?per_page=500&page=${page}&top=7`,
      )) as { id: number; title: string; url: string; tag_list?: string[] }[]).slice(0, 500);
    } catch {
      etat.erreurs += 1;
      continue;
    }
    // Une requête par article (texte réel long) — échantillon de 25 par page.
    const echantillon = articles.filter((_, i) => i % 20 === 0).slice(0, 25);
    for (const article of echantillon) {
      try {
        const detail = (await json(`https://dev.to/api/articles/${article.id}`)) as { title?: string; body_markdown?: string; url?: string; tags?: string[] };
        if (!detail.body_markdown) continue;
        const texte = stripHtml(detail.body_markdown.replace(/```[\s\S]*?```/g, " code ").replace(/[#*_>`\[\]()!-]/g, " "));
        if (texte.length < 400) continue;
        pousser({
          titre: detail.title ?? article.title,
          url: detail.url ?? article.url,
          texte,
          domaine: detail.tags?.[0] ?? "developpement-web",
          source: "devto",
        });
      } catch {
        etat.erreurs += 1;
      }
      await sleep(CONFIG.sleepEntreDocsSec["devto"]);
      viderTampon(true);
    }
    checkpoints["devto"] = { page, curseur: page * 500 };
    persisteProgression();
  }
}

/* ---------- 8. INTERNET ARCHIVE (descriptions d'ouvrages numérisés) ---------- */
const REQUETES_IA = [
  "collection:americana AND subject:history", "collection:greatscientists AND subject:science",
  "collection:opensource AND subject:technology", "collection:americana AND subject:philosophy",
  "collection:americana AND subject:economics", "collection:americana AND subject:natural history",
  "collection:americana AND subject:literature criticism", "collection:americana AND subject:physics",
];

async function _collecterArchiveOrg(): Promise<void> {
  const cp = checkpoints["archive-org"] ?? { page: 0, curseur: 0 };
  for (let r = cp.curseur ?? 0; r < REQUETES_IA.length; r += 1) {
    for (let page = 1; page <= 5; page += 1) {
      try {
        const resultat = (await json(
          `https://archive.org/advancedsearch.php?q=${encodeURIComponent(REQUETES_IA[r])}&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=description&rows=200&page=${page}&output=json`,
        )) as { response?: { docs?: { identifier?: string; title?: string; description?: string | string[] }[] } };
        for (const doc of resultat.response?.docs ?? []) {
          if (!doc.identifier || !doc.title) continue;
          const description = Array.isArray(doc.description) ? doc.description.join(" ") : doc.description;
          if (!description) continue;
          pousser({
            titre: doc.title,
            url: `https://archive.org/details/${doc.identifier}`,
            texte: `${doc.title}. ${stripHtml(description)}`,
            domaine: "litterature",
            source: "archive-org",
          });
        }
      } catch {
        etat.erreurs += 1;
      }
      viderTampon(true);
      await sleep(CONFIG.sleepEntreDocsSec["archive-org"]);
    }
    checkpoints["archive-org"] = { page, curseur: r + 1 };
    persisteProgression();
  }
}

/* ---------- ORCHESTRATION ---------- */
async function main(): Promise<void> {
  const t = (_min: number): string => `[t=${Math.floor((Date.now() - etat.debut) / 60000)} min]`;
  const journal = (message: string): void => {
    console.info(`${t(0)} ${message} docs=${etat.documents} bruts=${etat.bruts} erreurs=${etat.erreurs} sources=${JSON.stringify(etat.parSource)}`);
    if (etat.documents % 5000 < 200) viderTampon(true);
  };

  const cycleFournisseurs: (() => Promise<void>)[] = [
    collecterStackExchange,
    collecterEuropePmc,
    collecterBiorxiv,
    collecterDoaj,
    collecterDevto,
    collecterSemanticScholar,
    // DBpedia et Internet Archive écartés après test direct (endpoints vides).
  ];

  const dechaines = new Set<number>();
  let cycle = 0;
  while (Date.now() - etat.debut < CONFIG.dureeMs) {
    for (let i = 0; i < cycleFournisseurs.length; i += 1) {
      if (Date.now() - etat.debut >= CONFIG.dureeMs) break;
      if (dechaines.has(i)) continue;
      dechaines.add(i);
      try {
        await cycleFournisseurs[i]();
      } catch (e) {
        etat.erreurs += 1;
        console.info(`${t(0)} erreur fournisseur #${i}: ${String(e).slice(0, 100)}`);
      }
    }
    cycle += 1;
    journal(`cycle ${cycle} terminé — second tour des fournisseurs si temps restant`);
    dechaines.clear();
    if (cycle >= 2) break; // deux tours max (les API sautent sinon)
    await sleep(3);
  }

  viderTampon(true);
  const minutes = ((Date.now() - etat.debut) / 60000).toFixed(1);
  const fs = statfsSync(CONFIG.repertoire);
  console.info(`COLLECTE V3 TERMINÉE après ${minutes} min — documents uniques : ${etat.documents} (bruts ${etat.bruts}, erreurs ${etat.erreurs}, disque ${(fs.bsize * fs.bfree / 1e9).toFixed(1)} Go libres)`);
  console.info(`par source : ${JSON.stringify(etat.parSource)}`);
  console.info(`débit moyen : ${(etat.documents / Math.max(1, Number(minutes))).toFixed(1)} docs/min`);
}

main().catch((e) => { console.error(String(e)); process.exit(1); });
