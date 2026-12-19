/* ------------------------------------------------------------------ */
/* BOUCLE CODE GEN3 — le procédé d'entraînement complet appliqué au    */
/* domaine de la GÉNÉRATION DE CODE (même architecture que la boucle   */
/* corpus : génération massivement parallèle → ingestion en flux par   */
/* lots → épreuves réelles → verdict honnête).                         */
/*   Étape 1 : génération déterministe des instances (16 familles × N) */
/*   Étape 2 : ingestion par lots de 2 000 (mode corpus)               */
/*   Étape 3 : épreuves C1/C2/C3 (exécution node:vm, seuil 98,59)      */
/*   Étape 4 : journal JSONL persisté                                  */
/* ------------------------------------------------------------------ */
import { appendFileSync, mkdirSync, existsSync } from "node:fs";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { genererPairesCode } from "@/lib/entrainement-masse/gabarits-code";
import { executerEpreuvesCode } from "@/lib/entrainement-masse/epreuves-code";

const args = process.argv.slice(2);
const valeur = (cle: string, defaut: number): number => {
  const indice = args.indexOf(`--${cle}`);
  return indice >= 0 && Number(args[indice + 1]) > 0 ? Number(args[indice + 1]) : defaut;
};
const parFamille = valeur("par-famille", 25_000);
const seed = valeur("seed", 20261219);

async function main() {
  const debut = Date.now();
  const cortex = new CortexLangagierGen3();
  console.info(`génération code : 16 familles × ${parFamille} instances…`);
  const paires = genererPairesCode(parFamille, seed);
  console.info(`générées : ${paires.length} en ${((Date.now() - debut) / 1000).toFixed(1)}s`);

  const TAILLE_LOT = 2_000;
  let ingerees = 0;
  let doublons = 0;
  for (let i = 0; i < paires.length; i += TAILLE_LOT) {
    const stats = cortex.apprendre(paires.slice(i, i + TAILLE_LOT));
    ingerees += stats.pairesAjoutees;
    doublons += stats.pairesDoublons;
    if (global.gc) global.gc();
  }
  console.info(`ingérées : ${ingerees} (${doublons} doublons) — moteur=${(cortex as unknown as { paires: { length: number } }).paires.length}`);

  console.info("épreuves code (exécution réelle node:vm)…");
  const resultat = executerEpreuvesCode(cortex, seed);
  for (const axe of resultat.axes) console.info(`  ${axe.atteint ? "✔" : "✘"} ${axe.axe} : ${axe.score}% ${JSON.stringify(axe.details).slice(0, 220)}`);
  console.info(`débit restitution code : ${(() => {
    const t0 = Date.now();
    for (let i = 0; i < 200; i += 1) cortex.repondre(paires[i].motif);
    return (200 / ((Date.now() - t0) / 1000)).toFixed(0);
  })()} requêtes/s — global code ${resultat.global}% — ${resultat.objectifAtteint ? "objectif atteint" : "objectif non atteint"}`);

  const journalDir = "/home/z/my-project/work/gen3ia-app/var";
  if (!existsSync(journalDir)) mkdirSync(journalDir, { recursive: true });
  const entree = {
    horodatage: new Date().toISOString(),
    script: "entrainement-code-boucle",
    parFamille,
    seed,
    generees: paires.length,
    ingerees,
    doublons,
    moteur: (cortex as unknown as { paires: { length: number } }).paires.length,
    axes: resultat.axes,
    global: resultat.global,
    objectifAtteint: resultat.objectifAtteint,
  };
  appendFileSync(`${journalDir}/journal-code.jsonl`, `${JSON.stringify(entree)}\n`);
  console.info(`journal : ${journalDir}/journal-code.jsonl`);
}
main().catch((e) => { console.error(e); process.exit(1); });
