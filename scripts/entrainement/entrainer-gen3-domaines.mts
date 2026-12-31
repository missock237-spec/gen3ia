/**
 * ENTRAÎNEMENT GEN3 PAR DOMAINE — réel, progressif, avec garde-fou.
 *
 * 1) nourrit le corpus réel du moteur (public/llms-full.txt) avec les
 *    données Kaggle du domaine (déjà converties en paires) ;
 * 2) mesure la MAÎTRISE avant (simulerMaitriseAvecRappel — précision du
 *    cortex sur les scénarios du monde) ;
 * 3) lancerEntrainement({source:"complet"}) — mise à jour RÉELLE des poids
 *    du SNN (epochs réelles, cycles réels) ;
 * 4) mesure la maîtrise APRÈS + non-régression : la maîtrise ne doit PAS
 *    baisser (garde-fou). Journal JSONL du domaine.
 *
 * Usage: NODE_OPTIONS="--conditions=react-server" npx tsx scripts/entrainement/entrainer-gen3-domaines.mts <slug>
 */
import { appendFileSync, mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "../../lib/neural/runtime";
import { lancerEntrainement, getJobEnCours, getDernierJob } from "../../lib/neural/training/job";
import { simulerMaitriseAvecRappel } from "../../lib/agent-entraineur/maitrise";

const RACINE = process.cwd();

function nourrirCorpus(slug: string): number {
  const dossier = join(RACINE, "var", "corpus", "domaines");
  if (!existsSync(dossier)) return 0;
  const fichier = join(dossier, `${slug}-paires.jsonl`);
  if (!existsSync(fichier)) return 0;
  const lignes = readFileSync(fichier, "utf8").split("\n").filter(Boolean).slice(0, 5000);
  const reponses = lignes
    .map((l) => {
      try {
        return (JSON.parse(l) as { reponse: string }).reponse;
      } catch {
        return "";
      }
    })
    .filter((r) => r.length > 12)
    .slice(0, 3000);
  if (reponses.length === 0) return 0;
  const doc = `# Domaine Kaggle ${slug} (kaggle:therohk/million-headlines)\n${reponses.join("\n")}\n`;
  appendFileSync(join(RACINE, "public", "llms-full.txt"), doc, "utf8");
  return reponses.length;
}

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function attendreFin(timeoutMs = 900_000): Promise<{ statut: string; accuracy: number; echantillons: number }> {
  const t0 = Date.now();
  while (getJobEnCours() !== null) {
    if (Date.now() - t0 > timeoutMs) return { statut: "timeout", accuracy: getDernierJob()?.accuracyCourante ?? 0, echantillons: getDernierJob()?.nbEchantillons ?? 0 };
    await dormir(500); // poll léger SANS bloquer la boucle d'événements (le job progresse entre les ticks)
  }
  const j = getDernierJob();
  return { statut: j?.status ?? "termine", accuracy: j?.accuracyCourante ?? 0, echantillons: j?.nbEchantillons ?? 0 };
}

async function main(): Promise<void> {
  const slug = process.argv[2] ?? "titres-actualites";
  const runtime = getNeuralRuntime();
  const cortex = runtime.cortex;

  const avant = simulerMaitriseAvecRappel([], cortex as unknown as { repondre(q: string): { score: number } | null | undefined });
  console.log(`AVANT  — scenarios: ${avant.scenariosTotal}, réussis: ${avant.scenariosReussis}, taux: ${avant.tauxMaitrise.toFixed(3)}`);

  const nDoc = nourrirCorpus(slug);
  console.log(`corpus nourri: ${nDoc} entrées du domaine ${slug}`);

  const job = lancerEntrainement({ source: "complet", epochs: 2, maxTotal: 4000, maxParDomaine: 200 });
  console.log(`entraînement lancé (${job.id.slice(0, 8)}, ${job.epochs} epochs, source complet)...`);
  const fin = await attendreFin();
  console.log(`APRÈS entraînement — statut: ${fin.statut}, accuracy: ${fin.accuracy.toFixed(3)}, échantillons: ${fin.echantillons}`);

  const apres = simulerMaitriseAvecRappel([], cortex as unknown as { repondre(q: string): { score: number } | null | undefined });
  console.log(`APRÈS  — scenarios: ${apres.scenariosTotal}, réussis: ${apres.scenariosReussis}, taux: ${apres.tauxMaitrise.toFixed(3)}`);

  const gardeFou = apres.tauxMaitrise >= avant.tauxMaitrise;
  console.log(`GARDE-FOU: maîtrise ${gardeFou ? "CONSERVÉE/AMÉLIORÉE ✓" : "RÉGRÉSSION ✗"}`);

  const journal = {
    date: new Date().toISOString(),
    domaine: slug,
    docNourris: nDoc,
    job: { statut: fin.statut, accuracy: fin.accuracy, echantillons: fin.echantillons, epochs: job.epochs },
    maitrise_avant: avant.tauxMaitrise,
    maitrise_apres: apres.tauxMaitrise,
    garde_fou_ok: gardeFou,
  };
  const dossierJournal = join(RACINE, "var", "entrainement");
  mkdirSync(dossierJournal, { recursive: true });
  appendFileSync(join(dossierJournal, "domaines-journal.jsonl"), JSON.stringify(journal) + "\n", "utf8");
  writeFileSync(join(dossierJournal, "dernier-domaine.json"), JSON.stringify(journal, null, 1), "utf8");
  if (!gardeFou) process.exit(1);
}

void main();
