/**
 * PLASTICITÉ CONTINUE GEN3 — daemon de modification PERMANENTE des poids.
 *
 * Boucle : textes réels (corpus du dépôt + domaines Kaggle) → encodeText
 * (registre mis à jour) → reseau.step() → mise à jour Hebbienne RÉELLE des
 * synapses à chaque tour. Toutes les CHECKPOINT_TOUS_MISES_A_JOUR mises à
 * jour : sauvegarde du cerveau (sauvegarderCerveauRuntime) + garde-fou de
 * précision (maitrise ≥ référence − tolérance, sinon arrêt propre avec
 * alerte — la plasticité ne doit JAMAIS dégrader la précision).
 *
 * HONNÊTETÉ & ÉNERGIE : le système de réduction d'énergie du SNN est
 * inchangé (les budgets/caps internes s'appliquent à chaque step) ; le
 * daemon n'ajoute aucun contournement. Journal JSONL de chaque tour.
 *
 * Usage: NODE_OPTIONS="--conditions=react-server" npx tsx scripts/entrainement/plasticite-continue.mts [--minutes 10]
 * Arrêt propre : Ctrl-C (SIGINT) → sauvegarde finale.
 */
import { appendFileSync, mkdirSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { getNeuralRuntime } from "../../lib/neural/runtime";
import { encodeText } from "../../lib/neural/encoding/text-encoder";
import { sauvegarderCerveauRuntime } from "../../lib/neural/runtime";
import { simulerMaitriseAvecRappel } from "../../lib/agent-entraineur/maitrise";

const MIN_PAR_DEFAUT = 10;
const CHECKPOINT_TOUS_MISES_A_JOUR = 250;
const TOLERANCE_MAITRISE = 0.05;

function textesRecents(): string[] {
  const out: string[] = [];
  const dossierCorpus = join(process.cwd(), "var", "corpus", "domaines");
  if (existsSync(dossierCorpus)) {
    for (const nom of readdirSync(dossierCorpus)) {
      if (!nom.endsWith("-paires.jsonl")) continue;
      for (const ligne of readFileSync(join(dossierCorpus, nom), "utf8").split("\n").slice(0, 300)) {
        try {
          out.push((JSON.parse(ligne) as { reponse: string }).reponse);
        } catch {
          // ligne corrompue ignorée
        }
      }
    }
  }
  if (out.length === 0) {
    const corpus = join(process.cwd(), "public", "llms-full.txt");
    if (existsSync(corpus)) {
      out.push(...readFileSync(corpus, "utf8").split("\n").filter((l) => l.length > 20).slice(0, 500));
    }
  }
  return out;
}

async function main(): Promise<void> {
  const minutes = Number(process.argv[process.argv.indexOf("--minutes") + 1] ?? MIN_PAR_DEFAUT) || MIN_PAR_DEFAUT;
  const fin = Date.now() + minutes * 60_000;
  const runtime = getNeuralRuntime();
  const textes = textesRecents();
  if (textes.length === 0) {
    console.error("aucun texte disponible — daemon arrêté");
    process.exit(1);
  }
  const ref = simulerMaitriseAvecRappel([], runtime.cortex as unknown as { repondre(q: string): { score: number } | null | undefined });
  console.log(`PLASTICITÉ CONTINUE — référence maitrise: ${ref.tauxMaitrise.toFixed(3)}, ${textes.length} textes, budget ${minutes} min`);

  let tours = 0;
  let spikesTotal = 0;
  let arret = "budget";
  const journalPath = join(process.cwd(), "var", "entrainement", "plasticite-continue.jsonl");
  mkdirSync(join(process.cwd(), "var", "entrainement"), { recursive: true });

  const arretPropre = (): void => {
    console.log(`arrêt: ${arret} — ${tours} mises à jour, ${spikesTotal} spikes`);
    appendFileSync(journalPath, JSON.stringify({ date: new Date().toISOString(), arret, tours, spikesTotal }) + "\n", "utf8");
    process.exit(0);
  };
  process.on("SIGINT", () => {
    arret = "signal";
    void sauvegarderCerveauRuntime().then(arretPropre);
  });

  while (Date.now() < fin) {
    const texte = textes[tours % textes.length]!;
    const encodage = encodeText(texte, { majRegistre: true });
    const spikes = runtime.reseau.step(encodage.inputs, tours + 1);
    spikesTotal += spikes.length;
    tours++;

    if (tours % CHECKPOINT_TOUS_MISES_A_JOUR === 0) {
      const check = simulerMaitriseAvecRappel([], runtime.cortex as unknown as { repondre(q: string): { score: number } | null | undefined });
      appendFileSync(
        journalPath,
        JSON.stringify({ date: new Date().toISOString(), tours, spikesTotal, maitrise: check.tauxMaitrise, reference: ref.tauxMaitrise }) + "\n",
        "utf8",
      );
      console.log(`checkpoint @${tours}: spikes=${spikesTotal}, maitrise=${check.tauxMaitrise.toFixed(3)} (ref ${ref.tauxMaitrise.toFixed(3)})`);
      if (check.tauxMaitrise < ref.tauxMaitrise - TOLERANCE_MAITRISE) {
        arret = `garde-fou (maitrise ${check.tauxMaitrise.toFixed(3)} < ${ref.tauxMaitrise.toFixed(3)} − ${TOLERANCE_MAITRISE})`;
        await sauvegarderCerveauRuntime();
        arretPropre();
        return;
      }
      await sauvegarderCerveauRuntime();
    }
  }
  await sauvegarderCerveauRuntime();
  arretPropre();
}

void main();
