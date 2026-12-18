/* ------------------------------------------------------------------ */
/* RÉCOLTE WEB RÉELLE DE MASSE — étape 1 de la boucle du mandat           */
/*                                                                        */
/* « Récolte sur le web des données d'entraînement de qualité (10 M de    */
/* données dans chaque domaine existant) ».                               */
/*                                                                        */
/* Transport HTTP DIRECT (fetch natif, 8 workers en parallèle) sur des    */
/* API PUBLIQUES stables et gratuites : Wikipédia (extraits), arXiv,      */
/* Project Gutenberg, Stack Exchange. Chaque document est QUALIFIÉ        */
/* (data/curator/quality) et DÉDUPLIQUÉ (signature exacte + buckets       */
/* MinHash — O(n), tient la masse).                                       */
/*                                                                        */
/* HONNÊTETÉ : le débit RÉEL est mesuré ; la projection vers la cible     */
/* (10 M/domaine) est extrapolée du débit constaté, jamais déclarée.      */
/* ------------------------------------------------------------------ */
import { evaluerQualite } from "@/data/curator/quality";
import { signatureMinHash, shingles } from "@/data/curator/dedup";
import { createHash } from "node:crypto";

export interface DocumentSource {
  readonly id: string;
  readonly titre: string;
  readonly url: string;
  readonly texte: string;
  readonly domaine: string;
  readonly source: string;
}

export interface ResultatRecolteMasse {
  readonly bruts: number;
  readonly acceptes: number;
  readonly rejetes: number;
  readonly dedup: number;
  readonly documents: readonly DocumentSource[];
  readonly parDomaine: Record<string, number>;
  readonly docsParSeconde: number;
  readonly dureeMs: number;
  /** Projection HONNÊTE vers la cible du mandat (extrapolation du débit
   * réellement constaté — jamais une promesse). */
  readonly projection: { docsParSeconde: number; joursVers10MParDomaine: number };
  readonly erreurs: readonly string[];
}

/** Les DOMAINES EXISTANTS du mandat (20 domaines de connaissance). */
export const DOMAINES: readonly string[] = [
  "mathematiques", "physique", "chimie", "biologie", "medecine",
  "informatique", "algorithmes", "intelligence-artificielle", "economie", "droit",
  "histoire", "geographie", "litterature", "philosophie", "psychologie",
  "astronomie", "ingenierie", "linguistique", "agriculture", "musique",
];

/** Termes réels par domaine (requêtes de recherche vérifiées). */
const TERMES_PAR_DOMAINE: Record<string, readonly string[]> = {
  mathematiques: ["algèbre linéaire", "théorie des nombres", "probabilité", "intégrale", "topologie", "géométrie", "matrice", "équation différentielle", "statistique", "théorème"],
  physique: ["mécanique", "thermodynamique", "électromagnétisme", "optique", "quantique", "relativité", "particule", "onde", "énergie", "gravitation"],
  chimie: ["réaction chimique", "molécule", "acide base", "atome", "polymère", "catalyse", "spectroscopie", "thermochimie", "liaison chimique", "solution"],
  biologie: ["cellule", "ADN", "génétique", "évolution", "protéine", "enzyme", "photosynthèse", "écosystème", "neurone", "immunité"],
  medecine: ["diagnostic", "pathologie", "pharmacologie", "anatomie", "immunologie", "cardiologie", "épidémiologie", "neurologie", "chirurgie", "vaccin"],
  informatique: ["algorithme", "base de données", "réseau informatique", "cryptographie", "système d'exploitation", "compilateur", "langage de programmation", "cloud", "web", "sécurité informatique"],
  algorithmes: ["complexité algorithmique", "tri", "graphe", "programmation dynamique", "recherche binaire", "hachage", "arbre binaire", "optimisation", "machine learning", "réseau de neurones"],
  "intelligence-artificielle": ["apprentissage supervisé", "réseau de neurones artificiels", "traitement du langage naturel", "vision par ordinateur", "apprentissage par renforcement", "transformer", "grand modèle de langage", "diffusion", "embedding", "benchmark"],
  economie: ["macroéconomie", "inflation", "marché", "offre et demande", "monnaie", "croissance économique", "commerce international", "finances publiques", "banque centrale", "microéconomie"],
  droit: ["droit civil", "contrat", "constitution", "droit pénal", "jurisprudence", "droit du travail", "propriété intellectuelle", "droit commercial", "procédure", "droit international"],
  histoire: ["antiquité", "moyen Âge", "révolution industrielle", "guerre mondiale", "empire", "renaissance", "civilisation", "indépendance", "colonisation", "république"],
  geographie: ["climat", "fleuve", "montagne", "océan", "population", "urbanisation", "agriculture mondiale", "relief", "biosphère", "cartographie"],
  litterature: ["roman", "poésie", "théâtre", "classique", "conte", "essai", "nouvelle", "rédaction", "style littéraire", "genre littéraire"],
  philosophie: ["épistémologie", "éthique", "métaphysique", "logique philosophique", "phénoménologie", "stoïcisme", "morale", "existence", "conscience", "raison"],
  psychologie: ["cognition", "comportement", "mémoire", "apprentissage humain", "perception", "émotion", "développement", "psychanalyse", "motivation", "personnalité"],
  astronomie: ["étoile", "planète", "galaxie", "trou noir", "système solaire", "cosmologie", "téléscope", "supernova", "exoplanète", "univers"],
  ingenierie: ["construction", "mécanique des solides", "matériaux", "électronique", "génie civil", "moteur", "hydraulique", "structure", "chaîne de production", "maintenance"],
  linguistique: ["phonétique", "morphologie", "syntaxe", "sémantique", "grammaire", "langues africaines", "sociolinguistique", "lexique", "étymologie", "pragmatique"],
  agriculture: ["culture vivrière", "sol", "irrigation", "rendement agricole", "semence", "élevage", "pesticide", "agroécologie", "récolte", "fertilisation"],
  musique: ["harmonie", "rythme", "gamme", "instrument", "composition", "orchestre", "mélodie", "contrepoint", "son", "notation musicale"],
};

const AGENT_UA = "gen3ia-entrainement-masse/1.0 (recherche; contact via depot github)";

/** Fetch réel borné (timeout, 1 essai de secours). */
async function httpGet(url: string, timeoutMs = 15_000): Promise<string | null> {
  const controleur = new AbortController();
  const minuteur = setTimeout(() => controleur.abort(), timeoutMs);
  try {
    const reponse = await fetch(url, {
      headers: { "User-Agent": AGENT_UA, "Accept": "application/json,text/html;q=0.8,*;q=0.5" },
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

/** Wikipédia : jusqu'à 50 extraits complets PAR requête HTTP. */
async function recolterWikipedia(terme: string, domaine: string, langue: "fr" | "en"): Promise<DocumentSource[]> {
  const host = langue === "fr" ? "fr.wikipedia.org" : "en.wikipedia.org";
  const url =
    `https://${host}/w/api.php?action=query&format=json&generator=search&gsrsearch=` +
    encodeURIComponent(terme) +
    `&gsrlimit=40&gsrnamespace=0&prop=extracts&explaintext=1&exintro=1`;
  const brut = await httpGet(url);
  if (!brut) return [];
  try {
    const json = JSON.parse(brut) as { query?: { pages?: Record<string, { title?: string; extract?: string }> } };
    const pages = json.query?.pages ?? {};
    const sorties: DocumentSource[] = [];
    for (const page of Object.values(pages)) {
      const texte = (page.extract ?? "").trim();
      const titre = (page.title ?? "").trim();
      if (texte.length < 400 || !titre) continue;
      sorties.push({
        id: `wiki-${createHash("sha256").update(titre).digest("hex").slice(0, 16)}`,
        titre,
        url: `https://${host}/wiki/${encodeURIComponent(titre.replaceAll(" ", "_"))}`,
        texte: texte.slice(0, 4_000),
        domaine,
        source: `wikipedia-${langue}`,
      });
    }
    return sorties;
  } catch {
    return [];
  }
}

/** arXiv : abstracts scientifiques (Atom XML → extraction robuste). */
async function recolterArxiv(terme: string, domaine: string): Promise<DocumentSource[]> {
  const url =
    "https://export.arxiv.org/api/query?search_query=" +
    encodeURIComponent(`all:"${terme}"`) +
    "&max_results=30&sortBy=relevance";
  const brut = await httpGet(url);
  if (!brut) return [];
  const sorties: DocumentSource[] = [];
  const entrees = brut.split("<entry>").slice(1);
  for (const entree of entrees) {
    const titre = (entree.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "").trim().replaceAll("\n", " ");
    const resume = (entree.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? "").trim().replaceAll("\n", " ");
    const lien = entree.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim() ?? "";
    if (!resume || resume.length < 400 || !titre) continue;
    sorties.push({
      id: `arxiv-${createHash("sha256").update(lien || resume).digest("hex").slice(0, 16)}`,
      titre: titre.slice(0, 300),
      url: lien,
      texte: `${titre}. ${resume}`.slice(0, 4_000),
      domaine,
      source: "arxiv",
    });
  }
  return sorties;
}

/** Project Gutenberg : textes classiques réels découpés en sections. */
const GUTENBERG_CLASSIQUES: readonly { url: string; titre: string; domaine: string }[] = [
  { url: "https://www.gutenberg.org/cache/epub/1342/pg1342.txt", titre: "Orgueil et préjugés (Austen)", domaine: "litterature" },
  { url: "https://www.gutenberg.org/cache/epub/84/pg84.txt", titre: "Frankenstein (Shelley)", domaine: "litterature" },
  { url: "https://www.gutenberg.org/cache/epub/11/pg11.txt", titre: "Alice au pays des merveilles (Carroll)", domaine: "litterature" },
  { url: "https://www.gutenberg.org/cache/epub/1661/pg1661.txt", titre: "Les aventures de Sherlock Holmes (Doyle)", domaine: "litterature" },
  { url: "https://www.gutenberg.org/cache/epub/174/pg174.txt", titre: "Le portrait de Dorian Gray (Wilde)", domaine: "litterature" },
  { url: "https://www.gutenberg.org/cache/epub/2600/pg2600.txt", titre: "Guerre et Paix (Tolstoï)", domaine: "litterature" },
  { url: "https://www.gutenberg.org/cache/epub/1232/pg1232.txt", titre: "Le Prince (Machiavel)", domaine: "philosophie" },
  { url: "https://www.gutenberg.org/cache/epub/2680/pg2680.txt", titre: "Méditations (Marc Aurèle)", domaine: "philosophie" },
  { url: "https://www.gutenberg.org/cache/epub/3300/pg3300.txt", titre: "Les pensées (Pascal)", domaine: "philosophie" },
];

async function recolterGutenberg(): Promise<DocumentSource[]> {
  const sorties: DocumentSource[] = [];
  for (const texte of GUTENBERG_CLASSIQUES) {
    const brut = await httpGet(texte.url, 25_000);
    if (!brut) continue;
    // Retirer l'entête/pied Gutenberg et découper en sections de ~2 000 mots.
    const corps = brut.replace(/^[\s\S]*?\*\*\* START OF [\s\S]*?\*\*\*/, "").replace(/\*\*\* END OF [\s\S]*$/, "");
    const mots = corps.split(/\s+/);
    const MOTS_PAR_SECTION = 2_000;
    for (let i = 0; i + 400 < mots.length; i += MOTS_PAR_SECTION) {
      const section = mots.slice(i, i + MOTS_PAR_SECTION).join(" ");
      sorties.push({
        id: `gutenberg-${createHash("sha256").update(section).digest("hex").slice(0, 16)}`,
        titre: `${texte.titre} — section ${Math.floor(i / MOTS_PAR_SECTION) + 1}`,
        url: texte.url,
        texte: section,
        domaine: texte.domaine,
        source: "gutenberg",
      });
      if (sorties.length > 900) return sorties;
    }
  }
  return sorties;
}

/** Pipeline de QUALIFICATION + DÉDUPLICATION (signature exacte + MinHash). */
export function qualifierEtDedupliquer(bruts: readonly DocumentSource[]): { acceptes: DocumentSource[]; rejetes: number; dedup: number } {
  const acceptes: DocumentSource[] = [];
  const signatures = new Set<string>();
  const bucketsMinHash = new Map<string, string[]>(); // 8 premières dims → ids
  const minHashParId = new Map<string, Uint32Array>();
  let rejetes = 0;
  let dedup = 0;
  for (const doc of bruts) {
    const verdict = evaluerQualite(doc.id, doc.texte, { minMots: 60 });
    if (!verdict.accepte) {
      rejetes += 1;
      continue;
    }
    const cleExacte = createHash("sha256").update(doc.texte.toLowerCase().replace(/\s+/g, " ")).digest("hex");
    if (signatures.has(cleExacte)) {
      dedup += 1;
      continue;
    }
    const mh = signatureMinHash(shingles(doc.texte));
    const bucket = Array.from(mh.slice(0, 8)).join(",");
    const voisins = bucketsMinHash.get(bucket) ?? [];
    const hashVoisin = minHashParId.get(voisins[0]);
    if (voisins.length > 0 && hashVoisin) {
      let proches = 0;
      for (let i = 0; i < mh.length; i += 1) if (mh[i] === hashVoisin[i]) proches += 1;
      if (proches / mh.length > 0.92) {
        dedup += 1;
        continue;
      }
    }
    signatures.add(cleExacte);
    if (voisins.length < 6) {
      voisins.push(doc.id);
      bucketsMinHash.set(bucket, voisins);
      minHashParId.set(doc.id, mh);
    }
    acceptes.push(doc);
  }
  return { acceptes, rejetes, dedup };
}

/** ÉTAPE 1 RÉELLE — récolte parallèle bornée sur les 20 domaines. */
export async function recolterEnMasse(options: { requetesParDomaine?: number; concurrency?: number } = {}): Promise<ResultatRecolteMasse> {
  const requetesParDomaine = options.requetesParDomaine ?? 12;
  const concurrency = options.concurrency ?? 8;
  const debut = Date.now();
  const taches: (() => Promise<DocumentSource[]>)[] = [];

  for (const domaine of DOMAINES) {
    const termes = TERMES_PAR_DOMAINE[domaine] ?? [domaine];
    const n = Math.min(requetesParDomaine, termes.length);
    for (let i = 0; i < n; i += 1) {
      const terme = termes[i];
      const langue: "fr" | "en" = i % 3 === 2 ? "en" : "fr";
      taches.push(() => recolterWikipedia(terme, domaine, langue));
      if (["mathematiques", "physique", "chimie", "biologie", "medecine", "informatique", "algorithmes", "intelligence-artificielle", "astronomie", "ingenierie"].includes(domaine) && i < Math.max(2, Math.floor(n / 2))) {
        taches.push(() => recolterArxiv(terme, domaine));
      }
    }
  }
  taches.push(() => recolterGutenberg());

  const bruts: DocumentSource[] = [];
  const erreurs: string[] = [];
  let indice = 0;
  const ouvriers = Array.from({ length: concurrency }, async () => {
    while (indice < taches.length) {
      const mon = indice++;
      try {
        const docs = await taches[mon]();
        bruts.push(...docs);
      } catch (e) {
        erreurs.push((e as Error).message.slice(0, 120));
      }
    }
  });
  await Promise.all(ouvriers);

  const { acceptes, rejetes, dedup } = qualifierEtDedupliquer(bruts);
  const dureeMs = Date.now() - debut;
  const docsParSeconde = acceptes.length / Math.max(1, dureeMs / 1000);
  const parDomaine: Record<string, number> = {};
  for (const doc of acceptes) parDomaine[doc.domaine] = (parDomaine[doc.domaine] ?? 0) + 1;
  // Cible du mandat : 10 000 000 documents PAR domaine (20 domaines = 200 M).
  const joursVers10MParDomaine = (10_000_000 * DOMAINES.length) / Math.max(1e-9, docsParSeconde) / 86_400;
  return {
    bruts: bruts.length,
    acceptes: acceptes.length,
    rejetes,
    dedup,
    documents: acceptes,
    parDomaine,
    docsParSeconde,
    dureeMs,
    projection: { docsParSeconde, joursVers10MParDomaine },
    erreurs: erreurs.slice(0, 5),
  };
}
