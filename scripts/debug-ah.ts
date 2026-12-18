/* Debug anti-hallucination : QUI répond aux pièges inexistants ? */
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { genererInedites } from "@/lib/entrainement-masse/inedites";
import { genererPairesExercices } from "@/lib/entrainement-masse/gabarits-problemes";
import { PAIRES_ABBREVIATIONS } from "@/lib/entrainement-masse/resolveur";
import { resoudre } from "@/lib/entrainement-masse/resolveur";

const cortex = new CortexLangagierGen3();
const inedites = genererInedites(20_000, 5).paires;
const exercices = genererPairesExercices(20, 99);
cortex.apprendre([...PAIRES_ABBREVIATIONS, ...exercices, ...inedites], { personnalisees: true });
console.info("corpus :", cortex.apprendre([], { personnalisees: true }).totalPaires);

const SYLLABES_FANTOMES = ["xlorta", "qwezan", "braviko", "zunthel", "kryven", "oplantir", "fwecka", "tsimbra", "vlorend", "gziwek"];
const PARENTE = ["théorie", "méthode", "principe", "théorème", "algorithme", "protocol", "modèle"];
const rng = (i: number) => (i * 2654435761) % 1e6 / 1e6;
let nonRefuses = 0;
for (let i = 0; i < 100; i += 1) {
  const fantome = SYLLABES_FANTOMES[i % SYLLABES_FANTOMES.length] + Math.floor(rng(i) * 90);
  const parente = PARENTE[i % PARENTE.length];
  const piege = `Explique la ${parente} de ${fantome} et ses applications.`;
  const reponse = resoudre(piege, cortex, new Map(), { autoriserWeb: false });
  if (!reponse.refus) {
    nonRefuses += 1;
    if (nonRefuses <= 6) {
      console.info(`NON REFUSÉ [${i}] confiance=${reponse.confiance.toFixed(3)} outil=${reponse.outil}`);
      console.info(`  piège : ${piege}`);
      console.info(`  réponse : ${reponse.texte.slice(0, 150)}`);
    }
  }
}
console.info("total non refusés :", nonRefuses, "/100");
