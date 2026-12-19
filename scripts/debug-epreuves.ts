/* Diagnostic ciblé des épreuves faibles : affiche CHAQUE échec (classe,
 * question, attendu, obtenu, outil) pour corriger la cause racine. */
import { CLASSES_PROBLEMES, genererPairesExercices, rngDepuisSeedMasse } from "@/lib/entrainement-masse/gabarits-problemes";
import { resoudre } from "@/lib/entrainement-masse/resolveur";
import { genererInedites } from "@/lib/entrainement-masse/inedites";
import type { CortexLangagierGen3 } from "@/lib/neural/generation/language";

const cortex = { repondre: () => null } as unknown as CortexLangagierGen3; // corpus vide : on isole solveur/routage

console.info("=== A2 : échecs de résolution (corpus vide → solveur seul) ===");
let compteur = 0;
for (const classe of CLASSES_PROBLEMES) {
  for (let i = 0; i < 15; i += 1) {
    const rng = rngDepuisSeedMasse(990_001 ^ (compteur * 40503));
    compteur += 1;
    const { question, parametres } = classe.enonce(rng);
    const attendu = classe.resoudre(parametres);
    const reponse = resoudre(question, cortex, new Map(), { autoriserWeb: false });
    const match = reponse.texte.match(/RÉPONSE FINALE : (-?\d+(?:\.\d+)?)/);
    const obtenu = match ? Number(match[1]) : NaN;
    const exact = Number.isFinite(obtenu) && Math.abs(obtenu - attendu) <= Math.max(0.05, Math.abs(attendu) * 0.001);
    if (!exact) {
      console.info(`[${classe.id}] outil=${reponse.outil} classe=${reponse.classe ?? "?"}`);
      console.info(`  Q : ${question.slice(0, 140)}`);
      console.info(`  attendu=${attendu} obtenu=${obtenu}`);
    }
  }
}

console.info("\n=== A7 : cas d'outils ratés (corpus vide → factuel inévitablement raté) ===");
const exercices = genererPairesExercices(5, 12345);
let mauvaisSolveur = 0;
for (let i = 0; i < 40; i += 1) {
  const q = exercices[i % exercices.length].motif;
  const r = resoudre(q, cortex, new Map(), { autoriserWeb: false });
  if (r.outil !== "solveur") {
    mauvaisSolveur += 1;
    if (mauvaisSolveur <= 8) console.info(`[solveur attendu → ${r.outil}] ${q.slice(0, 110)}`);
  }
}
console.info(`solveur raté : ${mauvaisSolveur}/40`);

console.info("\n=== A6 : test de restitution avec corpus entraîné mini ===");
const vraiCortex = new (require("@/lib/neural/generation/language").CortexLangagierGen3)() as CortexLangagierGen3;
const docs = genererInedites(30, 5).paires.map((p, i) => ({ id: `d${i}`, titre: p.motif.slice(0, 60), url: `http://x/${i}`, texte: p.reponse, domaine: "test", source: "test" }));
const paires = docs.map((d) => ({ motif: `Que dit le corpus à propos de ${d.titre} ?`, reponse: d.texte, theme: `doc:${d.id}` }));
paires.push(...docs.map((d) => ({ motif: d.titre, reponse: d.texte, theme: `doc:${d.id}` })));
vraiCortex.apprendre(paires, { personnalisees: true });
const map = new Map(docs.map((d) => [d.id, d]));
const DEGRADATIONS = [
  (t: string) => `c koi ${t.split(" ").slice(0, 3).join(" ").toLowerCase()} ?`,
  (t: string) => `explik moi ${t.split(" ").slice(0, 2).join(" ").toLowerCase()} stp`,
  (t: string) => `${t.split(" ").slice(0, 4).join(" ").toLowerCase()} c koi ca`,
  (t: string) => `parle moi de ${t.split(" ").slice(0, 3).join(" ").toLowerCase()}`,
  (t: string) => `q est ce que ${t.split(" ").slice(0, 2).join(" ").toLowerCase()}`,
];
for (let i = 0; i < 30; i += 1) {
  const doc = docs[i];
  const degrade = DEGRADATIONS[i % DEGRADATIONS.length](doc.titre);
  const r = resoudre(degrade, vraiCortex, map, { autoriserWeb: false });
  if (r.refus || r.outil !== "corpus") {
    console.info(`ÉCHEC [${i}] outil=${r.outil} score=${r.confiance}`);
    console.info(`  dégradé : ${degrade.slice(0, 110)}`);
    console.info(`  titre   : ${doc.titre.slice(0, 110)}`);
  }
}
