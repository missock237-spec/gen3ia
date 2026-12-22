/**
 * BANC RAPPEL COHÉSION (P2 2026-12-21) — mesure A/B du bonus bigrammes.
 *
 * Protocole : DEUX instances jumelles du cortex (même corpus enseigné),
 * l'une avec la cohésion DÉSACTIVÉE (definirCohesion(false), équivalent
 * du moteur avant P2), l'autre avec la cohésion ACTIVE. Mesures :
 *   · 24 reformulations réelles (anglais, comme les questions MMLU) des
 *     motifs du curriculum humanités — l'adjacence de mots est préservée
 *     même quand l'ordre de la phrase change : c'est exactement la
 *     signature d'une phrase commune, que le bonus de cohésion récompense ;
 *   · 12 perturbateurs (requêtes hors corpus) — doivent rester SANS
 *     réponse dans les DEUX modes : le bonus ne doit jamais faire ADMETTRE
 *     une paire (les gardes de couverture restent les arbitres).
 *
 * Seuils fixés AVANT observation (jamais ajustés après) :
 *   · rappel_cohésion ≥ rappel_sans_cohésion (le bonus départage, pas
 *     d'effondrement) ;
 *   · 0 perturbateur répondu dans les deux modes.
 * Le chiffre imprimé est la mesure publiée — rien n'est supposé.
 */
import { expect, it } from "vitest";

import {
  CortexLangagierGen3,
} from "@/lib/neural/generation/language";
import { CORPUS_CURRICULUM_HUMANITES } from "@/lib/neural/generation/corpus-curriculum-humainites";
import { CORPUS_CURRICULUM_SCIENCES } from "@/lib/neural/generation/corpus-curriculum-sciences";

/** Reformulation attendue → thème de la paire à retrouver. */
const REFORMULATIONS: readonly { q: string; theme: string }[] = [
  { q: "In what year did the French Revolution begin?", theme: "histoire-mondiale" },
  { q: "When did the Bastille prison storming occur?", theme: "histoire-mondiale" },
  { q: "Which war did the Treaty of Versailles formally end?", theme: "histoire-mondiale" },
  { q: "Did the Berlin Wall fall in 1989?", theme: "histoire-mondiale" },
  { q: "Where did the Industrial Revolution begin?", theme: "histoire-mondiale" },
  { q: "What year was the Magna Carta signed in England?", theme: "histoire-mondiale" },
  { q: "Who invented the printing press with movable type in Europe?", theme: "histoire-mondiale" },
  { q: "On what date was Pearl Harbor attacked?", theme: "histoire-mondiale" },
  { q: "When did the Allied landings in Normandy D-Day take place?", theme: "histoire-mondiale" },
  { q: "In what year did India gain independence from Britain?", theme: "histoire-mondiale" },
  { q: "What is a prime number?", theme: "math-elementaires" },
  { q: "What does the Pythagorean theorem state?", theme: "math-elementaires" },
  { q: "What do the angles of a triangle sum to?", theme: "math-elementaires" },
  { q: "How is the area of a rectangle calculated?", theme: "math-elementaires" },
  { q: "What does an exponent indicate?", theme: "math-elementaires" },
  { q: "What is the least common multiple of two numbers?", theme: "math-elementaires" },
  { q: "Who first described classical conditioning?", theme: "psychologie-generale" },
  { q: "What role does the hippocampus play?", theme: "psychologie-generale" },
  { q: "What is Broca's area responsible for?", theme: "psychologie-generale" },
  { q: "Who proposed the hierarchy of needs?", theme: "psychologie-generale" },
  { q: "What did Milgram's experiments demonstrate?", theme: "psychologie-generale" },
  { q: "When does extinction occur in Pavlov's terms?", theme: "psychologie-generale" },
  { q: "What is the placebo effect?", theme: "psychologie-generale" },
  { q: "What did Asch's experiments show?", theme: "psychologie-generale" },
];

/** Requêtes hors corpus : abstention attendue dans les deux modes. */
const PERTURBATEURS: readonly string[] = [
  "Quel temps fait-il à Tokyo demain matin ?",
  "Write a function to reverse a linked list in Python.",
  "Peux-tu réserver une table pour quatre personnes ce soir ?",
  "What is the weather like on Mars today?",
  "Raconte une blague sur les développeurs.",
  "Translate this email to German please.",
  "Combien de calories dans une pomme moyenne ?",
  "Où se trouve le restaurant le plus proche ?",
  "Help me choose a birthday gift for my sister.",
  "Plan my weekend trip itinerary with three museums.",
  "Fix this error message in my React application.",
  "Quelle est la capitale financière du quartier des affaires ?",
];

function cortexJumeau(cohesion: boolean): CortexLangagierGen3 {
  const c = new CortexLangagierGen3();
  c.apprendre([...CORPUS_CURRICULUM_SCIENCES, ...CORPUS_CURRICULUM_HUMANITES], {
    personnalisees: false,
  });
  c.definirCohesion(cohesion);
  return c;
}

it(
  "BANC RAPPEL COHÉSION — A/B bigrammes : gain mesuré, zéro admission induite",
  { timeout: 120000 },
  () => {
    const sans = cortexJumeau(false);
    const avec = cortexJumeau(true);

    let rappelSans = 0;
    let rappelAvec = 0;
    const detailsSans: string[] = [];
    const detailsAvec: string[] = [];
    for (const { q, theme } of REFORMULATIONS) {
      const rSans = sans.repondre(q);
      const rAvec = avec.repondre(q);
      if (rSans?.theme === theme) rappelSans += 1;
      else detailsSans.push(`${q} → ${rSans ? rSans.theme : "abstention"}`);
      if (rAvec?.theme === theme) rappelAvec += 1;
      else detailsAvec.push(`${q} → ${rAvec ? rAvec.theme : "abstention"}`);
    }

    // Perturbateurs : 0 réponse dans les deux modes (le bonus n'admet rien).
    const repondusSans = PERTURBATEURS.filter((q) => sans.repondre(q) !== null);
    const repondusAvec = PERTURBATEURS.filter((q) => avec.repondre(q) !== null);

    console.log(
      `RAPPEL COHÉSION A/B: sans=${rappelSans}/${REFORMULATIONS.length} avec=${rappelAvec}/${REFORMULATIONS.length}`,
    );
    console.log(
      `PERTURBATEURS (0 attendu): sans=${repondusSans.length} avec=${repondusAvec.length}`,
    );
    if (detailsAvec.length > 0) {
      console.log("Échecs avec cohésion:", JSON.stringify(detailsAvec));
    }

    // Seuils fixés avant observation :
    expect(rappelAvec).toBeGreaterThanOrEqual(rappelSans);
    expect(repondusAvec.length).toBe(0);
    expect(repondusSans.length).toBe(0);
  },
);
