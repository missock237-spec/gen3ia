#!/usr/bin/env node
/**
 * WORKER GCKE — processus indépendant du backend Next.js (pm2 sur VPS).
 *
 * Rôle : traiter la file gcke_jobs en continu sans JAMAIS consommer la
 * RAM du serveur principal (processus séparé, heap Node bornée ci-dessous).
 *
 * Lancement (VPS) :
 *   GCKE_SERVICE_SECRET=… node --max-old-space-size=256 scripts/gcke-worker.mjs
 *   pm2 start scripts/gcke-worker.mjs --name gcke-worker --max-memory-restart 300M
 *
 * Le worker ne charge AUCUN route Next : il instancie GckeService via
 * tsx (déjà disponible via next/tsx toolchain ? non — il utilise le loader
 * tsx si présent, sinon il doit être transpilé). Conformité dépôt : le
 * projet n'émét pas de build runtime pour les scripts ; on utilise
 * `node --experimental-strip-types` (Node ≥ 22) ou `npx tsx`.
 */

const args = process.argv.slice(2);
const once = args.includes("--once");
const intervalleMs = Number(process.env.GCKE_WORKER_INTERVALLE_MS ?? 30_000);

async function main() {
  const { getGckeService } = await import("../lib/gcke/service.ts").catch(() => import("../lib/gcke/service.js"));
  const service = getGckeService();
  const orphelines = await service.pipeline.reprendreOrphelines();
  if (orphelines > 0) console.log(`[gcke-worker] ${orphelines} tâche(s) orpheline(s) reprise(s)`);

  const unCycle = async () => {
    let traitées = 0;
    for (let i = 0; i < 5; i += 1) {
      const résultat = await service.pipeline.cycle();
      if (résultat !== "tache_traitee") break;
      traitées += 1;
    }
    const ram = Math.round(process.memoryUsage().rss / 1024 / 1024);
    console.log(`[gcke-worker] ${traitées} tâche(s) traitée(s) — RSS ${ram} Mo`);
    return traitées;
  };

  if (once) {
    const n = await unCycle();
    console.log(`[gcke-worker] --once terminé (${n} traitée(s))`);
    process.exit(0);
  }

  console.log(`[gcke-worker] démarré (intervalle ${intervalleMs} ms, heap max 256 Mo)`);
  setInterval(() => {
    void unCycle().catch((e) => console.error(`[gcke-worker] erreur cycle: ${e.message}`));
  }, intervalleMs);
}

main().catch((e) => {
  console.error(`[gcke-worker] fatal: ${e.message}`);
  process.exit(1);
});
