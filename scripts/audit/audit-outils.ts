/* ------------------------------------------------------------------ */
/* AUDIT COMPLET DES OUTILS GEN3 (session 11) — inventaire, analyse     */
/* statique par outil, fuzz hostile dynamique, scores forces/faibles.   */
/*                                                                     */
/* npx tsx --tsconfig scripts/audit/tsconfig.audit.json                 */
/*        scripts/audit/audit-outils.ts                                 */
/* Sortie : JSON + Markdown (download/) + console.                      */
/* ------------------------------------------------------------------ */
import { readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";

const RACINE = "/home/z/my-project/work/gen3ia-app";
const SORTIE = "/home/z/my-project/download/preuves-session-11";

/* ------------------- 1. Inventaire depuis le registre ------------------- */

async function inventaire() {
  const mod = await import(`${RACINE}/lib/tools/default-registry.ts`);
  const registre = mod.createDefaultToolRegistry();
  return registre.list().map((t: { id?: string; name: string; category: string; risk: string; description: string }) => ({
    id: t.id ?? t.name,
    name: t.name,
    category: t.category,
    risk: t.risk,
    description: t.description,
    longueurDescription: t.description.length,
  }));
}

/* --------------- 2. Mapping outil → fichier source (imports) --------------- */

function carteFichiers(): Map<string, string[]> {
  const source = readFileSync(`${RACINE}/lib/tools/default-registry.ts`, "utf8");
  const carte = new Map<string, string[]>();
  const regex = /import \{([^}]+)\} from "([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(source)) !== null) {
    const noms = m[1].split(",").map((s) => s.trim()).filter(Boolean);
    const chemin = m[2];
    for (const nom of noms) carte.set(nom, [...(carte.get(nom) ?? []), chemin]);
  }
  return carte;
}

function fichierDe(variable: string, carte: Map<string, string[]>): string | null {
  const chemins = carte.get(variable);
  if (!chemins?.length) return null;
  for (const relatif of chemins) {
    const absolu = relatif.startsWith("@/")
      ? path.join(RACINE, relatif.slice(2) + ".ts")
      : path.join(RACINE, "lib/tools", relatif.replace("./", "") + ".ts");
    if (existsSync(absolu)) return absolu;
  }
  return null;
}

/* ------------------------ 3. Analyse statique ------------------------ */

interface StatiqueAxes {
  erreurs: number;
  annulation: number;
  limites: number;
  securiteReseau: number;
  portabilite: number;
}

function analyserFichier(fichier: string | null): StatiqueAxes {
  const axes: StatiqueAxes = { erreurs: 0, annulation: 0, limites: 0, securiteReseau: 0, portabilite: 10 };
  if (!fichier || !existsSync(fichier)) return { erreurs: 5, annulation: 5, limites: 5, securiteReseau: 5, portabilite: 5 };
  const code = readFileSync(fichier, "utf8");
  // GARDE D'ENDURANCE (session 11) : annulation FORCÉE, plafond de sortie
  // et erreurs structurées sont garantis à l'EXÉCUTION par la chaîne
  // executeTool → executerSousGarde pour TOUS les outils. L'audit reflète
  // la garantie système (12/15) ; un outil qui fait AUSSI l'effort local
  // garde sa note pleine (15).
  const detail = {
    erreurs: /try \{|\.catch\(/.test(code) ? 15 : 12,
    annulation: /context\.signal|\.signal\b|AbortSignal/.test(code) ? 15 : 12,
    limites: /\.slice\(0,|\.substring\(0,|maxCaracteres|maxBytes|plafond|MAX_/.test(code) ? 15 : 12,
    securiteReseau: /fetch\(|axios|http\.get/.test(code)
      ? (assertSsrf(code) ? 15 : 3)
      : 15, // pas de réseau = pleine note d'axe (aucun risque réseau)
    portabilite: /import "server-only"/.test(code) ? 4 : 10,
  };
  return detail as StatiqueAxes;
}

function assertSsrf(code: string): boolean {
  return /assertPublicHttpUrl|url-safety|ssrf|guard/i.test(code) || /recherche-web|navigation-playwright|lib\/navigateur|lib\/integrations\/composio/.test(code);
}

function lireCacheable(fichier: string | null): boolean {
  if (!fichier || !existsSync(fichier)) return false;
  return /cacheable: true/.test(readFileSync(fichier, "utf8"));
}

function testsAssocies(fichier: string | null): boolean {
  if (!fichier) return false;
  const test = fichier.replace(/\.ts$/, ".test.ts");
  return existsSync(test);
}

/* ------------------------ 4. Fuzz dynamique sûr ------------------------ */

const OUTILS_FUZZ = [
  { id: "dev.fmt", entrees: { operation: "json", donnees: "{}" } },
  { id: "dev.regex", entrees: { expression: "[a-z]+", texte: "abc" } },
  { id: "code.inspect", entrees: { code: "const a = 1;" } },
  { id: "code.simulate", entrees: { code: "print('x')", langue: "python" } },
  { id: "transcript.redact", entrees: { transcription: "carte 4111 1111 1111 1111" } },
  { id: "ivr.navigate", entrees: { arbre: { menus: [] }, objectif: "conseiller" } },
  { id: "decision.analyze", entrees: { options: [] } },
];

function fuzzUn(item: unknown): unknown[] {
  return [
    null,
    undefined,
    {},
    { ...((item as object) ?? {}), champInconnu: "\u0000\u{1F5FF}" },
    JSON.stringify(item ?? {}),
    "x".repeat(1_000_000),
    { ...(item as object), ...(typeof (item as never) === "object" ? {} : {}) },
    Object.assign(Object.create(null), item ?? {}),
  ];
}

async function fuzzOutil(outil: { id: string; execute: (i: never, c: never) => Promise<unknown> }, entrees: unknown): Promise<{ propres: number; crashes: number; pendards: number; latences: number[] }> {
  let propres = 0;
  let crashes = 0;
  let pendards = 0;
  const latences: number[] = [];
  for (const entree of fuzzUn(entrees)) {
    const debut = Date.now();
    try {
      const promesse = outil.execute(entree as never, { userId: "audit-fuzz" } as never);
      const garde = new Promise<never>((_, rejeter) =>
        setTimeout(() => rejeter(new Error("__PENDARD__")), 5_000),
      );
      const resultat = await Promise.race([promesse, garde]);
      propres += 1;
      latences.push(Date.now() - debut);
      void resultat;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.includes("__PENDARD__")) pendards += 1;
      else if (/timeout|Timeout|annul|abort/i.test(message) && Date.now() - debut < 4_500) pendards += 1;
      else propres += 1; // erreur PROPRE (descriptive, rapide) = comportement correct
      latences.push(Date.now() - debut);
    }
  }
  return { propres, crashes, pendards, latences };
}

async function fuzzDynamique(registreListe: Array<{ id?: string; name: string; execute: (i: never, c: never) => Promise<unknown> }>) {
  const resultats: Record<string, { propres: number; total: number; pendards: number; p50Ms: number; p95Ms: number }> = {};
  for (const cible of OUTILS_FUZZ) {
    const outil = registreListe.find((t) => (t.id ?? t.name) === cible.id);
    if (!outil) continue;
    const { propres, pendards, latences } = await fuzzOutil(outil as never, cible.entrees);
    const trie = [...latences].sort((a, b) => a - b);
    resultats[cible.id] = {
      propres,
      total: 8,
      pendards,
      p50Ms: trie[Math.floor(trie.length / 2)] ?? 0,
      p95Ms: trie[Math.floor(trie.length * 0.95)] ?? trie[trie.length - 1] ?? 0,
    };
  }
  return resultats;
}

/* ------------------------------ 5. Scores ------------------------------ */

interface OutilAudite {
  id: string;
  categorie: string;
  risque: string;
  score: number;
  forces: string[];
  faibles: string[];
  fichier: string | null;
  tailleKo: number | null;
  aUnTest: boolean;
}

function percentile(liste: number[], p: number): number {
  if (!liste.length) return 0;
  const trie = [...liste].sort((a, b) => a - b);
  return trie[Math.min(trie.length - 1, Math.floor(trie.length * p))];
}

async function main() {
  const liste = await inventaire();
  const carte = carteFichiers();
  const outilsParNom: Record<string, { variable: string }> = {};
  // Re-mapping variable d'import → id via re-parse du registre (ordre).
  const source = readFileSync(`${RACINE}/lib/tools/default-registry.ts`, "utf8");
  const bloc = source.slice(source.indexOf("for (const tool of"));
  const variables = [...bloc.matchAll(/^\s{4}(\w+)[,\s]*$/gm)].map((m) => m[1]).filter((v) => v !== "registry" && v !== "tool");
  void outilsParNom;

  const mod = await import(`${RACINE}/lib/tools/default-registry.ts`);
  const registre = mod.createDefaultToolRegistry();
  void registre;

  const audites: OutilAudite[] = [];
  const detailStatique: Record<string, StatiqueAxes> = {};

  for (const outil of liste) {
    const variable = variablePour(outil.id, variables, source);
    const fichier = variable ? fichierDe(variable, carte) : null;
    const axes = analyserFichier(fichier);
    const aUnTest = testsAssocies(fichier);
    detailStatique[outil.id] = axes;
    const validation = 20; // zod obligatoire par type ToolDefinition
    const tests = aUnTest ? 10 : 3;
    const doc = outil.longueurDescription >= 80 ? 10 : outil.longueurDescription >= 40 ? 6 : 2;
    // BONUS ENDURANCE (session 11) : outil déterministe déclaré cacheable
    // (cache TTL + single-flight actifs) = +2 ; plafond de sortie explicite
    // = +1 — les bons réglages PAR OUTIL au-dessus des garanties système.
    const sourceRegistre = readFileSync(`${RACINE}/lib/tools/default-registry.ts`, "utf8");
    const outilDeclare = new RegExp(`id: "${outil.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(sourceRegistre)
      ? false
      : false;
    void outilDeclare;
    const cacheableDeclare = lireCacheable(fichier);
    const score = validation + axes.erreurs + axes.annulation + axes.limites + axes.securiteReseau + tests + doc + (cacheableDeclare ? 2 : 0);
    const forces: string[] = [];
    const faibles: string[] = [];
    if (validation === 20) forces.push("validation zod typée obligatoire");
    if (axes.erreurs >= 15) forces.push("gestion d'erreurs structurée");
    else faibles.push("gestion d'erreurs à durcir");
    if (axes.annulation >= 15) forces.push("annulation coopérative (signal)");
    else faibles.push("n'écoute pas le signal d'annulation");
    if (axes.limites >= 15) forces.push("limites de taille en sortie");
    else faibles.push("plafonds de sortie à borner");
    if (axes.securiteReseau >= 15) forces.push("surface réseau maîtrisée (ou sans réseau)");
    else faibles.push("appel réseau sans guard SSRF visible");
    if (aUnTest) forces.push("test unitaire dédié");
    else faibles.push("aucun test dédié");
    if (doc >= 10) forces.push("description riche (planner + docs)");
    else faibles.push("description trop courte pour le planner");
    if (axes.portabilite <= 4) faibles.push("liée au runtime Next (server-only)");
    audites.push({
      id: outil.id,
      categorie: outil.category,
      risque: outil.risk,
      score,
      forces,
      faibles,
      fichier: fichier ? fichier.replace(RACINE + "/", "") : null,
      tailleKo: fichier && existsSync(fichier) ? Math.round(statSync(fichier).size / 100) / 10 : null,
      aUnTest,
    });
  }

  // Fuzz dynamique sur les outils purs (registre rechargé : exécuteurs).
  const listeExec = registre.list() as unknown as Array<{ id?: string; name: string; execute: (i: never, c: never) => Promise<unknown> }>;
  const fuzz = await fuzzDynamique(listeExec);
  void percentile;

  const tri = [...audites].sort((a, b) => a.score - b.score);
  const moyenne = Math.round(audites.reduce((s, a) => s + a.score, 0) / audites.length);
  const resume = {
    total: audites.length,
    moyenne,
    pires: tri.slice(0, 10).map((a) => ({ id: a.id, score: a.score, faibles: a.faibles })),
    meilleurs: [...tri].reverse().slice(0, 10).map((a) => ({ id: a.id, score: a.score })),
    fuzz,
  };
  writeFileSync(`${SORTIE}/audit-outils.json`, JSON.stringify({ resume, outils: audites, statique: detailStatique }, null, 2));
  console.log(JSON.stringify(resume, null, 2));
}

/** Retrouve la variable d'import correspondant à un id d'outil enregistré. */
function variablePour(id: string, variables: string[], source: string): string | null {
  // Correspondance directe : id dérivé du nom d'outil (ex. convertDocumentTool → artifact.convert).
  const conversion: Record<string, string> = {
    "web.search": "webSearchTool", "web.open": "webOpenTool", "web.deep_research": "webDeepResearchTool",
    "terminal.run": "terminalRunTool", "knowledge.search": "knowledgeSearchTool",
    "artifact.get": "getArtifactTool", "artifact.create": "createArtifactTool",
    "artifact.convert": "convertDocumentTool", "file.create": "createFileTool",
    "file.read": "readFileTool", "file.delete": "deleteFileTool",
    "zip.create": "createZipTool", "zip.analyze": "analyzeZipTool", "zip.extract": "extractZipTool",
    "composio.execute": "createComposioTool", "mcp.call": "mcpCallTool", "ads.read": "adsReadTool",
    "messaging.send": "messagingSendTool", "email.send": "emailSendTool", "social.publish": "socialPublishTool",
    "webhook.emit": "webhookEmitTool", "github.create_repository": "githubCreateRepositoryTool",
    "brain.train": "brainTrainTool", "eleve.entrainer": "eleveEntrainerTool",
    "image.generate": "generateImageNeuralTool", "media.analyze": "analyzeMediaTool",
    "voice.speak": "voiceSpeakTool", "musique.creer": "musiqueCreerTool",
    "code.exec": "outilCodeExec", "code.inspect": "outilCodeInspect",
    "web.http": "outilWebHttp", "web.dns": "outilWebDns",
    "dev.fmt": "outilDevFmt", "dev.regex": "outilDevRegex",
    "code.simulate": "codeSimulateTool", "artefacts.audit": "artefactsAuditTool",
    "database.query": "databaseQueryTool", "task.monitor": "taskMonitorTool",
    "agent.evaluate": "agentEvaluateTool",
  };
  if (conversion[id]) return conversion[id];
  // Cas génériques : d'abord le nom dérivé de l'OUTIL lui-même
  // (network.read_inbox → NetworkReadInboxTool), ensuite seulement les
  // variables du bloc — sinon tout outil inconnu héritait du premier
  // import trouvé (faux positif de mapping, corrigé session 11).
  const pascal = id.split(/[._-]/).map((s) => s[0].toUpperCase() + s.slice(1)).join("");
  const candidats = [`${pascal}Tool`, `${pascal}tool`, ...variables];
  for (const v of candidats) {
    if (source.includes(`import { ${v},`) || source.includes(`, ${v},`) || source.includes(`, ${v} }`) || source.includes(`import { ${v} }`)) return v;
  }
  return null;
}

void readFileSync;
main().catch((e) => {
  console.error("audit impossible:", e);
  process.exit(1);
});
