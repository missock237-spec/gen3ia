/**
 * BANC DÉBIT MOTEUR — mesure RÉELLE du débit de réponse gen3.
 *
 * Protocole : questions réelles tirées du corpus → pipeline complet de
 * réponse (tokenize → rappel → composition) → tokens traités / seconde.
 * Le débit est AFFICHÉ avec l'écart honnête vs l'objectif produit
 * (« 100 000 tokens/s ») : le banc ne prétend jamais un chiffre inventé.
 * Plancher d'assertion calibré sur la mesure (CI 4 vCPU) — le banc échoue
 * si le moteur régresse d'un facteur significatif.
 */
import { expect, it } from "vitest";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { tokenize } from "@/lib/neural/encoding/text-encoder";

/** Objectif produit affiché honnêtement (non postulé comme atteint). */
const OBJECTIF_TOKENS_PAR_SECONDE = 100_000;
/** Plancher dur : la mesure locale (sandbox, 47 893 tok/s mesurés
 *  2026-12-22) × marge CI (runner 4 vCPU plus lent, ×0,4) — une chute
 *  sous ce plancher = régression de performance réelle du moteur. */
const PLANCHER_TOKENS_PAR_SECONDE = 15_000;

const QUESTIONS = [
  "Qu'est-ce que la photosynthèse ?",
  "Explique le réseau neuronal de gen3.",
  "Qui répare les vélos à l'atelier solidaire ?",
  "Quelle est la distance entre la Terre et la Lune ?",
  "Comment fonctionne l'hippocampe ?",
  "Quelle est la recette du tajine de la maison ?",
  "Que fais-tu quand tu ne sais pas ?",
  "Qu'est-ce que le cerveau du moteur gen3 ?",
];

it("débit moteur : mesure réelle tokens/s (écart vs objectif affiché)", () => {
  const runtime = getNeuralRuntime();
  // Échauffement (index + caches chauds — mesure en régime établi).
  for (const q of QUESTIONS) runtime.cortex.repondre(q);

  const tours = 300;
  const debut = performance.now();
  let tokens = 0;
  for (let i = 0; i < tours; i++) {
    const q = QUESTIONS[i % QUESTIONS.length];
    const r = runtime.cortex.repondre(q);
    tokens += tokenize(q).length + tokenize(r?.texte ?? "").length;
  }
  const secondes = (performance.now() - debut) / 1000;
  const debit = tokens / secondes;
  console.log(
    "DEBIT-MOTEUR:",
    JSON.stringify({
      tours,
      tokens,
      secondes: +secondes.toFixed(3),
      tokensParSeconde: Math.round(debit),
      objectif: OBJECTIF_TOKENS_PAR_SECONDE,
      ratio_objectif: +(debit / OBJECTIF_TOKENS_PAR_SECONDE).toFixed(3),
      plancher_ci: PLANCHER_TOKENS_PAR_SECONDE,
    }),
  );
  // Le moteur ne doit JAMAIS régresser sous le plancher calibré.
  expect(debit).toBeGreaterThanOrEqual(PLANCHER_TOKENS_PAR_SECONDE);
  // Honnêteté : si l'objectif 100k est atteint, ce test le MESURE (pas de
  // promesse à la place de la mesure) — l'écart est journalisé ci-dessus.
});
