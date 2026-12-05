import "server-only";

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { getNeuralRuntime, sauvegarderCerveauRuntime } from "../runtime";
import { NeuralTrainer } from "./trainer";
import type { TrainingReport, RapportDomaines } from "./trainer";
import {
  buildDatasetFromCorpus,
  loadCorpusFromPublic,
  SEED_EXAMPLES,
} from "./dataset";
import {
  enregistrerPoolsDIntention,
  enregistrerPoolsDomaines,
} from "./trainer";
import {
  chargerEchantillonsDomaines,
  construirePairesDomaines,
} from "./domaines";
import { CORPUS_GEN3 } from "../generation/corpus";
import { entrainerDomainesParOndes } from "./entrainement-ondes";
import type { RapportEntrainementOndes, ExempleOnde } from "./entrainement-ondes";
import { DUREE_MAX_ENTRAINEMENT_MS } from "@/lib/training/timebox";
import {
  lotOndesMultimodale,
  TAILLE_ESPACE_ONDES_MULTIMODAL,
} from "../generation/memoire-ondes-multimodales";
import type { StatsApprentissageLangage } from "../generation/language";
import { executionLogger } from "@/lib/observability/logger";

/**
 * FIABILITÉ (audit) — TTL DU VERROU DES JOBS : aligné sur la timebox des
 * entraînements (30 min, lib/training/timebox.ts). Un verrou mémoire sans
 * TTL devenait PERMANENT quand un job mourait brutalement (crash, kill,
 * exception hors gestionnaire) — plus aucun re-lancement n'était possible.
 */
const TIMEBOX_JOB_MS = DUREE_MAX_ENTRAINEMENT_MS;

/**
 * ANTI-RÉGRESSION CERVEAU (audit HAUTE) : si le score global du cortex
 * (moyenne des scores d'appariement par thème) baisse de PLUS de
 * SEUIL_REGRESSION_BRAIN pendant le job, le cerveau n'est PAS sauvegardé —
 * les poids persistés antérieurs restent la référence (poids NON commités).
 */
const SEUIL_REGRESSION_BRAIN = -0.02;

/**
 * GESTIONNAIRE DE JOB D'ENTRAÎNEMENT NEURONAL (en mémoire du process).
 *
 * Le cerveau étant un singleton partagé (une seule instance PM2 en
 * production), UN SEUL entraînement peut tourner à la fois — un second
 * lancement est refusé explicitement (erreur 409) tant que le premier
 * n'est pas terminé.
 *
 * Le job est asynchrone et CHUNKÉ (cf. NeuralTrainer : setImmediate tous
 * les 25 échantillons) : le serveur reste réactif pendant l'entraînement,
 * la progression est interrogeable via GET /api/neural/train.
 *
 * SOURCES (v3) :
 *  - « corpus »   : intentions d'action sur le corpus du projet (llms* +
 *    amorçage canonique) — comportement historique ;
 *  - « domaines » : couche des 18 domaines (échantillons JSONL commis ou
 *    datasets complets si présents) + paires du cortex langagier ;
 *  - « complet »  : les deux, dans le même job ;
 *  - « ondes »    : it.57 — NOUVEAU MOYEN D'ENTRAÎNEMENT par analyse et
 *    traitement des ONDES (cortex v1M, domaines CHOISIS via domainesOndes).
 *    it.58 — la mémoire ondes multimodales (échantillons SYNTHÉTIQUES
 *    adressables, cf. memoire-ondes-multimodales.ts) peut être injectée
 *    en complément des datasets JSONL via l'option ondesMultimodales.
 */

/** État d'un job d'entraînement (données 100 % réelles). */
export interface NeuralTrainingJob {
  /** Identifiant unique du job. */
  id: string;
  /** en_cours | termine | echec. */
  status: "en_cours" | "termine" | "echec";
  /**
   * PHASE 1 GTIS — run UCE-013 déclaré pour CE job (registre
   * cap_resources) : scoreAvant mesuré avant toute passe, fichiers
   * d'entrée réels du dépôt. Absent si le registre était indisponible
   * (branchement fail-soft — l'entraînement n'est jamais bloqué).
   */
  runUce?: { id: string; scoreAvant: number; datasets: string[] };
  /** PHASE 1 GTIS — clôture du run : score après mesuré + delta réel. */
  runUceCloture?: {
    scoreApres: number;
    delta: number;
    statut: "en_cours" | "termine" | "echec";
    cause?: string;
  };
  /** Date ISO de lancement. */
  demarreLe: string;
  /** Date ISO de fin (si terminé). */
  termineLe?: string;
  /** Source demandée : corpus | domaines | complet. */
  source: string;
  /** Nombre d'époques demandé. */
  epochs: number;
  /** Époque courante (progression). */
  epochCourante: number;
  /** Accuracy de la dernière époque mesurée (progression). */
  accuracyCourante: number;
  /** Nombre d'échantillons d'entraînement du job (intentions). */
  nbEchantillons: number;
  /** Nombre d'échantillons de domaine du job (couche v3). */
  nbEchantillonsDomaines: number;
  /** Répartition par label du jeu d'intentions construit. */
  statsDataset: Record<string, number>;
  /** Répartition par domaine du jeu de domaines construit. */
  statsDomaines?: {
    parDomaine: Record<string, number>;
    parLangue: Record<string, number>;
    fichiersAbsents: string[];
  };
  /** Message d'erreur si status = echec. */
  erreur?: string;
  /** Rapport final complet si status = termine (intentions). */
  rapport?: TrainingReport;
  /** Rapport final de la couche des domaines si entraînée. */
  rapportDomaines?: RapportDomaines;
  /** it.57 — rapport de la session d'entraînement PAR ONDES (source « ondes »). */
  rapportOndes?: RapportEntrainementOndes;
  /**
   * it.58 — trace HONNÊTE des échantillons SYNTHÉTIQUES injectés par la
   * mémoire ondes multimodales (grammaires métier adressables, PAS des
   * données humaines curées — cf. datasets/multimodal_ondes/INFINI.md).
   * Ces échantillons sont comptés ICI, séparément de statsDomaines qui ne
   * décrit que les datasets JSONL commis — jamais de synthétique déguisé
   * en donnée humaine.
   */
  ondesMultimodales?: {
    /** Index de départ demandé dans l'espace adressable. */
    debut: number;
    /** Quantité demandée AVANT bornage. */
    quantiteDemandee: number;
    /** Échantillons réellement injectés dans la session (après bornes + filtre de domaines). */
    echantillons: number;
    /** Répartition par domaine des échantillons injectés. */
    parDomaine: Record<string, number>;
    /** Répartition par langue des échantillons injectés. */
    parLangue: Record<string, number>;
    /** Nature explicite des échantillons. */
    nature: "synthetique";
    /** Générateur (mémoire en code source, déterministe). */
    source: "memoire-ondes-multimodales";
  };
  /**
   * Apprentissage langagier du cortex (corpus conversationnel + amorçage +
   * paires de domaine) — stats réelles du dernier passage.
   */
  langage?: StatsApprentissageLangage;
  /**
   * AXE 4 (audit 2 nov. 2026 — « entraînement vérifiable ») : score
   * d'appariement MOYEN par thème, MESURÉ sur les questions du corpus
   * AVANT et APRÈS la passe langagière du job. Preuve chiffrée que le
   * Studio n'est pas décoratif : « thème X : passé de Y à Z ». Mesure
   * en 0..1 (0 = pas de réponse sous le seuil d'appariement) ; les
   * thèmes déjà à saturation peuvent rester stables — c'est le réel.
   */
  verification?: VerificationAvantApres;
  /**
   * ANTI-RÉGRESSION CERVEAU (audit HAUTE) : le score global (moyenne des
   * scores par thème) a baissé de plus de SEUIL_REGRESSION_BRAIN pendant
   * le job → cerveau NON sauvegardé (poids antérieurs conservés sur
   * disque) — le job est marqué honnêtement « réussi avec régression ».
   */
  regressionCerveau?: {
    message: string;
    scoreAvant: number;
    scoreApres: number;
    seuil: number;
  };
  /**
   * FIABILITÉ (audit) : horodatage de PRISE du verrou mémoire (ms epoch).
   * Sans TTL, un job mort brutalement (crash, kill, exception hors
   * gestionnaire) bloquait tout re-lancement en 409 PERMANENT.
   */
  priseVerrou?: number;
}

/** Slots mémoire (résistent au HMR comme le runtime). */
const globalAvecJobs = globalThis as typeof globalThis & {
  __gen3NeuralTrainingJob?: NeuralTrainingJob;
};

/** Rapport avant/après par thème (mesures réelles du cortex langagier). */
export interface VerificationAvantApres {
  mesureLe: string;
  regle: string;
  themes: Array<{ theme: string; avant: number; apres: number; questions: number }>;
}

/**
 * MESURE DU SCORE D'APPAIREMENT PAR THÈME — même mécanique que le chat :
 * cortex.repondre (score cosinus pondéré IDF, null sous le seuil → 0).
 * Échantillon borné (≤ 4 questions par thème, ≤ 12 thèmes) pour ne pas
 * ralentir le job ; les questions sont les MOTIFS DU CORPUS groupés par
 * thème — ce que l'utilisateur peut réellement demander au moteur.
 */
/**
 * PHASE 1 GTIS — exportée : le branchement du run (et les scripts de
 * validation) réutilisent la MÊME mesure que le rapport de vérification du
 * job — une seule nomenclature de mesure, jamais deux.
 */
export function mesurerScoresParTheme(
  cortex: ReturnType<typeof getNeuralRuntime>["cortex"],
): Array<{ theme: string; score: number; questions: number }> {
  const parTheme = new Map<string, string[]>();
  for (const paire of CORPUS_GEN3) {
    const liste = parTheme.get(paire.theme) ?? [];
    if (liste.length < 4) liste.push(paire.motif);
    parTheme.set(paire.theme, liste);
  }
  const themes = [...parTheme.entries()].slice(0, 12);
  return themes.map(([theme, questions]) => {
    let somme = 0;
    for (const q of questions) {
      somme += cortex.repondre(q)?.score ?? 0;
    }
    return {
      theme,
      score: Number((somme / questions.length).toFixed(4)),
      questions: questions.length,
    };
  });
}

/** Job en cours, le cas échéant (null sinon). */
export function getJobEnCours(): NeuralTrainingJob | null {
  const job = globalAvecJobs.__gen3NeuralTrainingJob;
  return job && job.status === "en_cours" ? job : null;
}

/** Dernier job connu (quel que soit son état). */
export function getDernierJob(): NeuralTrainingJob | null {
  return globalAvecJobs.__gen3NeuralTrainingJob ?? null;
}

/** Options de lancement. */
export interface LancerEntrainementOptions {
  /** Nombre d'époques (1..10, défaut 4). */
  epochs?: number;
  /** Cap d'échantillons par label pour le corpus (défaut 120). */
  maxParLabel?: number;
  /** Cap total d'échantillons corpus (défaut 2500). */
  maxTotal?: number;
  /** Renforcement synaptique supervisé (défaut 0.15). */
  lrBoost?: number;
  /** Cycles du noyau par échantillon (défaut 4). */
  cyclesParEchantillon?: number;
  /** Source : corpus (défaut) | domaines | complet | ondes (it.57). */
  source?: "corpus" | "domaines" | "complet" | "ondes";
  /** Cap d'échantillons de domaine par dataset (défaut 120). */
  maxParDomaine?: number;
  /** Utiliser les datasets complets si présents sur disque (défaut false). */
  complet?: boolean;
  /** it.57 — ENTRAÎNEMENT PAR ONDES : domaines CHOISIS (liste de labels ;
   *  vide = tous les 18). Analysés puis traités SOUS ONDES par le cortex
   *  v1M (lib/neural/training/entrainement-ondes.ts). */
  domainesOndes?: string[];
  /**
   * it.58 — MÉMOIRE ONDES MULTIMODALES (source « ondes » uniquement) :
   * injecte des échantillons SYNTHÉTIQUES adressables (grammaires métier,
   * jamais présentés comme des données humaines) en complément des
   * datasets JSONL. `debut` = index de départ dans l'espace adressable de
   * TAILLE_ESPACE_ONDES_MULTIMODAL échantillons uniques ; `quantite` =
   * nombre d'échantillons (borné à 50 000 par injection — la session EOD
   * applique ensuite son propre cap maxParDomaine, rapport honnête).
   */
  ondesMultimodales?: { debut: number; quantite: number };
}

/** Borne d'injection synthétique par job (coût mémoire + session EOD bornée). */
const CAP_ONDES_MULTIMODALES = 50_000;

/**
 * PHASE 1 GTIS — fichiers d'entrée RÉELS du job (traçabilité du run UCE-013) :
 * corpus d'amorçage public/llms*.txt (sources corpus/complet) + échantillons
 * de domaines commis et externes training/gen3-domain-datasets/data/*
 * (sources domaines/ondes/complet). Aucune invention : un fichier absent
 * n'est pas listé.
 */
async function fichiersEntreeJob(
  source: LancerEntrainementOptions["source"],
  max = 20,
): Promise<string[]> {
  const fichiers: string[] = [];
  if (source === "corpus" || source === "complet") {
    try {
      const entrees = await fs.readdir(path.resolve(process.cwd(), "public"));
      for (const nom of entrees
        .filter((n) => /^llms[^/\\]*\.txt$/.test(n))
        .sort()
        .slice(0, max)) {
        fichiers.push(`public/${nom}`);
      }
    } catch {
      // public/ absent (process atypique) : aucune entrée corpus listée.
    }
  }
  if (source === "domaines" || source === "ondes" || source === "complet") {
    for (const dir of [
      "training/gen3-domain-datasets/data/echantillons",
      "training/gen3-domain-datasets/data/echantillons_externes",
    ]) {
      if (fichiers.length >= max) break;
      try {
        const entrees = await fs.readdir(path.resolve(process.cwd(), dir));
        for (const nom of entrees
          .filter((n) => n.endsWith(".jsonl"))
          .sort()
          .slice(0, max - fichiers.length)) {
          fichiers.push(`${dir}/${nom}`);
        }
      } catch {
        // Répertoire absent : les fichiers réels restent la seule vérité.
      }
    }
  }
  return fichiers.slice(0, max);
}

/** Moyenne des scores par thème (run UCE-013 : scoreAvant / scoreApres). */
function moyenneScoresParTheme(
  scores: Array<{ score: number }>,
): number {
  if (scores.length === 0) return 0;
  return Number(
    (scores.reduce((somme, s) => somme + s.score, 0) / scores.length).toFixed(4),
  );
}

/**
 * PHASE 1 GTIS — déclare le run UCE-013 d'un job RÉEL et clôt les orphelins.
 * Branchement FAIL-SOFT : tout échec du registre est loggué et le run est
 * simplement absent — JAMAIS une raison d'arrêter l'entraînement.
 */
async function declarerRunJob(
  job: NeuralTrainingJob,
  scoreAvant: number,
  source: LancerEntrainementOptions["source"],
): Promise<string | null> {
  try {
    const gestionnaire = await import(
      "../../capabilities/training/model-training-manager"
    );
    const fichiers = await fichiersEntreeJob(source);
    const declaration = await gestionnaire.planifierRun({
      domaine: "texte",
      datasets: fichiers,
      scoreAvant,
      moteur: "neural-job-local",
    });
    if (!declaration.ok || !declaration.run) {
      executionLogger({ requestId: "neural-training", userId: `job:${job.id}` }).warn(
        `Run UCE-013 non déclaré : ${declaration.cause ?? "cause inconnue"} — entraînement poursuivi sans run.`,
      );
      return null;
    }
    const runId = declaration.run.id;
    await gestionnaire.demarrerRun(runId, job.id);
    // PHASE 1 GTIS — traçabilité visible côté job : les datasets listés sont
    // ceux VÉRIFIÉS par le gestionnaire (planifierRun refuse tout chemin
    // introuvable/hors racines — chaque entrée ici existe réellement).
    job.runUce = {
      id: runId,
      scoreAvant,
      datasets: declaration.run.datasets.map((d) => d.chemin),
    };
    const orphelins = await gestionnaire.cloreRunsOrphelins([job.id]);
    if (orphelins.orphelinsClos.length > 0) {
      executionLogger({ requestId: "neural-training", userId: `job:${job.id}` }).warn(
        `Runs orphelins (process interrompu) clôturés honnêtement : ${orphelins.orphelinsClos.join(", ")}.`,
      );
    }
    return runId;
  } catch (erreur) {
    executionLogger({ requestId: "neural-training", userId: `job:${job.id}` }).warn(
      `Registre de runs UCE-013 indisponible — entraînement poursuivi sans run : ${
        erreur instanceof Error ? erreur.message : "erreur inconnue"
      }`,
    );
    return null;
  }
}

/** PHASE 1 GTIS — clôture du run avec le score APRÈS mesuré (fail-soft). */
async function cloreRunJob(
  job: NeuralTrainingJob,
  runId: string,
  scoreApres: number,
): Promise<void> {
  try {
    const gestionnaire = await import(
      "../../capabilities/training/model-training-manager"
    );
    const cloture = await gestionnaire.cloreRun(runId, scoreApres);
    if (cloture.run) {
      job.runUceCloture = {
        scoreApres,
        delta: cloture.run.delta ?? 0,
        statut: gestionnaire.statutJobVersRun(job.status),
        cause: cloture.run.cause,
      };
    }
  } catch (erreur) {
    executionLogger({ requestId: "neural-training", userId: `job:${job.id}` }).warn(
      `Clôture du run UCE-013 impossible (fail-soft) : ${
        erreur instanceof Error ? erreur.message : "erreur inconnue"
      }`,
    );
  }
}

/** PHASE 1 GTIS — marque le run echec après un job échoué (fail-soft). */
async function echouerRunJob(job: NeuralTrainingJob, runId: string): Promise<void> {
  try {
    const gestionnaire = await import(
      "../../capabilities/training/model-training-manager"
    );
    await gestionnaire.echouerRun(runId, `job ${job.id} échoué : ${job.erreur ?? "cause inconnue"}`);
  } catch {
    // Fail-soft : un échec de registre n'altère jamais la gestion du job.
  }
}

/**
 * Construit les échantillons synthétiques de la mémoire ondes multimodales
 * pour l'option demandée, applique le filtre de domaines de la session et
 * retourne le lot + la trace honnête (ou null si l'option est absente/vide).
 */
function construireOndesMultimodales(
  option: { debut: number; quantite: number } | undefined,
  filtre: Set<string> | null,
): { exemples: ExempleOnde[]; trace: NonNullable<NeuralTrainingJob["ondesMultimodales"]> } | null {
  if (!option || !Number.isFinite(option.quantite) || option.quantite <= 0) return null;
  const debut = Math.max(0, Math.floor(option.debut));
  const quantiteDemandee = Math.floor(option.quantite);
  const quantite = Math.max(0, Math.min(CAP_ONDES_MULTIMODALES, quantiteDemandee));
  const fin = Math.min(debut + quantite, TAILLE_ESPACE_ONDES_MULTIMODAL);
  if (debut >= TAILLE_ESPACE_ONDES_MULTIMODAL || quantite === 0) {
    // Hors espace ou quantité bornée à zéro : trace honnête à zéro échantillon.
    return {
      exemples: [],
      trace: {
        debut,
        quantiteDemandee,
        echantillons: 0,
        parDomaine: {},
        parLangue: {},
        nature: "synthetique",
        source: "memoire-ondes-multimodales",
      },
    };
  }
  const unites = lotOndesMultimodale(debut, fin - debut).filter(
    (u) => !filtre || filtre.has(u.domaine),
  );
  const parDomaine: Record<string, number> = {};
  const parLangue: Record<string, number> = {};
  for (const u of unites) {
    parDomaine[u.domaine] = (parDomaine[u.domaine] ?? 0) + 1;
    parLangue[u.langue] = (parLangue[u.langue] ?? 0) + 1;
  }
  return {
    exemples: unites.map((u) => ({ texte: u.texte, domaine: u.domaine })),
    trace: {
      debut,
      quantiteDemandee,
      echantillons: unites.length,
      parDomaine,
      parLangue,
      nature: "synthetique",
      source: "memoire-ondes-multimodales",
    },
  };
}

/**
 * Lance l'entraînement du cerveau neuronal. Refuse (Error « conflit ») si un
 * entraînement est déjà en cours. Selon la source : intentions (corpus),
 * 18 domaines (domaines) ou les deux (complet) — le cortex langagier reçoit
 * dans tous les cas les paires de domaine disponibles.
 */
export function lancerEntrainement(
  options: LancerEntrainementOptions = {},
): NeuralTrainingJob {
  if (getJobEnCours()) {
    const jobPrecedent = getJobEnCours();
    // FIABILITÉ (audit) — VERROU AVEC TTL : le verrou mémoire du job en
    // cours est valable au plus TIMEBOX_JOB_MS (aligné sur la timebox des
    // entraînements, lib/training/timebox.ts). Au-delà, le job précédent
    // est présumé mort (crash, kill, exception hors gestionnaire) — le
    // verrou est REPRIS au lieu d'un 409 permanent.
    const prise = jobPrecedent?.priseVerrou ?? 0;
    const age = Date.now() - (prise > 0 ? prise : Date.now());
    if (!(age > TIMEBOX_JOB_MS)) {
      throw new Error(
        "Un entraînement neuronal est déjà en cours — attendez sa fin (GET /api/neural/train) avant d'en relancer un.",
      );
    }
    executionLogger({
      requestId: "neural-training",
      userId: `job:verrou:${jobPrecedent?.id ?? "inconnu"}`,
    }).warn(
      `Job d'entraînement précédent présumé mort (verrou pris il y a ${Math.round(age / 60000)} min > timebox ${TIMEBOX_JOB_MS / 60000} min) — verrou repris, nouveau job accepté.`,
    );
  }

  const source = options.source ?? "corpus";
  const epochs = Math.max(1, Math.min(10, options.epochs ?? 4));
  const maxParLabel = Math.max(1, Math.min(500, options.maxParLabel ?? 120));
  const maxTotal = Math.max(
    SEED_EXAMPLES.length + 1,
    Math.min(8000, options.maxTotal ?? 2500),
  );
  const maxParDomaine = Math.max(
    10,
    Math.min(2000, options.maxParDomaine ?? 120),
  );
  const lrBoost = options.lrBoost ?? 0.15;
  const cyclesParEchantillon = options.cyclesParEchantillon ?? 4;

  const job: NeuralTrainingJob = {
    id: randomUUID(),
    status: "en_cours",
    demarreLe: new Date().toISOString(),
    // FIABILITÉ : horodatage de prise du verrou (TTL — voir TIMEBOX_JOB_MS).
    priseVerrou: Date.now(),
    source,
    epochs,
    epochCourante: 0,
    accuracyCourante: 0,
    nbEchantillons: 0,
    nbEchantillonsDomaines: 0,
    statsDataset: {},
  };
  globalAvecJobs.__gen3NeuralTrainingJob = job;

  // Exécution asynchrone : la réponse API revient immédiatement.
  void (async () => {
    // PHASE 1 GTIS — run UCE-013 lié à ce job (déclaré juste après la mesure
    // avant, clôturé à la fin ou marqué echec). Fail-soft de bout en bout.
    let runId: string | null = null;
    try {
      const runtime = getNeuralRuntime();
      const trainer = new NeuralTrainer(
        runtime.reseau,
        runtime.espace,
        runtime.veille,
        runtime.noyau,
      );

      // ── 0. RUN UCE-013 (GTIS Phase 1) — score AVANT mesuré avant toute
      //    passe, fichiers d'entrée réels, liaison jobId, clôture des
      //    runs orphelins d'un process précédent (reprise idempotente).
      const scoreAvantRun = moyenneScoresParTheme(
        mesurerScoresParTheme(runtime.cortex),
      );
      runId = await declarerRunJob(job, scoreAvantRun, source);

      // ── 1. INTENTIONS (sources « corpus » et « complet ») ────────────────
      if (source === "corpus" || source === "complet") {
        const corpus = await loadCorpusFromPublic();
        const jeuCorpus = buildDatasetFromCorpus(corpus, {
          maxParLabel,
          maxTotal,
        });
        const samples = [...jeuCorpus.samples, ...SEED_EXAMPLES];
        job.nbEchantillons = samples.length;
        const stats: Record<string, number> = {};
        for (const echantillon of samples) {
          stats[echantillon.label] = (stats[echantillon.label] ?? 0) + 1;
        }
        job.statsDataset = stats;

        enregistrerPoolsDIntention(runtime.espace);
        const rapport = await trainer.train(samples, {
          epochs,
          lrBoost,
          cyclesParEchantillon,
          onProgress: ({ epoch, accuracy }) => {
            job.epochCourante = epoch;
            job.accuracyCourante = accuracy;
          },
        });
        job.rapport = rapport;
        runtime.historiqueEntrainement.push(rapport);
      }

      // ── 2. DOMAINES (sources « domaines » et « complet ») ────────────────
      if (source === "domaines" || source === "complet") {
        const chargement = await chargerEchantillonsDomaines({
          maxParDomaine,
          complet: options.complet,
        });
        if (chargement.samples.length > 0) {
          job.nbEchantillonsDomaines = chargement.samples.length;
          job.statsDomaines = {
            parDomaine: chargement.parDomaine,
            parLangue: chargement.parLangue,
            fichiersAbsents: chargement.fichiersAbsents,
          };
          enregistrerPoolsDomaines(runtime.espace);
          const rapportDomaines = await trainer.trainDomaines(
            chargement.samples,
            {
              epochs,
              lrBoost,
              cyclesParEchantillon,
              onProgress: ({ epoch, accuracy }) => {
                job.epochCourante = epoch;
                job.accuracyCourante = accuracy;
              },
            },
          );
          job.rapportDomaines = rapportDomaines;
        } else {
          executionLogger({
            requestId: "neural-training",
            userId: `job:${job.id}`,
          }).warn(
            `Entraînement « ${source} » : aucun échantillon de domaine trouvé (fichiers absents : ${chargement.fichiersAbsents.join(", ") || "aucun"}).`,
          );
        }
      }

      // ── 2-bis. ONDES (source « ondes » — it.57, demande propriétaire) ───
      //    NOUVEAU MOYEN D'ENTRAÎNEMENT : analyse des ondes + traitement
      //    des ondes sur le cortex v1M, domaines CHOISIS par le propriétaire.
      //    it.58 — les échantillons SYNTHÉTIQUES de la mémoire ondes
      //    multimodales peuvent compléter les datasets JSONL (trace
      //    séparée job.ondesMultimodales — jamais mélangés aux données
      //    humaines dans les stats de datasets).
      if (source === "ondes") {
        const chargementOndes = await chargerEchantillonsDomaines({
          maxParDomaine,
          complet: options.complet,
        });
        const filtre = options.domainesOndes?.length
          ? new Set(options.domainesOndes.map((d) => d.trim().toLowerCase()).filter(Boolean))
          : null;
        const exemplesDataset = chargementOndes.samples
          .filter((s) => !filtre || filtre.has(s.label.toLowerCase()))
          .map((s) => ({ texte: s.text, domaine: s.label }));
        const ondesMultimodales = construireOndesMultimodales(
          options.ondesMultimodales,
          filtre,
        );
        if (ondesMultimodales) {
          job.ondesMultimodales = ondesMultimodales.trace;
        }
        const exemplesOndes = [
          ...exemplesDataset,
          ...(ondesMultimodales?.exemples ?? []),
        ];
        if (runtime.cortexV2 && exemplesOndes.length > 0) {
          job.nbEchantillonsDomaines = exemplesOndes.length;
          job.statsDomaines = {
            parDomaine: chargementOndes.parDomaine,
            parLangue: chargementOndes.parLangue,
            fichiersAbsents: chargementOndes.fichiersAbsents,
          };
          const rapportOndes = entrainerDomainesParOndes(
            runtime.cortexV2.cortex,
            runtime.cortexV2.champ,
            exemplesOndes,
            { cyclesParEchantillon, lrBoost, maxParDomaine },
          );
          job.rapportOndes = rapportOndes;
        } else {
          executionLogger({
            requestId: "neural-training",
            userId: `job:${job.id}`,
          }).warn(
            runtime.cortexV2
              ? `Entraînement « ondes » : aucun échantillon de domaine trouvé (fichiers absents : ${chargementOndes.fichiersAbsents.join(", ") || "aucun"}).`
              : "Entraînement « ondes » : cortex v2 indisponible (trop de mémoire ?) — session ignorée.",
          );
        }
      }

      // ── 3. CORTEX LANGAGIER ─────────────────────────────────────────────
      //    Corpus d'amorçage canonique (idempotent) + paires de domaine
      //    réelles extraites des datasets (plafonnées).
      // AXE 4 — « entraînement vérifiable » : la mesure AVANT est prise
      // juste avant la passe langagière (aucun bloc précédent ne touche
      // le cortex langagier), la mesure APRÈS juste après — l'écart
      // publié est l'écart réellement causé par CE job.
      const verificationAvant = mesurerScoresParTheme(runtime.cortex);
      let statsLangage = runtime.cortex.apprendre(CORPUS_GEN3);
      try {
        const pairesDomaines = await construirePairesDomaines();
        if (pairesDomaines.length > 0) {
          const statsDomaines = runtime.cortex.apprendre(pairesDomaines);
          statsLangage = {
            pairesAjoutees:
              statsLangage.pairesAjoutees + statsDomaines.pairesAjoutees,
            pairesDoublons:
              statsLangage.pairesDoublons + statsDomaines.pairesDoublons,
            vocabulaire: statsDomaines.vocabulaire,
            totalPaires: statsDomaines.totalPaires,
          };
        }
      } catch {
        // Paires de domaine indisponibles : le corpus canonique suffit.
      }
      job.langage = statsLangage;

      // AXE 4 — assemblage du rapport avant/après (mesures réelles, même
      // échantillon de questions des deux côtés).
      const verificationApres = mesurerScoresParTheme(runtime.cortex);
      job.verification = {
        mesureLe: new Date().toISOString(),
        regle:
          "Score d'appariement moyen (0..1, même mécanique que le chat) mesuré avant et après la passe langagière du job, sur les motifs du corpus — 0 = pas de réponse sous le seuil.",
        themes: verificationApres.map((apres, i) => ({
          theme: apres.theme,
          avant: verificationAvant[i]?.score ?? 0,
          apres: apres.score,
          questions: apres.questions,
        })),
      };

      // ── 3-bis. CLÔTURE DU RUN UCE-013 (GTIS Phase 1) — score APRÈS réel
      //    (moyenne des mêmes thèmes que le score avant), delta calculé par
      //    le gestionnaire, anti-régression -0.02, leçon enregistrée.
      if (runId) {
        await cloreRunJob(job, runId, moyenneScoresParTheme(verificationApres));
      }

      // ── 4. PERSISTANCE + historique ─────────────────────────────────────
      // ANTI-RÉGRESSION CERVEAU (audit HAUTE) : le job peut « réussir »
      // mécaniquement tout en DÉGRADANT le score global du cortex (moyenne
      // des scores d'appariement par thème, même mesure avant/après). En
      // deçà de SEUIL_REGRESSION_BRAIN, le cerveau n'est PAS commité : les
      // poids persistés antérieurs restent la référence, le job est marqué
      // honnêtement « réussi avec régression — poids NON commités ».
      const scoreGlobalAvant = moyenneScoresParTheme(verificationAvant);
      const scoreGlobalApres = moyenneScoresParTheme(verificationApres);
      const deltaCerveau = scoreGlobalApres - scoreGlobalAvant;
      let sauvegarde = "non effectuée (régression — poids NON commités)";
      if (deltaCerveau < SEUIL_REGRESSION_BRAIN) {
        job.regressionCerveau = {
          message: "Réussi avec régression — poids NON commités",
          scoreAvant: Number(scoreGlobalAvant.toFixed(4)),
          scoreApres: Number(scoreGlobalApres.toFixed(4)),
          seuil: SEUIL_REGRESSION_BRAIN,
        };
        executionLogger({
          requestId: "neural-training",
          userId: `job:${job.id}`,
        }).warn(
          `Entraînement « ${source} » : régression du score global (${scoreGlobalAvant.toFixed(4)} → ${scoreGlobalApres.toFixed(4)}, seuil ${SEUIL_REGRESSION_BRAIN}) — cerveau NON sauvegardé, poids antérieurs conservés.`,
        );
      } else {
        // Commit explicite de fin de job : flush IMMÉDIAT (jamais coalescé —
        // un crash juste après le job ne doit rien perdre).
        sauvegarde = String(
          await sauvegarderCerveauRuntime({ immediate: true }),
        );
      }
      if (runtime.historiqueEntrainement.length > 20) {
        runtime.historiqueEntrainement.splice(
          0,
          runtime.historiqueEntrainement.length - 20,
        );
      }

      job.status = "termine";
      job.termineLe = new Date().toISOString();
      executionLogger({
        requestId: "neural-training",
        userId: `job:${job.id}`,
      }).info(
        `Entraînement neuronal « ${source} » terminé` +
          (job.rapport
            ? ` (intentions: accuracy test ${job.rapport.accuracyTest})`
            : "") +
          (job.rapportDomaines
            ? ` (domaines: accuracy test ${job.rapportDomaines.accuracyTest}, ${job.rapportDomaines.samples} échantillons)`
            : "") +
          (job.rapportOndes
            ? ` (ondes: ${job.rapportOndes.totalEchantillons} échantillons dont ${job.ondesMultimodales?.echantillons ?? 0} SYNTHÉTIQUES de la mémoire ondes multimodales, ${job.rapportOndes.domaines.length} domaine(s), énergie transportée par le bus consolidée)`
            : "") +
          `, langage: ${job.langage.pairesAjoutees} paires ajoutées, sauvegarde: ${sauvegarde}`,
      );
    } catch (error) {
      job.status = "echec";
      job.termineLe = new Date().toISOString();
      job.erreur =
        error instanceof Error ? error.message : "Erreur inconnue.";
      // PHASE 1 GTIS — le run ne stagne JAMAIS en en_cours : échec du job
      // = run marqué echec avec la cause réelle (fail-soft).
      if (runId) {
        await echouerRunJob(job, runId);
      }
      executionLogger({
        requestId: "neural-training",
        userId: `job:${job.id}`,
      }).error(`Échec de l'entraînement neuronal : ${job.erreur}`);
    }
  })();

  return job;
}
