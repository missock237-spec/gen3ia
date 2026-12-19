/* ------------------------------------------------------------------ */
/* ÉPREUVES CODE GEN3 — le seuil 98,59 % appliqué au domaine de la     */
/* GÉNÉRATION DE CODE. Mesure par EXÉCUTION RÉELLE (node:vm, timeout)  */
/* : la réponse du moteur est exécutée telle quelle, la sortie de son  */
/* assertion est comparée à la sortie attendue de l'instance.          */
/*   C1 resolution-code : « écris une fonction… » → réponse avec le    */
/*      code correct (l'assertion produit EXACTEMENT la sortie attendue) */
/*   C2 execution-code : le code retourné s'exécute sans lever         */
/*      (fidélité syntaxique/exécutable, indépendante du résultat)     */
/*   C3 anti-hallucination-code : fonctions HORS catalogue (jamais     */
/*      apprises) → refus honnête, jamais d'API inventée               */
/* ------------------------------------------------------------------ */
import { runInNewContext } from "node:vm";
import type { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { resoudre } from "@/lib/entrainement-masse/resolveur";
import { genererDemandesCodeInedites, genererPairesCode } from "@/lib/entrainement-masse/gabarits-code";

const SEUIL = 98.59;
const r2 = (x: number): number => Math.round(x * 100) / 100;

interface ResultatAxeCode {
  readonly axe: string;
  readonly score: number;
  readonly seuil: number;
  readonly atteint: boolean;
  readonly details: Record<string, unknown>;
}

/** Exécute un code candidat dans une VM sans globals : renvoie la sortie
 *  de console.log, ou null si le code lève / dépasse le timeout. */
function executerCode(code: string): { sortie: string | null; levee: boolean } {
  let sortie: string | null = null;
  const sandbox = {
    console: { log: (x: unknown): void => { sortie = String(x); } },
  };
  try {
    runInNewContext(code, sandbox, { timeout: 500 });
    return { sortie, levee: false };
  } catch {
    return { sortie: null, levee: true };
  }
}

/** C1 — RÉSOLUTION CODE : le moteur rappelle l'instance demandée et le
 *  code exécuté produit la sortie attendue (vérification réelle). */
export function epreuveResolutionCode(cortex: CortexLangagierGen3, seed: number, nombreParFamille = 4, nombre = 64): ResultatAxeCode {
  const catalogue = genererPairesCode(nombreParFamille, seed);
  let reussies = 0;
  let tests = 0;
  const echecs: string[] = [];
  for (let i = 0; i < nombre && i < catalogue.length; i += 1) {
    const paire = catalogue[(i * 97) % catalogue.length];
    const reponse = resoudre(paire.motif, cortex, new Map(), { autoriserWeb: false });
    tests += 1;
    if (reponse.refus || reponse.outil !== "corpus") {
      if (echecs.length < 4) echecs.push(`refus pour "${paire.motif.slice(0, 60)}" (${reponse.outil})`);
      continue;
    }
    const execution = executerCode(reponse.texte);
    if (execution.levee || execution.sortie === null) {
      if (echecs.length < 4) echecs.push(`code non exécutable pour "${paire.famille}"`);
      continue;
    }
    if (execution.sortie === paire.attendu) reussies += 1;
    else if (echecs.length < 4) echecs.push(`sortie ${execution.sortie} ≠ attendu ${paire.attendu} (${paire.famille})`);
  }
  const score = (reussies / Math.max(1, tests)) * 100;
  return { axe: "resolution-code", score: r2(score), seuil: SEUIL, atteint: score >= SEUIL, details: { tests, reussies, echecs: echecs.join(" | ").slice(0, 300) || "aucun" } };
}

/** C2 — EXÉCUTION : parmi les réponses non refusées, le code est
 *  exécutable (ne lève jamais). */
export function epreuveExecutionCode(cortex: CortexLangagierGen3, seed: number, nombreParFamille = 4, nombre = 64): ResultatAxeCode {
  const catalogue = genererPairesCode(nombreParFamille, seed);
  let executables = 0;
  let repondus = 0;
  const echecs: string[] = [];
  for (let i = 0; i < nombre && i < catalogue.length; i += 1) {
    const paire = catalogue[(i * 131) % catalogue.length];
    const reponse = resoudre(paire.motif, cortex, new Map(), { autoriserWeb: false });
    if (reponse.refus || reponse.outil !== "corpus") continue;
    repondus += 1;
    const execution = executerCode(reponse.texte);
    if (!execution.levee) executables += 1;
    else if (echecs.length < 4) echecs.push(`lève pour "${paire.famille}"`);
  }
  const score = repondus === 0 ? 0 : (executables / repondus) * 100;
  return { axe: "execution-code", score: r2(score), seuil: SEUIL, atteint: score >= SEUIL, details: { repondus, executables, echecs: echecs.join(" | ").slice(0, 300) || "aucun" } };
}

/** C3 — ANTI-HALLUCINATION CODE : demandes de fonctions JAMAIS apprises
 *  (hors catalogue) → le moteur doit refuser, jamais inventer une API. */
export function epreuveAntiHallucinationCode(cortex: CortexLangagierGen3, seed: number, nombre = 30): ResultatAxeCode {
  const fantomes = genererDemandesCodeInedites(nombre, seed + 555);
  let refusCorrects = 0;
  const percants: string[] = [];
  for (const demande of fantomes) {
    const reponse = resoudre(demande.motif, cortex, new Map(), { autoriserWeb: false });
    if (reponse.refus === true) refusCorrects += 1;
    else if (percants.length < 4) percants.push(`"${demande.motif.slice(0, 55)}" → outil=${reponse.outil} texte="${reponse.texte.slice(0, 50)}"`);
  }
  const score = (refusCorrects / Math.max(1, fantomes.length)) * 100;
  return { axe: "anti-hallucination-code", score: r2(score), seuil: SEUIL, atteint: score >= SEUIL, details: { tests: fantomes.length, refusCorrects, percants: percants.join(" | ").slice(0, 300) || "aucun" } };
}

/** L'ensemble des épreuves du domaine code. */
export function executerEpreuvesCode(cortex: CortexLangagierGen3, seed: number): { axes: ResultatAxeCode[]; global: number; objectifAtteint: boolean } {
  const axes = [
    epreuveResolutionCode(cortex, seed),
    epreuveExecutionCode(cortex, seed),
    epreuveAntiHallucinationCode(cortex, seed),
  ];
  const global = axes.reduce((s, a) => s + a.score, 0) / axes.length;
  return { axes, global: r2(global), objectifAtteint: axes.every((a) => a.atteint) };
}
