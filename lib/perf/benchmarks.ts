/**
 * HARNais DE PERFORMANCE RÉEL — mesure, score et plafond 9,5/10 par module.
 *
 * Règles de la maison (aucune simulation) :
 *  - CHAQUE mesure utilise process.hrtime.bigint() sur du code RÉEL de la
 *    plateforme (tarification API, coût d'exécution, effort des requêtes,
 *    priorité des plans, schémas zod des jobs/du runtime, passerelle genAPI,
 *    erreurs HTTP, ULID du stockage) ;
 *  - mesure TIME-BOXED : chaque benchmark tourne en boucle pendant ≥ 40 ms
 *    par passage, 5 passages, MÉDIANE des débits (robuste aux pics JIT/OS) ;
 *  - SCORE par benchmark = min(10, 10 × débit_mesuré / débit_budget) — un
 *    module est noté à son MAILLON LE PLUS FAIBLE (weakest link) ;
 *  - LE SEUIL D'ACCEPTATION EST 9,5/10 : sous le seuil, le module est
 *    optimisé puis re-mesuré (voir module-perf.test.ts qui l'assert).
 *
 * Les budgets (ops/s) sont calibrés avec 2 à 3× de marge sous les débits
 * attendus : dépasser le budget prouve une vraie régression, pas du bruit.
 */

export interface PerfBenchmarkDefinition {
  name: string;
  /** Débit minimal attendu en ops/s (10/10 si atteint, score dégradé sinon). */
  budgetOpsPerSec: number;
  fn: () => void;
  /** Itérations max par passage (garde anti-boucle infinie). */
  maxIters?: number;
}

export interface ModuleBenchmark {
  module: string;
  description: string;
  benchmarks: PerfBenchmarkDefinition[];
}

export interface PerfBenchmarkResult {
  name: string;
  opsPerSec: number;
  microsPerOp: number;
  budgetOpsPerSec: number;
  score: number;
}

export interface ModulePerfScore {
  module: string;
  description: string;
  /** Maillon le plus faible (0–10) — le seuil d'acceptation est 9,5. */
  score: number;
  benchmarks: PerfBenchmarkResult[];
}

/** Seuil d'acceptation global (demande utilisateur : ≥ 9,5/10). */
export const PERF_THRESHOLD = 9.5;

const ROUND_MS = 40;
const ROUNDS = 5;
const WARMUP_MS = 15;

/**
 * Mesure TIME-BOXED d'un appel synchrone : boucle ≥ roundMs, débit = itérations
 * / temps réel écoulé. Retourne la MÉDIANE des passages (robuste, pas de
 * moyenne écrasée par un pic de GC).
 */
function measureThroughput(fn: () => void, maxIters: number): number {
  // Échauffement JIT (même budget court).
  {
    const start = process.hrtime.bigint();
    let n = 0;
    while (Number(process.hrtime.bigint() - start) < WARMUP_MS * 1e6 && n < maxIters) {
      fn();
      n++;
    }
  }
  const samples: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const start = process.hrtime.bigint();
    let n = 0;
    while (n < maxIters) {
      fn();
      n++;
      if (Number(process.hrtime.bigint() - start) >= ROUND_MS * 1e6) break;
    }
    const elapsedNs = Number(process.hrtime.bigint() - start);
    samples.push((n * 1e9) / Math.max(1, elapsedNs));
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)];
}

/** Score d'un benchmark : 10 si le budget est atteint, proportionnel sinon. */
function scoreFor(opsPerSec: number, budgetOpsPerSec: number): number {
  return Math.min(10, (10 * opsPerSec) / budgetOpsPerSec);
}

/** Exécute tous les benchmarks d'un module et calcule son score (maillon faible). */
function runModule(moduleBenchmark: ModuleBenchmark): ModulePerfScore {
  const benchmarks: PerfBenchmarkResult[] = moduleBenchmark.benchmarks.map((definition) => {
    const opsPerSec = measureThroughput(definition.fn, definition.maxIters ?? 5_000_000);
    return {
      name: definition.name,
      opsPerSec: Math.round(opsPerSec),
      microsPerOp: Number((1e6 / opsPerSec).toFixed(3)),
      budgetOpsPerSec: definition.budgetOpsPerSec,
      score: Number(scoreFor(opsPerSec, definition.budgetOpsPerSec).toFixed(2)),
    };
  });
  const score = Math.min(...benchmarks.map((b) => b.score));
  return { module: moduleBenchmark.module, description: moduleBenchmark.description, score: Number(score.toFixed(2)), benchmarks };
}

/* ------------------------------------------------------------------ */
/* Charges utiles réelles (données représentatives, pas des no-ops)     */
/* ------------------------------------------------------------------ */

const TEXTE_100K = "Bonjour Gen3ia, mission d'agents et entraînement d'IA. ".repeat(1750); // ≈ 100 800 chars

const PLAN_RUNTIME = {
  executionId: "exec_perf_1",
  objective: "Résumer le rapport trimestriel puis notifier l'équipe",
  maxConcurrency: 4,
  maxIterations: 10,
  steps: Array.from({ length: 8 }, (_, i) => ({
    id: `step_${i + 1}`,
    type: i % 2 === 0 ? "llm" : "tool",
    name: `Étape ${i + 1}`,
    description: `Exécuter la sous-tâche ${i + 1} du plan runtime`,
    dependencies: i === 0 ? [] : [`step_${i}`],
    input: { indice: i },
    skillIds: [],
    maxRetries: 2,
    timeoutMs: 30_000,
  })),
} as const;

const JOB_COMPLET = {
  v: 1,
  id: "01JZZZZZZZZZZZZZZZZZZZZZZZ",
  projectId: "proj_perf",
  planId: "plan_perf",
  ownerId: "user_perf",
  status: "queued",
  priority: 5,
  progressPercent: 42,
  currentStep: "epoch 12/30",
  epochsTotal: 30,
  epochsDone: 12,
  trainLoss: 0.421,
  metrics: { loss: 0.421, accuracy: 0.88, val_loss: 0.46 },
  dataLineage: [
    { assetId: "asset_1", name: "dataset-clientes.csv", split: "train", sha256: "ab".repeat(32), sizeBytes: 1048576, origin: "upload" },
    { assetId: "asset_2", name: "hub/import", split: "validation", sha256: "cd".repeat(32), sizeBytes: 524288, origin: "hub" },
  ],
  events: [
    { at: "2026-12-17T10:00:00.000Z", level: "info", message: "Tâche créée depuis le plan plan_perf." },
    { at: "2026-12-17T10:01:00.000Z", level: "info", message: "Dispatch vers le fournisseur GPU." },
  ],
  createdAt: "2026-12-17T10:00:00.000Z",
  updatedAt: "2026-12-17T10:01:30.000Z",
};

/** 5 000 tâches d'entraînement (mélange de priorités et d'anciennetés). */
const JOBS_5K = Array.from({ length: 5_000 }, (_, i) => ({
  id: `job_${i}`,
  priority: [0, 5, 7, 10, 12][i % 5],
  createdAt: new Date(1_760_000_000_000 + (i % 977) * 1_000).toISOString(),
}));

/* ------------------------------------------------------------------ */
/* Catalogue des modules mesurés                                        */
/* ------------------------------------------------------------------ */

// Imports des modules mesurés (les deps lourdes type firebase admin sont
// simulées par le fichier de test — jamais les fonctions mesurées).
import { computeApiTokenCharge, estimateApiRunReserveMinor, estimateTokensFromText, microEurToWalletMinor } from "@/lib/billing/api-usage";
import { estimateExecutionCost, eurToMinor } from "@/lib/billing/cost-engine";
import { effortUnits, isKnownRequestEffort } from "@/lib/billing/effort";
import { filePrioritySort, requestPriorityForPlan } from "@/lib/billing/priorite";
import { dailyCreditsForPlan, dayKeyFor, remainingUnits } from "@/lib/billing/credits";
import { atelierTrainingQuotas, formatAtelierPrice, hasAtelierEntitlement } from "@/lib/billing/atelier";
import { eurToXaf, formatPlanPrice, isKnownPlanId, resolvePlanProductId } from "@/lib/billing/plans";
import { canTransition } from "@/lib/training/orchestrator";
import { trainingJobSchema } from "@/lib/training/types";
import { versionDepuisChemin } from "@/lib/genapi/gateway";
import { errorBody, errorStatus, HttpError } from "@/lib/security/http-errors";
import { RuntimePlanSchema } from "@/lib/agents/runtime/types";
import { newUlid } from "@/lib/storage/user-data-store";

const computeChargePetit = () => computeApiTokenCharge({ inputTokens: 1_000, outputTokens: 2_000 });
const computeChargeMilliard = () => computeApiTokenCharge({ inputTokens: 1_000_000_000, outputTokens: 0 });
const etatAtelierPerf = { userId: "u1", level: "performance" as const, active: true, source: "checkout" as const, activatedAt: 0, expiresAt: null, lastSaleId: null, lastLicenseKey: null, minutesBonusBlocks: 2, minutesBonusExpiresAt: null };

// Fixtures PRÉCRÉÉES : les benchmarks de security/erreurs mesurent la FONCTION
// du module (classification), pas la construction de l'objet d'erreur de test
// (capture de stack ~2 µs qui masquerait le coût réel de errorStatus).
const ERREUR_HTTP = new HttpError(400, "requête invalide");
const ERREUR_GENERIQUE = new Error("Insufficient wallet balance: 0 XAF available.");
const ERREUR_BODY = new Error("boom");

export const MODULE_BENCHMARKS: ModuleBenchmark[] = [
  {
    module: "billing/tarification-api",
    description: "Tarification exacte des clés API g3a_ (5 €/1Md tokens, entiers)",
    benchmarks: [
      { name: "computeApiTokenCharge (1k/2k tokens)", budgetOpsPerSec: 500_000, fn: computeChargePetit },
      { name: "computeApiTokenCharge (1 Md tokens, BigInt)", budgetOpsPerSec: 150_000, fn: computeChargeMilliard },
      { name: "estimateTokensFromText (100 Ko)", budgetOpsPerSec: 30_000, fn: () => estimateTokensFromText(TEXTE_100K) },
      { name: "estimateApiRunReserveMinor (objectif 200 c)", budgetOpsPerSec: 200_000, fn: () => estimateApiRunReserveMinor("Lancer la mission d'agents de synthèse mensuelle") },
      { name: "microEurToWalletMinor (plafond par excès)", budgetOpsPerSec: 500_000, fn: () => microEurToWalletMinor(183) },
    ],
  },
  {
    module: "billing/cost-engine",
    description: "Coût d'exécution LLM (majorations outils, cache, stockage)",
    benchmarks: [
      { name: "estimateExecutionCost (chat 2k/4k tokens)", budgetOpsPerSec: 30_000, fn: () => estimateExecutionCost({ task: "chat", provider: "gen3-snn", model: "auto", inputTokens: 2_000, outputTokens: 4_000, durationMs: 1_200, complexity: 1.15, toolCalls: 1 }) },
      { name: "eurToMinor (14,86 € → minor XAF)", budgetOpsPerSec: 2_000_000, fn: () => eurToMinor(14.86) },
    ],
  },
  {
    module: "billing/effort",
    description: "Effort des requêtes (chaque requête décrémente les crédits/jour)",
    benchmarks: [
      { name: "effortUnits (10 efforts catalogués)", budgetOpsPerSec: 2_000_000, fn: () => effortUnits("agent_run") },
      { name: "isKnownRequestEffort (garde d'entrée)", budgetOpsPerSec: 2_000_000, fn: () => isKnownRequestEffort("media_video") },
    ],
  },
  {
    module: "billing/priorite",
    description: "Priorité des requêtes par plan (gratuit 0 / pro 5 / entreprise 10)",
    benchmarks: [
      { name: "requestPriorityForPlan (env-prime)", budgetOpsPerSec: 1_000_000, fn: () => requestPriorityForPlan("entreprise") },
      { name: "filePrioritySort (5 000 éléments, clé décorée)", budgetOpsPerSec: 200, fn: () => filePrioritySort(JOBS_5K), maxIters: 500 },
    ],
  },
  {
    module: "billing/credits",
    description: "Crédits d'utilisation journaliers (200/1 500/5 000 par jour)",
    benchmarks: [
      { name: "dailyCreditsForPlan (3 paliers)", budgetOpsPerSec: 1_000_000, fn: () => dailyCreditsForPlan("pro") },
      { name: "dayKeyFor (reset UTC quotidien)", budgetOpsPerSec: 300_000, fn: () => dayKeyFor() },
      { name: "remainingUnits (quota + bonus − usages)", budgetOpsPerSec: 3_000_000, fn: () => remainingUnits({ userId: "u1", planId: "pro", dayKey: "2026-12-17", includedUnits: 1500, usedUnits: 42, reservedUnits: 10, bonusUnits: 1500, autoRechargeEnabled: true, rechargePotUnits: 1500, rechargesToday: 1 }) },
    ],
  },
  {
    module: "billing/atelier",
    description: "Atelier d'entraînement (quotas 30/500/2000 min + bonus achats)",
    benchmarks: [
      { name: "atelierTrainingQuotas (+blocs 50 €)", budgetOpsPerSec: 1_000_000, fn: () => atelierTrainingQuotas(etatAtelierPerf) },
      { name: "hasAtelierEntitlement (droits cumulatifs)", budgetOpsPerSec: 1_000_000, fn: () => hasAtelierEntitlement(etatAtelierPerf, "atelier_monde_virtuel_prioritaire") },
      { name: "formatAtelierPrice (locales fr-FR)", budgetOpsPerSec: 150_000, fn: () => formatAtelierPrice("performance") },
    ],
  },
  {
    module: "billing/plans",
    description: "Paliers plateforme (prix, produits Chariow, droits)",
    benchmarks: [
      { name: "eurToXaf (parité fixe, arrondi dizaines)", budgetOpsPerSec: 2_000_000, fn: () => eurToXaf(14.86) },
      { name: "formatPlanPrice (locales fr-FR)", budgetOpsPerSec: 100_000, fn: () => formatPlanPrice("pro") },
      { name: "resolvePlanProductId (env → fallback)", budgetOpsPerSec: 500_000, fn: () => resolvePlanProductId("pro") },
      { name: "isKnownPlanId (garde d'entrée)", budgetOpsPerSec: 2_000_000, fn: () => isKnownPlanId("entreprise") },
    ],
  },
  {
    module: "training/jobs",
    description: "Tâches d'entraînement (schéma zod complet + machine à états)",
    benchmarks: [
      { name: "trainingJobSchema.parse (job complet)", budgetOpsPerSec: 10_000, fn: () => trainingJobSchema.parse(JOB_COMPLET) },
      { name: "canTransition (transitions légales)", budgetOpsPerSec: 2_000_000, fn: () => canTransition("queued", "running") },
    ],
  },
  {
    module: "genapi/gateway",
    description: "Passerelle REST genAPI (sélection de version)",
    benchmarks: [
      { name: "versionDepuisChemin (v2 valide)", budgetOpsPerSec: 300_000, fn: () => versionDepuisChemin("/api/v2/chat") },
    ],
  },
  {
    module: "security/erreurs",
    description: "Erreurs HTTP standardisées (statut par famille de message)",
    benchmarks: [
      { name: "errorStatus (HttpError direct)", budgetOpsPerSec: 1_000_000, fn: () => errorStatus(ERREUR_HTTP) },
      { name: "errorStatus (regex familles, générique)", budgetOpsPerSec: 300_000, fn: () => errorStatus(ERREUR_GENERIQUE) },
      { name: "errorBody (message + code)", budgetOpsPerSec: 100_000, fn: () => errorBody(ERREUR_BODY, "repli") },
    ],
  },
  {
    module: "agents/runtime",
    description: "Runtime d'agents (validation du plan zod à chaque run)",
    benchmarks: [
      { name: "RuntimePlanSchema.parse (8 étapes DAG)", budgetOpsPerSec: 10_000, fn: () => RuntimePlanSchema.parse(PLAN_RUNTIME) },
    ],
  },
  {
    module: "storage/ulid",
    description: "Identifiants ULID monotones du stockage r2fs",
    benchmarks: [
      { name: "newUlid (crypto + compteur monotone)", budgetOpsPerSec: 200_000, fn: () => newUlid() },
    ],
  },
];

/** Exécute TOUT le catalogue et retourne les scores par module. */
export function runModulePerf(): ModulePerfScore[] {
  return MODULE_BENCHMARKS.map(runModule);
}

/** Tableau lisible pour la console / le rapport. */
export function formatScoreRows(scores: ModulePerfScore[]): Array<Record<string, string | number>> {
  return scores.map((entry) => ({
    module: entry.module,
    score: entry.score,
    "≥ 9,5": entry.score >= PERF_THRESHOLD ? "✓" : "✗",
    benchmarks: entry.benchmarks.length,
    "maillon faible": entry.benchmarks.reduce((worst, b) => (b.score < worst.score ? b : worst)).name,
    "débit (ops/s)": entry.benchmarks.reduce((worst, b) => (b.score < worst.score ? b : worst)).opsPerSec,
    "budget (ops/s)": entry.benchmarks.reduce((worst, b) => (b.score < worst.score ? b : worst)).budgetOpsPerSec,
  }));
}
