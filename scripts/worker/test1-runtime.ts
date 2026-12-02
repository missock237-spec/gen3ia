/**
 * TEST 1 — RUNTIME INDÉPENDANT : le cerveau GEN3 démarre depuis un
 * processus Node.js pur (tsx), sans cycle de rendu Next.js ni erreur
 * server-only. Vérifie aussi l'initialisation et le chargement du
 * cerveau persisté.
 *
 * Usage : npx tsx --tsconfig scripts/worker/tsconfig.json scripts/worker/test1-runtime.ts
 */
import { getNeuralRuntime, sauvegarderCerveauRuntime } from "../../lib/neural/runtime";
import { existsSync } from "node:fs";

async function main() {
  const debut = Date.now();
  const runtime = getNeuralRuntime();
  const dureeMs = Date.now() - debut;

  // Vérifications réelles d'initialisation.
  const synapses = runtime.reseau.synapses.length;
  const neurones = runtime.reseau.config.taille ?? runtime.reseau.synapses.length;
  const brain = existsSync("var/neural/brain-v1.json");

  console.log(`[TEST1] OK — runtime initialisé en ${dureeMs} ms`);
  console.log(`[TEST1] neurones : ${neurones} · synapses chargées : ${synapses}`);
  console.log(`[TEST1] cerveau persisté présent : ${brain ? "oui (rechargé)" : "non (réseau seedé neuf)"}`);
  console.log(`[TEST1] composants : espace=${!!runtime.espace} noyau=${!!runtime.noyau} cortex=${!!runtime.cortex} hippocampe=${!!runtime.hippocampe} superviseur=${!!runtime.superviseur} engine=${!!runtime.engine}`);

  // Sauvegarde de contrôle (preuve que le runtime peut écrire l'état).
  const ok = await sauvegarderCerveauRuntime();
  console.log(`[TEST1] sauvegarde de contrôle : ${ok ? "OK" : "ÉCHOUÉE"}`);
  if (!ok) process.exit(1);
}
main().catch((e) => { console.error("[TEST1] ÉCHEC :", e instanceof Error ? e.message : e); process.exit(1); });
