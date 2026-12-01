import "server-only";

/**
 * G-AKAE — PARTIE VI : INTÉGRATION NEURAL KNOWLEDGE WAVES.
 *
 * RÉUTILISE le système d'ondes existant (lib/ondes/rag-onde.ts — index
 * ondulatoire, recherche par résonance, réponse ancrée) : AUCUN second
 * système d'ondes. Étend avec :
 *  - indexation ondulatoire des découvertes G-AKAE ;
 *  - récupération par domaine / similarité ;
 *  - consolidation des connaissances validées dans l'index ;
 *  - COMPARAISON MESURÉE ondes vs baseline symbolique (mots-clés) —
 *    les ondes ne sont déclarées utiles que si le benchmark le prouve
 *    (règle mission Partie VI).
 */

import { construireIndexOndes, rechercherParResonance, type IndexOndes, type ResultatRechercheResonance } from "@/lib/ondes/rag-onde";
import type { Connaissance } from "../types";

/** Sérialise une connaissance pour l'indexation ondulatoire. */
export function texteDeConnaissance(c: Connaissance): { nom: string; texte: string } {
  const preuves = c.preuves.map((p) => `${p.nature}: ${p.description}`).join(" ; ");
  return {
    nom: c.id,
    texte: `[${c.categorie}] [${c.domaine}] ${c.contenu} — méthode: ${c.methode}, confiance: ${c.confiance}. Preuves: ${preuves || "aucune"}. Limites: ${c.limites.join(" ; ") || "aucune"}`,
  };
}

/** Index ondulatoire des connaissances (reconstruit à chaque consolidation). */
export function indexerConnaissances(connaissances: readonly Connaissance[]): IndexOndes {
  return construireIndexOndes(
    "g-akae-connaissances",
    connaissances.filter((c) => c.categorie !== "REJECTED").map(texteDeConnaissance),
  );
}

/** Récupération par similarité ondulatoire (résonance constructive). */
export function rechercherParOndes(index: IndexOndes, question: string, k = 3): ResultatRechercheResonance {
  return rechercherParResonance(question, index, { candidats: Math.max(6, k * 2) });
}

/** Baseline SYMBOLIQUE : récupération par mots-clés (comparateur honnête). */
export function rechercherParMotsCles(connaissances: readonly Connaissance[], question: string, k = 3): Connaissance[] {
  const termes = (question.toLowerCase().match(/[a-zà-ÿ0-9]{4,}/g) ?? []);
  const scorees = connaissances
    .map((c) => {
      const contenu = `${c.contenu} ${c.domaine} ${c.methode}`.toLowerCase();
      const score = termes.reduce((s, t) => s + (contenu.includes(t) ? 1 : 0), 0);
      return { c, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  return scorees.slice(0, k).map((s) => s.c);
}

/**
 * BENCHMARK ondes vs symbolique : pour chaque question de test, compare
 * le top-1 de chaque méthode. Métriques : précision@1 sur le domaine
 * attendu. Renvoie aussi le verdict honnête d'utilité des ondes.
 */
export function benchmarkerOndes(
  connaissances: readonly Connaissance[],
  questions: ReadonlyArray<{ question: string; domaineAttendu: string }>,
): { ondesP1: number; symboliqueP1: number; verdict: "ondes_supérieures" | "equivalentes" | "symbolique_supérieure" | "echantillon_insuffisant" } {
  if (questions.length < 3) return { ondesP1: 0, symboliqueP1: 0, verdict: "echantillon_insuffisant" };
  const index = indexerConnaissances(connaissances);
  let ondesCorrect = 0;
  let symCorrect = 0;
  for (const q of questions) {
    const resOndes = rechercherParOndes(index, q.question, 1);
    const fragment1 = `${resOndes.phraseExacte ?? ""} ${resOndes.source ?? ""}`;
    if (fragment1.includes(`[${q.domaineAttendu}]`) || fragment1.includes(`[${q.domaineAttendu.toUpperCase()}]`)) ondesCorrect++;
    const sym1 = rechercherParMotsCles(connaissances, q.question, 1)[0];
    if (sym1?.domaine === q.domaineAttendu) symCorrect++;
  }
  const ondesP1 = Math.round((ondesCorrect / questions.length) * 1000) / 1000;
  const symboliqueP1 = Math.round((symCorrect / questions.length) * 1000) / 1000;
  const verdict =
    ondesP1 > symboliqueP1 + 0.05 ? "ondes_supérieures" : symboliqueP1 > ondesP1 + 0.05 ? "symbolique_supérieure" : "equivalentes";
  return { ondesP1, symboliqueP1, verdict };
}

/** Consolidation : les connaissances CONFIRMED/MATHEMATICAL sont indexées en priorité. */
export function consoliderIndexValide(connaissances: readonly Connaissance[]): { index: IndexOndes; nConsolidees: number } {
  const valides = connaissances.filter((c) => c.categorie === "CONFIRMED" || c.categorie === "MATHEMATICAL" || c.categorie === "DERIVED");
  return { index: indexerConnaissances([...valides, ...connaissances]), nConsolidees: valides.length };
}
