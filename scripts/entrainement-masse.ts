/* ------------------------------------------------------------------ */
/* SCRIPT D'EXÉCUTION RÉELLE — LA BOUCLE D'ENTRAÎNEMENT DE MASSE GEN3     */
/*                                                                        */
/* Lancement : node --expose-gc --max-old-space-size=6144 \               */
/*             node_modules/.bin/tsx scripts/entrainement-masse.ts        */
/*                                                                        */
/* Toutes les étapes du mandat exécutées RÉELLEMENT et MESURÉES :          */
/* 1 récolte web · 2 corpus · 3 exercices · 4 inédites (1 M/itération)    */
/* 5-6 épreuves (7 axes, seuil 98,59 %) · 7 comparaison aux géants.       */
/* Journal : var/entrainement-masse/journal.jsonl                          */
/* ------------------------------------------------------------------ */
import { executerBoucle } from "@/lib/entrainement-masse/boucle";

interface Arguments {
  maxIterations: number;
  requetesParDomaine: number;
  exercicesParClasse: number;
  ineditesParIteration: number;
  echantillonIneditesIngeere: number;
}

function lireArguments(): Arguments {
  const args = process.argv.slice(2);
  const valeur = (cle: string, defaut: number): number => {
    const position = args.indexOf(`--${cle}`);
    if (position === -1 || !args[position + 1]) return defaut;
    const n = Number.parseInt(args[position + 1], 10);
    return Number.isFinite(n) && n > 0 ? n : defaut;
  };
  return {
    maxIterations: valeur("iterations", 5),
    requetesParDomaine: valeur("requetes", 10),
    exercicesParClasse: valeur("exercices", 400),
    ineditesParIteration: valeur("inedites", 1_000_000),
    echantillonIneditesIngeere: valeur("echantillon", 100_000),
  };
}

async function main(): Promise<void> {
  const args = lireArguments();
  console.info("BOUCLE D'ENTRAÎNEMENT DE MASSE GEN3 — exécution réelle");
  console.info(`options : ${JSON.stringify(args)}`);

  const { journal } = await executerBoucle({
    maxIterations: args.maxIterations,
    requetesParDomaine: args.requetesParDomaine,
    exercicesParClasse: args.exercicesParClasse,
    ineditesParIteration: args.ineditesParIteration,
    echantillonIneditesIngeere: args.echantillonIneditesIngeere,
  });

  console.info("\n=== RÉSUMÉ DE LA BOUCLE ===");
  for (const iteration of journal) {
    console.info(
      `it${iteration.iteration} : récolte ${iteration.recolte.acceptes} docs · moteur ${iteration.ingestion.totalPairesCortex} paires · global ${iteration.epreuves.global}% · objectif ${iteration.epreuves.objectifAtteint ? "ATTEINT" : "non atteint"} · verdict ${iteration.verdict}`,
    );
  }
  const dernier = journal[journal.length - 1];
  console.info(`VERDICT FINAL : ${dernier.verdict.toUpperCase()} — axes : ${dernier.epreuves.axes.map((a) => `${a.axe}=${a.score}%`).join(", ")}`);
}

main().catch((erreur) => {
  console.error("ÉCHEC DE LA BOUCLE :", erreur);
  process.exit(1);
});
