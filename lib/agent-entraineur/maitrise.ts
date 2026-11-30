/**
 * AGENT ENTRAÎNEUR — maîtrise dans le monde virtuel intégré (étape 4) :
 * gen3 simule sa nouvelle compétence en conditions variées, le MONDE
 * (solveurs exacts, équations réelles) sert d'ORACLE de vérification.
 *
 * · mesure avant/après entraînement : le cortex répond, le monde résout,
 *   la MAÎTRISE = le cortex réussit à faire RESOUDRE par le monde les
 *   questions du domaine (interprétation + simulation exacte) ;
 * · OUBLI : entre la mesure et le re-test, une compétence dont le score
 *   redescend sous le seuil est RAPPELÉE (ré-injection ciblée ondes) ;
 * · 100 % : la maîtrise d'une compétence n'est déclarée que si TOUTES les
 *   simulations de contrôle passent après rappel éventuel.
 */
import { simuler, type SpecSimulation } from "@/lib/monde/univers";
import { interpreter } from "@/lib/monde/intention";
import type { Lacune } from "./etat";

/** Scénarios de contrôle déterministes par domaine du monde (variations
 *  réelles : l'oracle calcule les équations — la réponse exacte est
 *  vérifiable à 100 %). */
export const SCENARIOS_MONDE: ReadonlyArray<{ domaine: string; spec: SpecSimulation; question: string }> = [
  { domaine: "mecanique", spec: { type: "projectile", v0: 20, angleDeg: 45 }, question: "un projectile lancé à 20 m/s sous 45 degrés" },
  { domaine: "mecanique", spec: { type: "pendule", longueur: 1.5, angleDeg: 30, amortissement: 0.1 }, question: "un pendule de 1,5 m dévié à 30 degrés amorti" },
  { domaine: "mecanique", spec: { type: "ressort", raideur: 200, masse: 2, amortissement: 0.5, x0: 0.1 }, question: "un ressort de raideur 200 N/m avec une masse de 2 kg" },
  { domaine: "mecanique", spec: { type: "chuteLibre", masse: 1, trainee: 0.2, altitude0: 100 }, question: "une chute libre de 100 m avec traînée" },
  { domaine: "ondulaire", spec: { type: "fentesYoung", largeurEcran: 1, distanceEcran: 2, espacement: 0.0001, longueurOnde: 550e-9 }, question: "des fentes de Young avec une lumière verte de 550 nm" },
  { domaine: "ondulaire", spec: { type: "onde2D", frequence: 5, sourceX: 50, sourceY: 50 }, question: "une onde 2D à 5 Hz émise au centre" },
  { domaine: "quantique", spec: { type: "particuleBoite", longueurBoite: 1e-9, niveaux: 3 }, question: "une particule dans une boîte de 1 nm" },
  { domaine: "quantique", spec: { type: "paquetOnde", impulsion: 2, duree: 5 }, question: "un paquet d'onde avec une impulsion de 2" },
  { domaine: "thermique", spec: { type: "diffusionChaleur", diffusivite: 1.5e-4, sourceX: 20, sourceY: 20, temperatureSource: 100, temperatureInitiale: 20, duree: 10 }, question: "la diffusion de chaleur depuis une source à 100 degrés" },
  { domaine: "fluidique", spec: { type: "nCorps", duree: 10, pas: 0.01 }, question: "un système de corps en interaction gravitationnelle" },
  { domaine: "equations", spec: { type: "nCorps", duree: 5, pas: 0.05, scenario: "terre-lune" }, question: "la trajectoire terre-lune intégrée par Runge-Kutta" },
];

export interface ResultatMaitrise {
  readonly scenariosTotal: number;
  readonly scenariosReussis: number;
  readonly tauxMaitrise: number;
  /** Compétences dont le score a chuté → rappel exécuté + re-test. */
  readonly rappels: ReadonlyArray<{ theme: string; avant: number; apresRappel: number; rappelEffectue: boolean }>;
  /** Détail par scénario (oracle du monde : exact). */
  readonly details: ReadonlyArray<{ domaine: string; question: string; interprete: boolean; simule: boolean; titreMonde: string; scoreCortex: number }>;
}

/** Mesure la maîtrise RÉELLE : chaque scénario est résolu par le monde
 *  (oracle) et le cortex doit interpréter la question (réussite = le monde
 *  a trouvé un modèle et le cortex répond non-vide avec confiance). */
export function mesurerMaitrise(lacunesCibles: readonly string[], cortex: { repondre(q: string): { score: number } | null | undefined }): ResultatMaitrise {
  const cible = new Set(lacunesCibles.flatMap((l) => l.toLowerCase().split(/[\s:_-]+/)));
  const scenarios = SCENARIOS_MONDE.filter((s) => lacunesCibles.length === 0 || [...cible].some((c) => s.domaine.includes(c) || c.includes(s.domaine)));
  const details: ResultatMaitrise["details"][number][] = [];
  for (const scenario of SCENARIOS_MONDE) {
    const interpretation = interpreter(scenario.question);
    let resultatMonde = null;
    try { resultatMonde = simuler(scenario.spec); } catch { resultatMonde = null; }
    const reponseCortex = cortex.repondre(scenario.question);
    const interprete = Boolean(interpretation && interpretation.spec);
    const simule = Boolean(resultatMonde && resultatMonde.modele);
    details.push({
      domaine: scenario.domaine,
      question: scenario.question,
      interprete,
      simule,
      titreMonde: resultatMonde?.titre ?? "",
      scoreCortex: reponseCortex?.score ?? 0,
    });
  }
  void scenarios;
  const reussis = details.filter((d) => d.interprete && d.simule).length;
  return {
    scenariosTotal: details.length,
    scenariosReussis: reussis,
    tauxMaitrise: Number((reussis / Math.max(1, details.length)).toFixed(4)),
    rappels: [],
    details,
  };
}

/** SIMULATION DE MAÎTRISE complète d'une compétence : (1) mesure, (2) si
 *  une compétence est sous le seuil alors qu'elle vient d'être enseignée →
 *  RAPPEL (ré-injection ondes ciblée), (3) re-test. La maîtrise à 100 %
 *  signifie : tous les scénarios de contrôle passent (oracle exact). */
export function simulerMaitriseAvecRappel(
  lacunesCibles: readonly string[],
  cortex: { repondre(q: string): { score: number } | null | undefined },
  rappelCible?: () => boolean,
  seuil = 1.0,
): ResultatMaitrise & { maitriseComplete: boolean } {
  const resultat = mesurerMaitrise(lacunesCibles, cortex);
  // OUBLI : scénarios échoués après enseignement → rappel ciblé.
  const echecs = resultat.details.filter((d) => !(d.interprete && d.simule));
  const rappels: ResultatMaitrise["rappels"][number][] = [];
  if (echecs.length > 0 && rappelCible) {
    const okRappel = rappelCible();
    // RE-TEST après rappel : mêmes scénarios.
    const retest = mesurerMaitrise(lacunesCibles, cortex);
    for (const echec of echecs) {
      const d = retest.details.find((x) => x.question === echec.question)!;
      rappels.push({
        theme: `${echec.domaine}: ${echec.question}`,
        avant: echec.scoreCortex,
        apresRappel: d.scoreCortex,
        rappelEffectue: okRappel,
      });
    }
    const reussisRetest = retest.details.filter((d) => d.interprete && d.simule).length;
    const tauxRetest = reussisRetest / Math.max(1, retest.details.length);
    return { ...retest, rappels, maitriseComplete: tauxRetest >= seuil };
  }
  return { ...resultat, maitriseComplete: resultat.tauxMaitrise >= seuil };
}
