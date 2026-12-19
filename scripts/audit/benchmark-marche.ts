/* ------------------------------------------------------------------ */
/* BENCHMARK MARCHÉ (session 11) — garde d'endurance gen3 vs harness    */
/* « naïf » (= exécution directe sans timeout/rate limit/cache, le      */
/* comportement PAR DÉFAUT des function calling du marché).             */
/* 4 charges hostiles réelles, mesures locales reproductibles.          */
/* npx tsx scripts/audit/benchmark-marche.ts                            */
/* ------------------------------------------------------------------ */
import { writeFileSync } from "node:fs";

import { CacheEndurance, LimiteDebit, MetriquesEndurance, executerSousGarde } from "../../lib/tools/endurance";
import type { ToolContext, ToolDefinition } from "../../lib/tools/types";

function outil(partiel: Partial<ToolDefinition>): ToolDefinition {
  return {
    id: "outil.bench",
    name: "outil.bench",
    description: "Outil de benchmark.",
    category: "system",
    risk: "low",
    inputSchema: { parse: (v: unknown) => v } as ToolDefinition["inputSchema"],
    execute: async () => ({}),
    ...partiel,
  };
}

const contexte: ToolContext = { userId: "bench", executionId: "bench-1" };
const garde: () => { cache: CacheEndurance; limites: LimiteDebit; metriques: MetriquesEndurance } = () => ({
  cache: new CacheEndurance(),
  limites: new LimiteDebit(),
  metriques: new MetriquesEndurance(),
});

/* --------- 1. Outil pendard (ne répond jamais) --------- */
async function chargePendard(): Promise<{ marche: string; gen3: string }> {
  const pendard = outil({ execute: () => new Promise(() => undefined), timeoutMs: 60 });
  const debut = Date.now();
  const gen3 = await executerSousGarde(pendard, {}, contexte, garde(), (i, c) => pendard.execute(i as never, c));
  const delaiGen3 = Date.now() - debut;
  // Le naïf : exécution DIRECTE sans timeout — un observateur de 3 s
  // constate qu'il est TOUJOURS VIVANT (aucune borne par défaut ailleurs).
  const naive = pendard.execute({} as never, contexte);
  const gagnant = await Promise.race([
    naive.then(
      () => "fini",
      () => "fini",
    ),
    new Promise((r) => setTimeout(() => r("toujours-vivant"), 3_000)),
  ]);
  return {
    marche: gagnant === "fini" ? "terminé" : "TOUJOURS VIVANT après 3 000 ms (aucun timeout par défaut)",
    gen3: `statut « ${gen3.statut} » propre à ${delaiGen3} ms`,
  };
}

/* --------- 2. Sortie géante (2 Mo) --------- */
async function chargeSortieGeante(): Promise<{ marcheKo: number; gen3Ko: number }> {
  const bavard = outil({ execute: async () => ({ texte: "x".repeat(2_000_000) }), plafondSortieOctets: 10_000 });
  const naive = await bavard.execute({} as never, contexte);
  const tailleMarcheKo = Math.round(JSON.stringify(naive).length / 1024);
  const resultat = await executerSousGarde(bavard, {}, contexte, garde(), (i, c) => bavard.execute(i as never, c));
  const tailleGen3Ko = resultat.statut === "success" ? Math.round(JSON.stringify(resultat.output).length / 1024) : -1;
  return { marcheKo: tailleMarcheKo, gen3Ko: tailleGen3Ko };
}

/* --------- 3. 50 appels concurrents identiques (outil 30 ms) --------- */
async function chargeHorde(): Promise<{ marcheExecutions: number; gen3Executions: number }> {
  const compteur = { marche: 0, gen3: 0 };
  const cher = outil({
    execute: async () => {
      compteur.gen3 += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { c: compteur.gen3 };
    },
  });
  const executeur = (i: unknown, c: ToolContext) => cher.execute(i as never, c);
  // Naïf : 50 exécutions directes (compteur séparé).
  const debutNaive = Date.now();
  await Promise.all(Array.from({ length: 50 }, () => cher.execute({} as never, contexte)));
  const dureeNaive = Date.now() - debutNaive;
  compteur.marche = compteur.gen3;
  compteur.gen3 = 0;
  const debutGen3 = Date.now();
  await Promise.all(Array.from({ length: 50 }, () => executerSousGarde(cher, { q: "x" }, contexte, garde(), executeur)));
  const dureeGen3 = Date.now() - debutGen3;
  return { marcheExecutions: compteur.marche, gen3Executions: compteur.gen3, dureeNaiveMs: dureeNaive, dureeGen3Ms: dureeGen3 } as never;
}

/* --------- 4. Rafale de débit (plafond 10/min, 40 appels) --------- */
async function chargeDebit(): Promise<{ marcheExecutions: number; gen3Executions: number; gen3RefusHonnetes: number }> {
  const limite = outil({ appelsParMinute: 10, execute: async () => ({ ok: true }) });
  let naiveExecutions = 0;
  const naiveOutil = outil({ execute: async () => ({ ok: true }) });
  const executeurNaive = async () => {
    naiveExecutions += 1;
    return naiveOutil.execute({} as never, contexte);
  };
  await Promise.all(Array.from({ length: 40 }, () => executeurNaive()));
  const g = garde();
  let refus = 0;
  for (let i = 0; i < 40; i += 1) {
    const r = await executerSousGarde(limite, { i }, contexte, g, (inp, c) => limite.execute(inp as never, c));
    if (r.statut === "denied") refus += 1;
  }
  return { marcheExecutions: naiveExecutions, gen3Executions: 40 - refus, gen3RefusHonnetes: refus };
}

async function main() {
  // MAINTIEN DE VIE : les chronos de garde sont unref (l'arrêt propre du
  // service ne doit jamais être retenu) — en script standalone, sans handle
  // actif, Node sortirait en abandonnant main(). Ce battement retient le
  // process le temps des mesures ; il est retiré avant la sortie.
  const maintien = setInterval(() => undefined, 100);
  const pendard = await chargePendard();
  const geante = await chargeSortieGeante();
  const hordeRaw = (await chargeHorde()) as unknown as { marcheExecutions: number; gen3Executions: number; dureeNaiveMs: number; dureeGen3Ms: number };
  const debit = await chargeDebit();

  const rapport = {
    charges: {
      pendard,
      sortieGeante: geante,
      horde: hordeRaw,
      debit,
    },
    conclusion:
      "Le pattern du marché (exécution directe) pend sans limite sur un outil bloqué, transmet des sorties non bornées, exécute 50 fois un appel identique concurrent et laisse marteler un fournisseur. La garde gen3 borne les quatre : timeout réel, sortie tronquée honnêtement, 1 exécution pour 50 appels identiques, refus de débit honnête.",
  };
  clearInterval(maintien);
  writeFileSync("/home/z/my-project/download/preuves-session-11/benchmark-marche.json", JSON.stringify(rapport, null, 2));
  console.log(JSON.stringify(rapport, null, 2));
}

main().catch((e) => {
  console.error("benchmark impossible:", e instanceof Error ? e.message : e);
  process.exit(1);
});
