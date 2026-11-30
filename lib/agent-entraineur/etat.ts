/**
 * AGENT ENTRAÎNEUR AUTONOME GEN3 — état du cerveau (étape 1 du cycle).
 *
 * Mesure l'état RÉEL du cerveau (cortex columnnaire v1M du runtime de
 * production) : scores par thème du corpus réel, couverture des 10 domaines
 * du monde virtuel, taux d'abstention — et en dérive les LACUNES (ce que
 * gen3 ne maîtrise pas encore), avec les requêtes de recherche ciblées
 * pour chacune. Déterministe (graine 42) et traçable (traceId).
 */
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { mesurerScoresParTheme } from "@/lib/neural/training/job";
import { interpreter } from "@/lib/monde/intention";
import type { DomaineMonde } from "@/lib/monde/types";

export interface Lacune {
  /** Ce que gen3 ne maîtrise pas (thème du corpus ou domaine du monde). */
  readonly theme: string;
  /** Score mesuré réel (0 = inconnu, 1 = parfait). */
  readonly score: number;
  /** Mots-clés d'ancrage pour la récolte ciblée. */
  readonly motsCles: readonly string[];
  /** Requêtes de recherche web préparées. */
  readonly requetesRecherche: readonly string[];
  /** traceId lié au cycle d'entraînement. */
  readonly traceId: string;
}

export interface EtatGen3 {
  readonly horodatage: number;
  readonly traceId: string;
  readonly themesScores: ReadonlyArray<{ theme: string; score: number; questions: number }>;
  readonly domainesMondeCouverts: readonly DomaineMonde[];
  readonly domainesMondeAbsents: readonly DomaineMonde[];
  readonly abstention: number;
  readonly lacunes: readonly Lacune[];
  readonly maturite: number; // 1 - moyenne(scores non couverts par le seuil)
}

/** Questions types par domaine du monde (probes de couverture réelle). */
const PROBES_MONDE: ReadonlyArray<{ domaine: DomaineMonde; question: string; motsCles: string[] }> = [
  { domaine: "mecanique", question: "un projectile lancé à 20 m/s sous 45 degrés sur Terre", motsCles: ["projectile", "mécanique", "trajectoire", "balistique"] },
  { domaine: "thermique", question: "diffusion de la chaleur dans une plaque métallique chauffée", motsCles: ["chaleur", "thermique", "diffusion", "conduction"] },
  { domaine: "ondulaire", question: "interférences de deux fentes de Young avec lumière verte 550 nm", motsCles: ["onde", "interférence", "fentes", "Young"] },
  { domaine: "quantique", question: "une particule dans une boîte de 1 nm et ses niveaux d'énergie", motsCles: ["quantique", "particule", "boîte", "énergie"] },
  { domaine: "fluidique", question: "écoulement d'un fluide dans un tuyau avec viscosité", motsCles: ["fluide", "écoulement", "viscosité", "pression"] },
  { domaine: "electromagnetique", question: "champ électromagnétique d'une antenne oscillante", motsCles: ["électromagnétique", "champ", "antenne", "Maxwell"] },
  { domaine: "relativiste", question: "dilatation du temps d'une horloge à 90 pour cent de la vitesse de la lumière", motsCles: ["relativité", "temps", "Lorentz", "célérité"] },
  { domaine: "equations", question: "résoudre une équation différentielle d'ordre 2 par Runge-Kutta", motsCles: ["équation", "différentielle", "Runge-Kutta", "intégration"] },
];

const SEUIL_LACUNE = 0.5;

/** ÉTAPE 1 du cycle : vérifier l'état réel de gen3 et déterminer les
 *  connaissances/compétences qui lui manquent. */
export function evaluerEtat(traceId: string): EtatGen3 {
  const runtime = getNeuralRuntime();
  const themesScores = mesurerScoresParTheme(runtime.cortex);
  // Couverture du monde : questions types interprétées avec succès.
  const couverts: DomaineMonde[] = [];
  const absents: DomaineMonde[] = [];
  for (const probe of PROBES_MONDE) {
    const interpretation = interpreter(probe.question);
    if (interpretation && interpretation.confiance > 0) couverts.push(probe.domaine);
    else absents.push(probe.domaine);
  }
  // Lacunes : thèmes du corpus sous le seuil + domaines du monde absents.
  const lacunes: Lacune[] = [];
  for (const t of themesScores) {
    if (t.score < SEUIL_LACUNE) {
      const motsCles = t.theme.toLowerCase().split(/[\s-_]+/).filter((w) => w.length > 3);
      lacunes.push({
        theme: t.theme,
        score: t.score,
        motsCles,
        requetesRecherche: [
          `${motsCles.slice(0, 3).join(" ")} explication cours`,
          `${motsCles.slice(0, 3).join(" ")} exemples solved problems`,
        ],
        traceId,
      });
    }
  }
  for (const probe of PROBES_MONDE) {
    if (absents.includes(probe.domaine)) {
      lacunes.push({
        theme: `monde:${probe.domaine}`,
        score: 0,
        motsCles: probe.motsCles,
        requetesRecherche: [`${probe.motsCles.slice(0, 3).join(" ")} exercice simulation physique`],
        traceId,
      });
    }
  }
  const maturite = Number((themesScores.reduce((a, t) => a + Math.min(1, t.score / SEUIL_LACUNE), 0) / Math.max(1, themesScores.length)).toFixed(4));
  return {
    horodatage: Date.now(),
    traceId,
    themesScores,
    domainesMondeCouverts: couverts,
    domainesMondeAbsents: absents,
    abstention: Number((themesScores.filter((t) => t.score === 0).length / Math.max(1, themesScores.length)).toFixed(4)),
    lacunes,
    maturite,
  };
}
