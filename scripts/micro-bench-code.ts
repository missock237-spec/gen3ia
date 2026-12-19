/* MICRO-BENCH débit code — le bypass de reposé exact est-il actif ? */
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { genererPairesCode } from "@/lib/entrainement-masse/gabarits-code";

const paires = genererPairesCode(25_000, 20261219);
const cortex = new CortexLangagierGen3();
for (let i = 0; i < paires.length; i += 2_000) cortex.apprendre(paires.slice(i, i + 2_000));
const debut = Date.now();
let hits = 0;
for (let i = 0; i < 200; i += 1) {
  const rep = cortex.repondre(paires[i].motif);
  if (rep) hits += 1;
}
const duree = (Date.now() - debut) / 1000;
console.info(`200 requêtes en ${duree.toFixed(2)}s → ${(200 / duree).toFixed(0)} req/s (hits=${hits})`);
// Une requête exacte isolée : le bypass répond-il par la clé ?
const rep = cortex.repondre(paires[0].motif);
const interne = cortex as unknown as { indiceParCle: Map<string, number>; indexClesValide: boolean };
console.info(`indexClesValide=${interne.indexClesValide} indiceParCle.size=${interne.indiceParCle.size} th=${rep?.theme}`);
