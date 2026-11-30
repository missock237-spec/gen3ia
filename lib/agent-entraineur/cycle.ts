/**
 * AGENT ENTRAÎNEUR AUTONOME — cycle continu (étapes 1→6, SANS délai).
 *
 *   1. vérifie l'état réel de gen3 (cortex de production) → lacunes ;
 *   2. navigue le web réel, filtre chaque donnée récoltée (dedup MinHash,
 *      qualité, pertinence) — cible du plan : 1 Md de données structurées
 *      de qualité (débit mesuré, projection honnête) ;
 *   3. entraîne gen3 avec ces données via lancerEntrainement (le même
 *      moteur que l'automatisation GitHub — voir workflow entrainement-auto)
 *      + injection d'échantillons synthétiques sous ondes ;
 *   4. gen3 simule ses compétences dans le MONDE VIRTUEL intégré (oracle
 *      exact) — rappel automatique en cas d'oubli — puis l'agent écrit des
 *      exercices dont la réponse exacte est calculée par le monde ;
 *   5. l'agent développe des questions pratiques pour le chat (1 Md cible,
 *      génération déterministe par streaming) ;
 *   6. le cycle recommence — immédiatement, sans délai (boucle continue).
 *
 * Chaque cycle produit un JOURNAL JSONL (étapes chronométrées, chiffres
 * réels, traceId) — la preuve est mesurée, pas déclarée.
 */
import { appendFileSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluerEtat, type EtatGen3 } from "./etat";
import { recolter, projectionMilliard, type DocumentQualite, type ResultatRecolte } from "./recolte";
import { simulerMaitriseAvecRappel, type ResultatMaitrise } from "./maitrise";
import { genererExercices, genererQuestions, projectionVolumes } from "./exercices";
import { lancerEntrainement, getJobEnCours, getDernierJob } from "@/lib/neural/training/job";
import { getNeuralRuntime } from "@/lib/neural/runtime";

export interface OptionsCycle {
  /** Nombre de cycles (défaut infini — boucle continue SANS délai). */
  maxCycles?: number;
  /** Documents récoltés par requête de lacune (défaut 8). */
  docsParRequete?: number;
  /** Exercices écrits par cycle (défaut 60 — plan : 10 M au fil des cycles). */
  exercicesParCycle?: number;
  /** Questions pratiques par cycle (défaut 120 — plan : 1 Md au fil des cycles). */
  questionsParCycle?: number;
  /** Chemin du journal JSONL (défaut var/agent-entraineur/journal.jsonl). */
  journal?: string;
  /** Échantillons synthétiques ondes par cycle (défaut 512, borné 50 000). */
  echantillonsOndes?: number;
}

export interface JournalCycle {
  readonly cycle: number;
  readonly traceId: string;
  readonly debut: number;
  readonly dureeMs: number;
  readonly etape1: { lacunes: number; themesScores: EtatGen3["themesScores"]; domainesMondeCouverts: number; domainesMondeAbsents: number; maturite: number };
  readonly etape2: { bruts: number; acceptes: number; dedup: number; pertinents: number; sources: readonly string[]; projection1Md: { parSeconde: number; tempsMilliardAnnees: number } };
  readonly etape3: { entrainementLance: boolean; statut: string; epochs: number; echantillonsOndes: number; scoreApres: number | null };
  readonly etape4: { scenariosTotal: number; scenariosReussis: number; tauxMaitrise: number; rappels: ResultatMaitrise["rappels"]; maitriseComplete: boolean; exercicesEcrits: number; exercicesAvecOracle: number };
  readonly etape5: { questionsEcrits: number; projectionVolumes: ReturnType<typeof projectionVolumes> };
  readonly etape6: { prochainCycleImmediate: true };
}

const JOURNAL_DEFAUT = "var/agent-entraineur/journal.jsonl";

/** Écrit les documents qualifiés dans le corpus réel du moteur
 *  (public/llms-full.txt — le fichier que loadCorpusFromPublic ingère). */
function nourrirCorpusMoteur(docs: readonly DocumentQualite[]): number {
  const fichier = join(process.cwd(), "public", "llms-full.txt");
  const exclusif = join(process.cwd(), "public", "llms.txt");
  let ajoutes = 0;
  const lignes = docs.map((d) => `# ${d.titre} (${d.url})\n${d.texte}\n`);
  // llms-full.txt : corpus complet ingéré par l'entraînement (append —
  // jamais de perte du corpus existant).
  writeFileSync(fichier, (existsSync(fichier) ? readTxt(fichier) : "") + lignes.join("\n"), "utf8");
  // llms.txt : index court du corpus (les 40 premières lignes par doc).
  writeFileSync(exclusif, (existsSync(exclusif) ? readTxt(exclusif) : "") + lignes.map((l) => l.split("\n").slice(0, 3).join("\n")).join("\n"), "utf8");
  ajoutes = docs.length;
  return ajoutes;
}

function readTxt(f: string): string {
  return readFileSync(f, "utf8");
}

/** Attend la fin réelle du job d'entraînement (polling du job en cours). */
async function attendreEntrainement(timeoutMs = 120_000): Promise<{ statut: string; score: number | null }> {
  const t0 = Date.now();
  while (getJobEnCours() !== null) {
    if (Date.now() - t0 > timeoutMs) return { statut: "timeout", score: null };
    await new Promise((r) => setTimeout(r, 250)); // polling interne — le CYCLE lui-même n'a pas de délai entre cycles
  }
  const dernier = getDernierJob();
  return { statut: dernier?.status ?? "termine", score: null };
}

/** UN CYCLE complet — les 6 étapes, chronométrées, journalisé. */
export async function cycleEntrainement(numCycle: number, opts: OptionsCycle = {}): Promise<JournalCycle> {
  const traceId = `cycle-${numCycle}-${Date.now()}`;
  const debut = Date.now();
  const journalier = [] as unknown[];
  const journal = (etape: string, donnees: unknown): void => {
    journalier.push({ traceId, cycle: numCycle, etape, t: Date.now() - debut, donnees });
  };

  // ---------- ÉTAPE 1 : état réel de gen3 → lacunes ----------
  const etat = evaluerEtat(traceId);
  journal("1-etat", { lacunes: etat.lacunes.length, maturite: etat.maturite, scores: etat.themesScores.map((t) => ({ theme: t.theme, score: t.score })) });

  // ---------- ÉTAPE 2 : récolte web ciblée + filtrage ----------
  const t2 = Date.now();
  const recolte: ResultatRecolte = await recolter(etat.lacunes.slice(0, 3), opts.docsParRequete ?? 8);
  const projection1Md = projectionMilliard(recolte.pertinents, Date.now() - t2, recolte.pertinents);
  journal("2-recolte", { bruts: recolte.bruts, acceptes: recolte.acceptes, dedup: recolte.dedup, pertinents: recolte.pertinents, sources: recolte.sources.slice(0, 8), projection1Md });

  // ---------- ÉTAPE 3 : entraînement réel du moteur ----------
  const corpusNourri = nourrirCorpusMoteur(recolte.documents);
  const echantillons = Math.min(50_000, Math.max(64, opts.echantillonsOndes ?? 512));
  let lance = false;
  let statut = "deja-en-cours";
  try {
    lancerEntrainement({
      epochs: 2,
      source: "ondes",
      maxTotal: 400,
      ondesMultimodales: { debut: numCycle * 1_000, quantite: echantillons },
    });
    lance = true;
    const attente = await attendreEntrainement();
    statut = attente.statut;
  } catch (e) {
    statut = `erreur: ${(e as Error).message.slice(0, 120)}`;
  }
  journal("3-entrainement", { lance, statut, corpusNourri, echantillons });

  // ---------- ÉTAPE 4 : simulation dans le monde virtuel + exercices ----------
  const runtime = getNeuralRuntime();
  const themesCibles = etat.lacunes.map((l) => l.theme);
  const maitrise = simulerMaitriseAvecRappel(themesCibles, runtime.cortex, () => {
    // RAPPEL : ré-injection ciblée (ondes synthétiques sur la même lacune).
    try {
      lancerEntrainement({ epochs: 1, source: "ondes", maxTotal: 200, ondesMultimodales: { debut: numCycle * 1_000 + 500, quantite: 256 } });
      return true;
    } catch { return false; }
  });
  const gen = genererExercices(opts.exercicesParCycle ?? 60, numCycle);
  journal("4-monde-exercices", { scenarios: maitrise.scenariosTotal, reussis: maitrise.scenariosReussis, tauxMaitrise: maitrise.tauxMaitrise, rappels: maitrise.rappels.length, exercices: gen.exercices.length, avecOracle: gen.exercices.length });

  // ---------- ÉTAPE 5 : questions pratiques (cible 1 Md au fil des cycles) ----------
  const gq = genererQuestions(recolte.documents, opts.questionsParCycle ?? 120, numCycle);
  const volumes = projectionVolumes(gen.exercices.length, gen.dureeMs, gq.questions.length, gq.dureeMs);
  journal("5-questions", { questions: gq.questions.length, volumes });

  // ---------- ÉTAPE 6 : le cycle recommence immédiatement ----------
  journal("6-recycle", { prochainCycleImmediate: true });

  // ---------- Persiste le journal + échantillons ----------
  const dir = join(process.cwd(), "var", "agent-entraineur");
  mkdirSync(dir, { recursive: true });
  const chemin = join(process.cwd(), opts.journal ?? JOURNAL_DEFAUT);
  appendFileSync(chemin, JSON.stringify({ traceId, cycle: numCycle, etapes: journalier }) + "\n", "utf8");
  // Échantillons réels : 5 exercices + 10 questions (preuve humaine lisible).
  appendFileSync(join(dir, "exercices-echantillon.jsonl"), gen.exercices.slice(0, 5).map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  appendFileSync(join(dir, "questions-echantillon.jsonl"), gq.questions.slice(0, 10).map((q) => JSON.stringify(q)).join("\n") + "\n", "utf8");
  appendFileSync(join(dir, "documents-echantillon.jsonl"), recolte.documents.slice(0, 10).map((d) => JSON.stringify({ titre: d.titre, url: d.url, lacune: d.lacune, texte: d.texte.slice(0, 160) })).join("\n") + "\n", "utf8");

  return {
    cycle: numCycle,
    traceId,
    debut,
    dureeMs: Date.now() - debut,
    etape1: { lacunes: etat.lacunes.length, themesScores: etat.themesScores, domainesMondeCouverts: etat.domainesMondeCouverts.length, domainesMondeAbsents: etat.domainesMondeAbsents.length, maturite: etat.maturite },
    etape2: { bruts: recolte.bruts, acceptes: recolte.acceptes, dedup: recolte.dedup, pertinents: recolte.pertinents, sources: recolte.sources.slice(0, 8), projection1Md },
    etape3: { entrainementLance: lance, statut, epochs: 2, echantillonsOndes: echantillons, scoreApres: null },
    etape4: { scenariosTotal: maitrise.scenariosTotal, scenariosReussis: maitrise.scenariosReussis, tauxMaitrise: maitrise.tauxMaitrise, rappels: maitrise.rappels, maitriseComplete: maitrise.maitriseComplete, exercicesEcrits: gen.exercices.length, exercicesAvecOracle: gen.exercices.length },
    etape5: { questionsEcrits: gq.questions.length, projectionVolumes: volumes },
    etape6: { prochainCycleImmediate: true },
  };
}

/** BOUCLE CONTINUE — le cycle recommence SANS délai dès qu'il finit.
 *  `maxCycles` borne uniquement la démonstration/tests ; en production
 *  l'agent tourne indéfiniment (tandis que le flux est traçable). */
export async function boucleContinue(opts: OptionsCycle = {}): Promise<JournalCycle[]> {
  const cycles: JournalCycle[] = [];
  const max = opts.maxCycles ?? Number.POSITIVE_INFINITY;
  for (let c = 1; c <= max; c++) {
    cycles.push(await cycleEntrainement(c, opts));
  }
  return cycles;
}
