/**
 * AGENT ENTRAÎNEUR — exécution réelle du cycle complet (boucle continue).
 *
 *   npx tsx scripts/run-agent-entraineur.ts --cycles 3
 *
 * Transport de récolte : z-ai CLI (web_search réel) quand disponible —
 * sinon le corpus canonique du dépôt prend le relais AUTOMATIQUEMENT
 * (aucun cycle ne s'arrête faute de réseau). Journal JSONL réel par cycle.
 */
import { boucleContinue } from "../lib/agent-entraineur/cycle";

const args = process.argv.slice(2);
const arg = (nom: string, defaut: string): string => {
  const i = args.indexOf(`--${nom}`);
  return i >= 0 ? args[i + 1] : defaut;
};
const cycles = Math.max(1, Number(arg("cycles", "2")));
const journal = arg("journal", "var/agent-entraineur/journal.jsonl");

async function main(): Promise<void> {
console.log(`AGENT ENTRAÎNEUR GEN3 — boucle continue : ${cycles === 0 ? "INFINI (production)" : cycles} cycle(s)`);
const t0 = Date.now();
try {
  const resultats = await boucleContinue({ maxCycles: cycles || undefined, journal });
  for (const c of resultats) {
    console.log(JSON.stringify({
      cycle: c.cycle,
      traceId: c.traceId,
      dureeMs: c.dureeMs,
      etape1_lacunes: c.etape1.lacunes,
      etape1_maturite: c.etape1.maturite,
      etape2_recolte: c.etape2,
      etape3_entrainement: c.etape3,
      etape4_monde: { scenarios: c.etape4.scenariosTotal, reussis: c.etape4.scenariosReussis, taux: c.etape4.tauxMaitrise, rappels: c.etape4.rappels.length, exercices: c.etape4.exercicesEcrits, maitriseComplete: c.etape4.maitriseComplete },
      etape5_questions: c.etape5.questionsEcrits,
      etape5_projection: c.etape5.projectionVolumes,
    }));
  }
  console.log(`FIN: ${resultats.length} cycle(s) en ${((Date.now() - t0) / 1000).toFixed(1)} s — le système relance le cycle suivant immédiatement (boucle continue).`);
} catch (e) {
  console.error("AGENT KO:", (e as Error).message);
  process.exit(1);
}
}
main().catch((e) => { console.error("FATAL:", (e as Error).message); process.exit(1); });
