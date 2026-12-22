import { beforeAll, describe, expect, it } from "vitest";

import { getNeuralRuntime } from "@/lib/neural/runtime";

/**
 * BANC COUVERTURE CORPUS (demande utilisateur 2026-12-22 : « test si le
 * corpus manque d'information puis entraîne-le »).
 *
 * PRINCIPE HONNÊTE : 24 questions du quotidien (12 domaines × 2), chacune
 * portée par un fait CANONIQUE vérifiable (mot attendu dans la réponse).
 * La couverture est mesurée avec le MOTEUR COMPLET (cascade réelle, même
 * contrat que l'utilisateur) — pas le seul rappel cortex.
 *  · AVANT entraînement : les domaines vides ressortent (trous mesurés) ;
 *  · le corpus vie quotidienne (corpus-vie-quotidienne.ts) comble les
 *    trous mesurés ;
 *  · le banc re-mesure : chaque trou comblé passe de « manquant » à « bon ».
 *
 * Mesure par question : « bon » = réponse non-nulle ET le mot attendu
 * (sans accents) figure dans la réponse ; « manquant » = abstention OU
 * réponse hors-sujet (le mot attendu absent).
 */

const SANS_ACCENTS = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

interface QuestionSonde {
  domaine: string;
  question: string;
  attendu: string;
}

const QUESTIONS: QuestionSonde[] = [
  // cuisine
  { domaine: "cuisine", question: "Qu'est-ce que la pâte feuilletée ?", attendu: "beurre" },
  { domaine: "cuisine", question: "Qu'est-ce que la levure ?", attendu: "ferment" },
  // météo
  { domaine: "meteo", question: "Qu'est-ce que l'effet de fœhn ?", attendu: "montagne" },
  { domaine: "meteo", question: "Qu'est-ce que la rosée ?", attendu: "condensation" },
  // sport
  { domaine: "sport", question: "Qu'est-ce qu'un offside au football ?", attendu: "hors-jeu" },
  { domaine: "sport", question: "Qu'est-ce qu'un marathon ?", attendu: "42" },
  // santé pratique
  { domaine: "sante", question: "Qu'est-ce que la tension artérielle ?", attendu: "sang" },
  { domaine: "sante", question: "Qu'est-ce qu'une entorse ?", attendu: "ligament" },
  // droit pratique FR
  { domaine: "droit-fr", question: "Qu'est-ce qu'un bail de location ?", attendu: "locataire" },
  { domaine: "droit-fr", question: "Qu'est-ce que la prescription acquisitive ?", attendu: "possession" },
  // finances perso
  { domaine: "finances", question: "Qu'est-ce qu'un livret A ?", attendu: "epargne" },
  { domaine: "finances", question: "Qu'est-ce que le taux d'usure ?", attendu: "credit" },
  // bricolage
  { domaine: "bricolage", question: "Qu'est-ce qu'une cheville Molly ?", attendu: "plaque" },
  { domaine: "bricolage", question: "Qu'est-ce que du mortier ?", attendu: "sable" },
  // animaux
  { domaine: "animaux", question: "Qu'est-ce que la mue du chat ?", attendu: "poil" },
  { domaine: "animaux", question: "Qu'est-ce qu'un rongeur ?", attendu: "incisives" },
  // voyages
  { domaine: "voyages", question: "Qu'est-ce que le décalage horaire ?", attendu: "fuseau" },
  { domaine: "voyages", question: "Qu'est-ce qu'une carte d'embarquement ?", attendu: "vol" },
  // musique
  { domaine: "musique", question: "Qu'est-ce qu'une gamme majeure ?", attendu: "ton" },
  { domaine: "musique", question: "Qu'est-ce qu'un tempo ?", attendu: "vitesse" },
  // sécurité internet
  { domaine: "securite-internet", question: "Qu'est-ce que le hameçonnage ?", attendu: "phishing" },
  { domaine: "securite-internet", question: "Qu'est-ce qu'un gestionnaire de mots de passe ?", attendu: "coffre" },
  // démarches administratives FR
  { domaine: "administratif-fr", question: "Qu'est-ce qu'un certificat d'immatriculation ?", attendu: "carte grise" },
  { domaine: "administratif-fr", question: "Qu'est-ce qu'un avis d'imposition ?", attendu: "impot" },
];

let runtime: ReturnType<typeof getNeuralRuntime>;

beforeAll(async () => {
  runtime = getNeuralRuntime();
});

describe("banc couverture corpus — 12 domaines du quotidien × 2 questions canoniques", () => {
  it("sonde la cascade complète et imprime la mesure par domaine", async () => {
    const parDomaine: Record<string, { bons: number; total: number; manquants: string[] }> = {};
    for (const q of QUESTIONS) {
      const reponse = await runtime.engine.generate({
        task: "chat",
        messages: [{ role: "user", content: q.question }],
      });
      const texte = SANS_ACCENTS(reponse?.text ?? "");
      const bon = texte.length > 0 && texte.includes(SANS_ACCENTS(q.attendu));
      const source = (reponse?.raw as { langage?: { source?: string } } | undefined)?.langage?.source ?? "aucune";
      console.log(`COUVERTURE ${bon ? "OK " : "MANQUE"} | ${q.domaine} | ${q.question} → ${texte.slice(0, 60)} [${source}]`);
      const d = (parDomaine[q.domaine] ??= { bons: 0, total: 0, manquants: [] });
      d.total++;
      if (bon) d.bons++;
      else d.manquants.push(q.question);
    }
    const totalBons = Object.values(parDomaine).reduce((s, d) => s + d.bons, 0);
    const trous = Object.entries(parDomaine)
      .filter(([, d]) => d.bons < d.total)
      .map(([domaine, d]) => ({ domaine, couverture: `${d.bons}/${d.total}` }));
    console.log(
      "BANC COUVERTURE CORPUS:",
      JSON.stringify({
        questions: QUESTIONS.length,
        bons: totalBons,
        parDomaine: Object.fromEntries(Object.entries(parDomaine).map(([k, d]) => [k, `${d.bons}/${d.total}`])),
        trous,
      }),
    );
    // Le banc NE PASSE QUE si les trous sont comblés : à l'état « avant »
    // entraînement il échoue avec la liste mesurée — c'est SA fonction.
    expect(trous, `trous de couverture: ${JSON.stringify(trous)}`).toHaveLength(0);
    expect(totalBons).toBe(QUESTIONS.length);
  });
});
