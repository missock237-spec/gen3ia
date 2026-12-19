/* ------------------------------------------------------------------ */
/* VERROU C1 — boucle instrumentée du domaine code : réplique EXACTEMENT
 * entrainement-code-boucle (génération 25k/famille seed 20261219,
 * ingestion par lots de 2 000) puis rejoue les 64 questions de
 * l'épreuve C1 avec trace complet pour CHAQUE échec : coupures de
 * gardes (GEN3_TRACE_TOKEN = l'exemple discriminant de l'instance) +
 * podium lexical + verdict resoudre vs cortex.repondre.
 * But : les 7 échecs résiduels de C1 (89,06 % — refus pgcd + sorties
 * fausses) malgré le bypass de reposé exact de session 7.            */
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { genererPairesCode, type PaireCode } from "@/lib/entrainement-masse/gabarits-code";
import { resoudre } from "@/lib/entrainement-masse/resolveur";
import { runInNewContext } from "node:vm";

function executerCode(code: string): { sortie: string | null; levee: boolean } {
  let sortie: string | null = null;
  const sandbox = { console: { log: (x: unknown): void => { sortie = String(x); } } };
  try {
    runInNewContext(code, sandbox, { timeout: 500 });
    return { sortie, levee: false };
  } catch {
    return { sortie: null, levee: true };
  }
}

async function main(): Promise<void> {
  const parFamille = 25_000;
  const seed = 20261219;
  const cortex = new CortexLangagierGen3();
  const paires = genererPairesCode(parFamille, seed);
  console.info(`générées : ${paires.length}`);
  const TAILLE_LOT = 2_000;
  for (let i = 0; i < paires.length; i += TAILLE_LOT) {
    cortex.apprendre(paires.slice(i, i + TAILLE_LOT));
    if (global.gc && i % 20_000 === 0) global.gc();
  }
  const interne = cortex as unknown as { paires: unknown[] };
  console.info(`moteur=${interne.paires.length}`);

  // Les 64 questions C1 (même sélection que l'épreuve).
  const catalogue = genererPairesCode(4, seed);
  const parMotif = new Map<string, PaireCode>(paires.map((p) => [p.motif, p]));
  interface Echec { question: string; exemple: string; outil: string | null; refus: boolean; texte: string; attendu: string; famille: string }
  const echecs: Echec[] = [];
  let reussies = 0;
  for (let i = 0; i < 64 && i < catalogue.length; i += 1) {
    const paire = catalogue[(i * 97) % catalogue.length];
    const reponse = resoudre(paire.motif, cortex, new Map(), { autoriserWeb: false });
    if (!reponse.refus && reponse.outil === "corpus") {
      const execution = executerCode(reponse.texte);
      if (!execution.levee && execution.sortie !== null && execution.sortie === paire.attendu) {
        reussies += 1;
        continue;
      }
    }
    const repCortex = cortex.repondre(paire.motif);
    const mExemple = paire.motif.match(/Exemple : (.+?)\.\s*$/);
    const exemple = mExemple ? mExemple[1] : paire.motif.slice(20, 40);
    echecs.push({
      question: paire.motif,
      exemple,
      outil: reponse.outil,
      refus: Boolean(reponse.refus),
      texte: reponse.texte,
      attendu: paire.attendu,
      famille: paire.famille,
    });
    void repCortex;
  }
  console.info(`\n=== C1 : ${reussies}/64 (${((reussies / 64) * 100).toFixed(2)}%) — ${echecs.length} échecs ===`);
  for (const e of echecs) {
    const reponseComplete = resoudre(e.question, cortex, new Map(), { autoriserWeb: false });
    const exec = executerCode(reponseComplete.texte);
    console.info(`\n── ÉCHEC : "${e.question.slice(0, 90)}"`);
    console.info(`    famille=${e.famille} attendu=${e.attendu} outil=${e.outil} refus=${e.refus}`);
    console.info(`    texte complet (${reponseComplete.texte.length} car.): ${JSON.stringify(reponseComplete.texte.slice(0, 600))}`);
    console.info(`    exécution: levee=${exec.levee} sortie=${JSON.stringify(exec.sortie)} — copie apprise=${JSON.stringify((parMotif.get(e.question)?.reponse ?? "?").slice(-90))}`);
    // Trace ciblé : toutes les coupures + podium pour l'instance (le
    // discriminant lexical = l'exemple unique de l'instance).
    process.env.GEN3_TRACE_TOKEN = e.exemple.toLowerCase().slice(0, 30);
    const retrace = cortex.repondre(e.question);
    console.info(`    recortex=${retrace ? `s=${retrace.score.toFixed(2)} th=${retrace.theme} motif="${(retrace.motifGagnant ?? "?").slice(0, 60)}"` : "NULL"}`);
    delete process.env.GEN3_TRACE_TOKEN;
    // La paire apprise correspondante existe-t-elle ?
    const apprise = parMotif.get(e.question);
    console.info(`    paire apprise: ${apprise ? `OUI (famille=${apprise.famille})` : "ABSENTE"}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
