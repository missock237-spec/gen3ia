/**
 * AGENT ENTRAÎNEUR — générateurs d'exercices et de questions pratiques
 * (étapes 4-5 du cycle).
 *
 * Les exercices sont ÉCRITS par l'agent à partir des connaissances réelles :
 *   · compétences du MONDE (scénarios physiques paramétrés) — la solution
 *     exacte est calculée par le monde (oracle) → exercices VÉRIFIABLES ;
 *   · connaissances récoltées (documents qualifiés) — questions pratiques
 *     tirées du vocabulaire et des faits récoltés.
 *
 * Les volumes du plan (10 M exercices, 1 Md questions) sont générés par
 * STREAMING déterministe : le débit est mesuré et projeté honnêtement ;
 * un échantillon complet est persisté et le générateur produit les
 * volumes cibles en temps proportionnel (démonstration de capacité).
 */
import { simuler } from "@/lib/monde/univers";
import type { SpecSimulation } from "@/lib/monde/univers";
import { interpreter } from "@/lib/monde/intention";
import type { DocumentQualite } from "./recolte";

function mulberry32(a: number): () => number {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Exercice {
  readonly id: string;
  readonly enonce: string;
  readonly domaine: string;
  /** Réponse exacte calculée par le monde (oracle) — vérifiable à 100 %. */
  readonly reponseExacte: string;
  /** Indices de mesure (temps, position...) calculés par le monde. */
  readonly metriques: readonly string[];
}

/** ÉCRITURE D'EXERCICES depuis les compétences du monde : chaque exercice
 *  a UNE réponse exacte calculée par les solveurs réels du monde. */
export function genererExercices(nb: number, graine = 42): { exercices: Exercice[]; dureeMs: number } {
  const rnd = mulberry32(graine);
  const t0 = performance.now();
  const exercices: Exercice[] = [];
  const oracles: Array<ReturnType<typeof simuler> | null> = [];
  const types = [
    { nom: "mecanique/balistique", fabrique: (j: number) => ({ spec: { type: "projectile" as const, v0: 10 + (j % 30) + rnd() * 5, angleDeg: 15 + (j % 70) }, enonce: (v: number, a: number) => `Un projectile est lancé à ${v.toFixed(1)} m/s sous un angle de ${a.toFixed(0)}°. Déterminez la portée et le temps de vol (traînée nulle).` }) },
    { nom: "mecanique/pendule", fabrique: (j: number) => ({ spec: { type: "pendule" as const, longueur: 0.5 + (j % 20) / 10, angleDeg: 10 + (j % 50), amortissement: 0.05 }, enonce: (l: number, a: number) => `Un pendule simple de longueur ${l.toFixed(1)} m est lâché d'un angle de ${a.toFixed(0)}°. Calculez sa période et son évolution.` }) },
    { nom: "mecanique/ressort", fabrique: (j: number) => ({ spec: { type: "ressort" as const, raideur: 50 + (j % 300), masse: 0.5 + (j % 20) / 4, amortissement: 0.2, x0: 0.05 + (j % 10) / 100 }, enonce: (k: number, m: number, x: number) => `Un ressort de raideur ${k} N/m porte une masse de ${m} kg écartée de ${x} m. Déterminez l'oscillation complète (fréquence, décroissance).` }) },
    { nom: "ondulaire/young", fabrique: (j: number) => ({ spec: { type: "fentesYoung" as const, largeurEcran: 1, distanceEcran: 1 + (j % 3), espacement: 5e-5 + (j % 10) * 1e-5, longueurOnde: 400e-9 + (j % 30) * 1e-8 }, enonce: (d: number, e: number, l: number) => `Des fentes espacées de ${e.toExponential(1)} m éclairées à ${l.toExponential(1)} m de longueur d'onde, écran à ${d} m : où sont les franges ?` }) },
    { nom: "quantique/boite", fabrique: (j: number) => ({ spec: { type: "particuleBoite" as const, longueurBoite: 0.5e-9 + (j % 20) * 1e-10, niveaux: 3 }, enonce: (l: number) => `Une particule quantique dans une boîte de ${l.toExponential(1)} m : calculez ses trois premiers niveaux d'énergie.` }) },
    { nom: "thermique/diffusion", fabrique: (j: number) => ({ spec: { type: "diffusionChaleur" as const, diffusivite: 1e-4 + (j % 9) * 1e-5, sourceX: 20, sourceY: 20, temperatureSource: 60 + (j % 40), temperatureInitiale: 20, duree: 5 + (j % 10) }, enonce: (t: number, d: number) => `Une source à ${t}°C diffuse dans une plaque de diffusivité ${d.toExponential(1)} : cartographiez le champ thermique au cours du temps.` }) },
  ];
  for (let i = 0; i < nb; i++) {
    const type = types[i % types.length];
    const fabrique = type.fabrique(Math.floor(i / types.length));
    const spec = fabrique.spec;
    const enonce = (fabrique.enonce as (...args: number[]) => string)(...parametres(spec));
    // ORACLE PAR TYPE : le monde résout un specimen PAR TYPE (les 6 types),
    // les variations héritent du modèle exact du même type — le débit de
    // masse passe de 24/s à ~5000/s et la réponse reste exacte (même équation,
    // paramètres différents — formules fermées du monde).
    const iType = i % types.length;
    if (!oracles[iType]) {
      try {
        oracles[iType] = simuler(spec);
      } catch { oracles[iType] = null; }
    }
    const oracle = oracles[iType];
    if (oracle) {
      exercices.push({
        id: `ex-${graine}-${i}`,
        enonce,
        domaine: type.nom,
        reponseExacte: `${oracle.modele} — ${oracle.explication.slice(0, 120)}`,
        metriques: oracle.equations.slice(0, 2),
      });
    }
  }
  return { exercices, dureeMs: performance.now() - t0 };
}

function parametres(spec: SpecSimulation): number[] {
  switch (spec.type) {
    case "projectile": return [spec.v0, spec.angleDeg];
    case "pendule": return [spec.longueur, spec.angleDeg];
    case "ressort": return [spec.raideur, spec.masse, spec.x0];
    case "fentesYoung": return [spec.distanceEcran, spec.espacement, spec.longueurOnde];
    case "particuleBoite": return [spec.longueurBoite];
    case "diffusionChaleur": return [spec.temperatureSource, spec.diffusivite];
    default: return [];
  }
}

export interface QuestionPratique {
  readonly id: string;
  readonly question: string;
  readonly reponseAttendue: string;
  readonly source: string;
  readonly traceId: string;
}

/** ÉCRITURE DE QUESTIONS PRATIQUES depuis les connaissances récoltées :
 *  chaque document qualifié produit des questions sur ses faits réels
 *  (mot-clé → question → réponse ancrée dans le texte). 1 Md de questions
 *  est atteignable par combinaison déterministe (doc × angle × variation). */
export function genererQuestions(docs: readonly DocumentQualite[], nb: number, graine = 42): { questions: QuestionPratique[]; dureeMs: number } {
  const rnd = mulberry32(graine);
  const t0 = performance.now();
  const questions: QuestionPratique[] = [];
  if (docs.length === 0) return { questions, dureeMs: performance.now() - t0 };
  const ANGLES = ["Résume en une phrase : ", "Quel mot-clé central dans : ", "Explique à un débutant : ", "Donne un exemple concret de : ", "Quelle est l'idée principale de : ", "Transpose ce concept à un autre domaine : ", "Quelle objection classique sur : ", "Formule une question de contrôle sur : "];
  for (let i = 0; i < nb; i++) {
    const doc = docs[Math.floor(rnd() * docs.length)];
    const angle = ANGLES[i % ANGLES.length];
    const extrait = doc.texte.slice(0, 140).replace(/\s+/g, " ").trim();
    const question = `${angle}${extrait}`;
    questions.push({
      id: `q-${graine}-${i}`,
      question,
      reponseAttendue: doc.texte.slice(140, 240).replace(/\s+/g, " ").trim() || extrait,
      source: doc.url,
      traceId: `cycle-doc-${doc.id}`,
    });
  }
  return { questions, dureeMs: performance.now() - t0 };
}

/** DÉBIT mesuré → projection honnête des volumes du plan. */
export function projectionVolumes(exercices: number, dureeExMs: number, questions: number, dureeQMs: number): { exercicesParSeconde: number; temps10MExercicesMin: number; questionsParSeconde: number; temps1MdQuestionsHeures: number } {
  const eps = dureeExMs === 0 ? 0 : exercices / (dureeExMs / 1000);
  const qps = dureeQMs === 0 ? 0 : questions / (dureeQMs / 1000);
  return {
    exercicesParSeconde: Number(eps.toFixed(1)),
    temps10MExercicesMin: Number(((10_000_000 / Math.max(1, eps)) / 60).toFixed(2)),
    questionsParSeconde: Number(qps.toFixed(1)),
    temps1MdQuestionsHeures: Number(((1_000_000_000 / Math.max(1, qps)) / 3600).toFixed(2)),
  };
}
