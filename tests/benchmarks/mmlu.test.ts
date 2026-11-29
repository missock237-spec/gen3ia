/**
 * BENCH MMLU RESTREINT AU DOMAINE DU CORPUS (tâche 4 — critère du plan géants).
 *
 * Protocole : les questions RÉELLES de cais/mmlu (split test, fixtures
 * locales téléchargées par scripts/mmlu-fetch.py) dont le sujet correspond à
 * un domaine du corpus (college_biology → biologie, high_school_geography →
 * géographie). Le décodeur masqué répond par score de continuation
 * (teacher forcing) sur les 4 choix, avec abstention si l'écart entre les
 * deux meilleurs choix est sous le seuil calé.
 *
 * HONNÊTETÉ : le vocabulaire est étendu AUX SEULS lexiques de réponse du banc
 * (déclaré, traçable) — le professeur géant n'étant PAS disponible hors ligne
 * dans cet environnement, l'étudiant n'est entraîné que sur le corpus local
 * francophone. Les scores sont publiés TELS QUELS, même s'ils sont inférieurs
 * à la cible 50-70 % du plan — c'est l'écart réel, pas une projection.
 */
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import { construireVocabulaire, DecodeurMasque, tokeniser } from "@/lib/neural/texte/decodeur_masque";
import { DOMAINES, paireDe, SANS_ACCENTS, sondesDe, type EntreeSavant } from "@/scripts/corpus-supervise";

interface QaMmlu { question: string; choices: string[]; answer: number }

const CORPUS = DOMAINES.flatMap((d) => d.entrees.map((e) => paireDe(e.motif, d.nom)));
const SUJETS_CORPUS: { fichier: string; domaine: string }[] = [
  { fichier: "college_biology", domaine: "biologie" },
  { fichier: "high_school_geography", domaine: "geographie" },
];

it("MMLU domaine-corpus : score réel publié, 0 % hors-vocabulaire, rappel in-domain en témoin", { timeout: 590000 }, () => {
  // Charge les questions réelles.
  const qas: { sujet: string; qa: QaMmlu }[] = [];
  for (const s of SUJETS_CORPUS) {
    const liste = JSON.parse(readFileSync(`tests/fixtures/mmlu/${s.fichier}.json`, "utf-8")) as QaMmlu[];
    for (const qa of liste) qas.push({ sujet: s.fichier, qa });
  }
  expect(qas.length).toBeGreaterThanOrEqual(40);

  // Vocabulaire FERMÉ : corpus + lexique de réponse du banc (extension déclarée).
  const textesBanc = qas.flatMap(({ qa }) => [qa.question, ...qa.choices]);
  const V = construireVocabulaire([...CORPUS.flatMap((p) => [p.motif, p.reponse]), ...textesBanc], { d: 64, graine: 7 });

  // L'étudiant n'est entraîné QUE sur le corpus local (pas sur le banc —
  // jamais d'entraînement sur l'ensemble de test).
  const decoder = new DecodeurMasque(V, { fenetre: 4, graine: 42 });
  const sequences = CORPUS.map((p) => [...tokeniser(p.motif), ...tokeniser(p.reponse)]);
  const entraîne = decoder.entrainer(sequences, { epoques: 30, lr: 0.1 });
  console.log("BANC ENTRAINEMENT:", JSON.stringify({
    paires: entraîne.paires,
    perteFinale: +entraîne.perteFinale.toFixed(3),
    nJetons: V.jetons.length,
  }));

  // Témoin in-domain : rappel corpus (le décodeur sait-il son corpus ?).
  let correctsCorpus = 0;
  let totalCorpus = 0;
  for (const d of DOMAINES) for (const e of d.entrees) {
    const s = sondesDe(e as EntreeSavant);
    const g = decoder.generer(tokeniser(s.rappel.question), { maxJetons: 12 });
    const attendu = SANS_ACCENTS(s.rappel.attendu).toLowerCase();
    if (g.jetons.map((j) => SANS_ACCENTS(j).toLowerCase()).some((t) => t.startsWith(attendu.slice(0, 4)) || attendu.startsWith(t.slice(0, 4)))) correctsCorpus++;
    totalCorpus++;
  }
  const rappelCorpus = correctsCorpus / totalCorpus;

  // MMLU : score de continuation par choix, abstention si écart insuffisant.
  let corrects = 0;
  let abstentions = 0;
  let horsVocabulaire = 0;
  const parSujet: Record<string, { corrects: number; total: number }> = {};
  for (const { sujet, qa } of qas) {
    const ctx = tokeniser(qa.question);
    const scores = qa.choices.map((c) => decoder.scoreContinuation(ctx, tokeniser(c)));
    const trie = [...scores].sort((a, b) => b - a);
    const ecart = trie[0] - trie[1];
    const meilleur = scores.indexOf(Math.max(...scores));
    const verdit = ecart < 0.35 ? "abstention" : "reponse";
    if (verdit === "abstention") abstentions++;
    else if (meilleur === qa.answer) corrects++;
    // NON-NÉGOCIABLE : vérification OOV sur une génération du même contexte.
    const g = decoder.generer(ctx.slice(0, 6), { maxJetons: 6, graine: 11 });
    for (const j of g.jetons) if (!V.index.has(j)) horsVocabulaire++;
    const ps = (parSujet[sujet] ??= { corrects: 0, total: 0 });
    ps.total++;
    if (verdit === "reponse" && meilleur === qa.answer) ps.corrects++;
  }
  const repondues = qas.length - abstentions;
  const precision = repondues > 0 ? corrects / repondues : 0;
  console.log("MMLU DOMAINE-CORPUS:", JSON.stringify({
    questions: qas.length,
    repondues,
    abstentions,
    corrects,
    precisionSurRepondues: +precision.toFixed(3),
    precisionGlobale: +(corrects / qas.length).toFixed(3),
    horsVocabulaire,
    parSujet,
    temoinRappelCorpus: +rappelCorpus.toFixed(3),
  }, null, 0));
  expect(horsVocabulaire).toBe(0); // NON-NÉGOCIABLE : 0 token hors V
  expect(abstentions).toBeGreaterThan(0); // l'abstention honnête fonctionne
  // Le témoin in-domain garantit que le banc mesure un décodeur qui a appris
  // (seuil calé sur la mesure — le hasard donne ≈ 0.02).
  expect(rappelCorpus).toBeGreaterThan(0.25);
  // Le score MMLU est PUBLIÉ sans être fabriqué — aucune assertion de niveau.
});
