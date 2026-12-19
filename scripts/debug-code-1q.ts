/* DEBUG CODE — pourquoi resolution-code échoue alors que execution-code
 * est à 100 % ? Pour 3 demandes : la réponse brute du moteur, son
 * exécution, la sortie vs l'attendu de l'instance demandée. */
import { runInNewContext } from "node:vm";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { genererPairesCode } from "@/lib/entrainement-masse/gabarits-code";
import { resoudre } from "@/lib/entrainement-masse/resolveur";

const catalogue = genererPairesCode(4, 20261219);
const cortex = new CortexLangagierGen3();
for (let i = 0; i < catalogue.length; i += 100) cortex.apprendre(catalogue.slice(i, i + 100));
console.info(`moteur=${(cortex as unknown as { paires: { length: number } }).paires.length}`);

for (const indice of [0, 1, 97, 200]) {
  const paire = catalogue[indice];
  const reponse = resoudre(paire.motif, cortex, new Map(), { autoriserWeb: false });
  let sortie: string | null = null;
  let levee = false;
  try {
    const sandbox = { console: { log: (x: unknown): void => { sortie = String(x); } } };
    runInNewContext(reponse.texte, sandbox, { timeout: 500 });
  } catch (e) { levee = true; console.info(`  lève: ${String(e).slice(0, 80)}`); }
  console.info(`[${indice}] famille=${paire.famille} outil=${reponse.outil} refus=${String(reponse.refus ?? false)}`);
  console.info(`  attendu="${paire.attendu}" sortie=${JSON.stringify(sortie)} levee=${levee}`);
  console.info(`  motif="${paire.motif.slice(0, 80)}"`);
  console.info(`  réponse="${reponse.texte.slice(0, 120).replace(/\n/g, "\\n")}"`);
}
