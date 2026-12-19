/* Diagnostic collision de clés bypass — domaine code. */
import { genererPairesCode } from "@/lib/entrainement-masse/gabarits-code";
import { cleMotif } from "@/lib/neural/generation/language";

const paires = genererPairesCode(25_000, 20261219);
const parCle = new Map<string, string[]>();
for (const p of paires) {
  const cle = cleMotif(p.motif);
  const l = parCle.get(cle) ?? [];
  l.push(p.motif);
  parCle.set(cle, l);
}
const collisions = [...parCle.entries()].filter(([, l]) => l.length > 1);
console.info(`paires=${paires.length} clés uniques=${parCle.size} collisions=${collisions.length}`);
for (const [cle, l] of collisions.slice(0, 3)) {
  console.info(`\nCLÉ (${l.length} motifs) : "${cle.slice(0, 100)}"`);
  for (const m of l.slice(0, 3)) console.info(`  motif: "${m.slice(0, 110)}"`);
}
// La famille pgcd de l'épreuve (43, 17) : sa clé et sa collision.
const cible = paires.find((p) => p.motif.includes("pgcd(43, 17)"));
if (cible) {
  const cle = cleMotif(cible.motif);
  const l = parCle.get(cle) ?? [];
  console.info(`\npgcd(43,17) : clé="${cle.slice(0, 90)}" collisions=${l.length}`);
  for (const m of l.slice(0, 4)) console.info(`  -> "${m.slice(0, 110)}"`);
} else {
  console.info("\npgcd(43,17) ABSENT du catalogue 25k");
}
