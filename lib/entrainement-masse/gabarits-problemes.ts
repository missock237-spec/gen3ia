/* ------------------------------------------------------------------ */
/* GABARITS DE PROBLÈMES COMPLEXES — étape 3 de la boucle du mandat       */
/*                                                                        */
/* « Crée plusieurs exemples d'exercices et de problèmes complexes avec   */
/* la méthode de résolution conversationnelle » — chaque paire entraîne   */
/* gen3 sur la MÉTHODE (décomposition en étapes, extraction des données,  */
/* calcul, vérification) et non sur la réponse brute : le but du mandat   */
/* est que gen3 RÉFLÉCHISSE avec ses données, pas qu'il recopie.          */
/*                                                                        */
/* Chaque classe de problème porte : un lexique de détection, un          */
/* énoncé paramétrique, la MÉTHODE de résolution en langage naturel       */
/* (étapes conversationnelles) et un SOLVEUR EXACT (la vérité terrain).   */
/* ------------------------------------------------------------------ */

export interface PaireGabarit {
  motif: string;
  reponse: string;
  theme: string;
}

export interface ParametresProbleme {
  readonly [cle: string]: number;
}

export interface ClasseProbleme {
  readonly id: string;
  /** Lexique de détection (routing automatique — outil « solveur »). */
  readonly motsCles: readonly string[];
  /** Énoncé paramétrique (déterministe via le rng fourni). */
  readonly enonce: (rng: () => number) => { question: string; parametres: ParametresProbleme };
  /** La MÉTHODE de résolution conversationnelle complète (texte appris). */
  readonly methode: (parametres: ParametresProbleme) => string;
  /** SOLVEUR EXACT — la vérité terrain (vérification du monde réel). */
  readonly resoudre: (parametres: ParametresProbleme) => number;
}

/** RNG déterministe (mulberry32). */
export function rngDepuisSeedMasse(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (x: number): number => Math.round(x * 100) / 100;

export const CLASSES_PROBLEMES: readonly ClasseProbleme[] = [
  {
    id: "pourcentage-double-variation",
    motsCles: ["remise", "hausse", "pourcent", "%", "prix final"],
    enonce: (rng) => {
      const p = 80 + Math.floor(rng() * 620);
      const t = 10 + Math.floor(rng() * 40);
      const h = 5 + Math.floor(rng() * 25);
      return {
        question: `Un article coûte ${p} euros. Une remise de ${t} % est appliquée, puis le nouveau prix augmente de ${h} %. Quel est le prix final ?`,
        parametres: { p, t, h },
      };
    },
    methode: (pa) =>
      "Méthode de résolution (étapes) : " +
      `1) Le prix initial est ${pa.p} euros. ` +
      `2) Une remise de ${pa.t} % enlève ${pa.t} pour cent du prix : facteur de réduction = 1 − ${pa.t}/100 = ${r2(1 - pa.t / 100)}. ` +
      `3) Prix après remise = ${pa.p} × ${r2(1 - pa.t / 100)} = ${r2(pa.p * (1 - pa.t / 100))} euros. ` +
      `4) La hausse de ${pa.h} % multiplie ce prix par 1 + ${pa.h}/100 = ${r2(1 + pa.h / 100)}. ` +
      `5) Prix final = ${r2(pa.p * (1 - pa.t / 100))} × ${r2(1 + pa.h / 100)} = ${r2(pa.p * (1 - pa.t / 100) * (1 + pa.h / 100))} euros. ` +
      `Vérification : les deux variations ne se compensent pas (les pourcentages s'appliquent à des bases différentes) — le résultat est cohérent avec un prix entre ${r2(pa.p * 0.6)} et ${r2(pa.p * 1.3)}.`,
    resoudre: (pa) => r2(pa.p * (1 - pa.t / 100) * (1 + pa.h / 100)),
  },
  {
    id: "vitesse-distance-moyenne",
    motsCles: ["km/h", "vitesse moyenne", "distance totale", "roule"],
    enonce: (rng) => {
      const v1 = 40 + Math.floor(rng() * 80);
      const h1 = 1 + Math.floor(rng() * 5);
      const v2 = 50 + Math.floor(rng() * 70);
      const h2 = 1 + Math.floor(rng() * 5);
      return {
        question: `Un camion roule à ${v1} km/h pendant ${h1} heures, puis à ${v2} km/h pendant ${h2} heures. Quelle est la distance totale et la vitesse moyenne sur l'ensemble du trajet ?`,
        parametres: { v1, h1, v2, h2 },
      };
    },
    methode: (pa) =>
      "Méthode de résolution (étapes) : " +
      `1) Distance du premier tronçon = ${pa.v1} × ${pa.h1} = ${pa.v1 * pa.h1} km. ` +
      `2) Distance du second tronçon = ${pa.v2} × ${pa.h2} = ${pa.v2 * pa.h2} km. ` +
      `3) Distance totale = ${pa.v1 * pa.h1} + ${pa.v2 * pa.h2} = ${pa.v1 * pa.h1 + pa.v2 * pa.h2} km. ` +
      `4) Durée totale = ${pa.h1} + ${pa.h2} = ${pa.h1 + pa.h2} heures. ` +
      `5) Vitesse moyenne = distance totale ÷ durée totale = ${pa.v1 * pa.h1 + pa.v2 * pa.h2} ÷ ${pa.h1 + pa.h2} = ${r2((pa.v1 * pa.h1 + pa.v2 * pa.h2) / (pa.h1 + pa.h2))} km/h. ` +
      "Vérification : la vitesse moyenne est pondérée par les durées, jamais la moyenne simple des deux vitesses.",
    resoudre: (pa) => r2((pa.v1 * pa.h1 + pa.v2 * pa.h2) / (pa.h1 + pa.h2)),
  },
  {
    id: "interets-composes",
    motsCles: ["capital", "intérêts composés", "placé", "par an"],
    enonce: (rng) => {
      const c = 1_000 + Math.floor(rng() * 49_000);
      const t = 2 + Math.floor(rng() * 10);
      const n = 3 + Math.floor(rng() * 12);
      return {
        question: `Un capital de ${c} euros est placé à ${t} % par an avec intérêts composés pendant ${n} ans. Quel est le montant final ?`,
        parametres: { c, t, n },
      };
    },
    methode: (pa) =>
      "Méthode de résolution (étapes) : " +
      `1) Les intérêts composés multiplient le capital chaque année par (1 + ${pa.t}/100) = ${r2(1 + pa.t / 100)}. ` +
      `2) Après ${pa.n} ans : montant = ${pa.c} × ${r2(1 + pa.t / 100)}^${pa.n}. ` +
      `3) Calcul : ${pa.c} × ${r2(Math.pow(1 + pa.t / 100, pa.n))} = ${r2(pa.c * Math.pow(1 + pa.t / 100, pa.n))} euros. ` +
      "Vérification : le montant croît chaque année du même facteur — jamais une addition simple des intérêts (ce serait des intérêts simples).",
    resoudre: (pa) => r2(pa.c * Math.pow(1 + pa.t / 100, pa.n)),
  },
  {
    id: "dilution-concentration",
    motsCles: ["sirop", "concentration", "dilu", "complète", "litres"],
    enonce: (rng) => {
      const c1 = 20 + Math.floor(rng() * 70);
      const v = 2 + Math.floor(rng() * 8);
      const v2 = v * 2 + Math.floor(rng() * 10);
      return {
        question: `Un sirop contient ${c1} % de sucre. On prélève ${v} litres de ce sirop et on complète avec de l'eau jusqu'à ${v2} litres au total. Quelle est la concentration finale en sucre ?`,
        parametres: { c1, v, v2 },
      };
    },
    methode: (pa) =>
      "Méthode de résolution (étapes) : " +
      `1) Quantité de sucre prélevée = ${pa.v} × ${pa.c1}/100 = ${r2((pa.v * pa.c1) / 100)} litres de sucre. ` +
      `2) Le volume final est ${pa.v2} litres (l'eau ajoutée ne contient pas de sucre). ` +
      `3) Concentration finale = ${r2((pa.v * pa.c1) / 100)} ÷ ${pa.v2} × 100 = ${r2(((pa.v * pa.c1) / 100 / pa.v2) * 100)} %. ` +
      "Vérification : la quantité de sucre est conservée, seul le volume change — la concentration ne peut qu'avaluer vers le bas.",
    resoudre: (pa) => r2(((pa.v * pa.c1) / 100 / pa.v2) * 100),
  },
  {
    id: "partage-proportionnel",
    motsCles: ["partager", "proportions", "parts", "somme"],
    enonce: (rng) => {
      const s = 6_000 + Math.floor(rng() * 90_000);
      const a = 1 + Math.floor(rng() * 6);
      const b = 1 + Math.floor(rng() * 6);
      const c = 1 + Math.floor(rng() * 6);
      return {
        question: `On partage une somme de ${s} euros entre trois personnes dans les proportions ${a} : ${b} : ${c}. Quelles sont les trois parts ?`,
        parametres: { s, a, b, c },
      };
    },
    methode: (pa) => {
      const total = pa.a + pa.b + pa.c;
      return "Méthode de résolution (étapes) : " +
        `1) Nombre total de parts = ${pa.a} + ${pa.b} + ${pa.c} = ${total}. ` +
        `2) Valeur d'une part = ${pa.s} ÷ ${total} = ${r2(pa.s / total)} euros. ` +
        `3) Première part = ${pa.a} × ${r2(pa.s / total)} = ${r2((pa.a * pa.s) / total)} euros ; deuxième = ${r2((pa.b * pa.s) / total)} euros ; troisième = ${r2((pa.c * pa.s) / total)} euros. ` +
        `Vérification : la somme des trois parts = ${r2(pa.s)} euros, exactement la somme d'origine.`;
    },
    resoudre: (pa) => r2((pa.a * pa.s) / (pa.a + pa.b + pa.c)),
  },
  {
    id: "moyenne-ponderee",
    motsCles: ["moyenne", "coefficients", "notes"],
    enonce: (rng) => {
      const n1 = 8 + Math.floor(rng() * 12);
      const n2 = 8 + Math.floor(rng() * 12);
      const c1 = 1 + Math.floor(rng() * 4);
      const c2 = 1 + Math.floor(rng() * 4);
      return {
        question: `Un étudiant obtient ${n1}/20 avec coefficient ${c1} et ${n2}/20 avec coefficient ${c2}. Quelle est sa moyenne pondérée ?`,
        parametres: { n1, n2, c1, c2 },
      };
    },
    methode: (pa) => {
      const totalC = pa.c1 + pa.c2;
      return "Méthode de résolution (étapes) : " +
        `1) Points pondérés : ${pa.n1} × ${pa.c1} = ${pa.n1 * pa.c1} et ${pa.n2} × ${pa.c2} = ${pa.n2 * pa.c2}. ` +
        `2) Somme des coefficients = ${totalC}. ` +
        `3) Moyenne = (${pa.n1 * pa.c1} + ${pa.n2 * pa.c2}) ÷ ${totalC} = ${r2((pa.n1 * pa.c1 + pa.n2 * pa.c2) / totalC)}/20. ` +
        "Vérification : la moyenne pondérée est toujours comprise entre les deux notes extrêmes.";
    },
    resoudre: (pa) => r2((pa.n1 * pa.c1 + pa.n2 * pa.c2) / (pa.c1 + pa.c2)),
  },
  {
    id: "equation-premier-degre",
    motsCles: ["équation", "résoudre", "inconnue"],
    enonce: (rng) => {
      const a = 2 + Math.floor(rng() * 9);
      const b = 3 + Math.floor(rng() * 30);
      // Garantit a ≠ c (sinon l'équation n'a pas de solution unique) :
      let c = 2 + Math.floor(rng() * 9);
      if (c === a) c = a + 1;
      const d = 5 + Math.floor(rng() * 40);
      return {
        question: `Résoudre l'équation ${a}(x + ${b}) − ${d} = ${c}x + ${b - 1}. Quelle est la valeur de x ?`,
        parametres: { a, b, c, d },
      };
    },
    methode: (pa) => {
      const gaucheCst = pa.a * pa.b - pa.d;
      const xNum = pa.b - 1 - gaucheCst;
      const xDen = pa.a - pa.c;
      const x = xNum / xDen;
      return "Méthode de résolution (étapes) : " +
        `1) Développer : ${pa.a}x + ${pa.a * pa.b} − ${pa.d} = ${pa.c}x + ${pa.b - 1}. ` +
        `2) Réduire à gauche : ${pa.a}x + ${gaucheCst} = ${pa.c}x + ${pa.b - 1}. ` +
        `3) Regrouper les x : ${pa.a - pa.c}x = ${pa.b - 1} − ${gaucheCst} = ${xNum}. ` +
        `4) Diviser : x = ${xNum} ÷ ${xDen} = ${r2(x)}. ` +
        `Vérification en substituant x = ${r2(x)} dans l'équation d'origine : les deux membres sont égaux.`;
    },
    resoudre: (pa) => r2((pa.b - 1 - (pa.a * pa.b - pa.d)) / (pa.a - pa.c)),
  },
  {
    id: "age-relatif",
    motsCles: ["âge", "ans", "frère", "dans"],
    enonce: (rng) => {
      const actuel = 18 + Math.floor(rng() * 40);
      const ecart = 3 + Math.floor(rng() * 20);
      const futur = 5 + Math.floor(rng() * 15);
      return {
        question: `Awa a ${actuel} ans et son frère Moussa a ${ecart} ans de moins qu'elle. Quel sera l'âge de Moussa dans ${futur} ans ?`,
        parametres: { actuel, ecart, futur },
      };
    },
    methode: (pa) =>
      "Méthode de résolution (étapes) : " +
      `1) Âge actuel de Moussa = ${pa.actuel} − ${pa.ecart} = ${pa.actuel - pa.ecart} ans. ` +
      `2) Dans ${pa.futur} ans, chacun vieillit de ${pa.futur} ans : ${pa.actuel - pa.ecart} + ${pa.futur} = ${pa.actuel - pa.ecart + pa.futur} ans. ` +
      "Vérification : l'écart d'âge entre frères reste constant quelle que soit l'époque.",
    resoudre: (pa) => pa.actuel - pa.ecart + pa.futur,
  },
];

/** Génère N paires d'entraînement « problème → méthode de résolution
 * conversationnelle complète » (déterministes, valeurs variées). */
export function genererPairesExercices(nombreParClasse: number, seed: number): PaireGabarit[] {
  const paires: PaireGabarit[] = [];
  let compteur = 0;
  for (const classe of CLASSES_PROBLEMES) {
    for (let i = 0; i < nombreParClasse; i += 1) {
      const rng = rngDepuisSeedMasse(seed ^ (compteur * 2654435761));
      compteur += 1;
      const { question, parametres } = classe.enonce(rng);
      const solution = classe.resoudre(parametres);
      const reponse = `${classe.methode(parametres)}\nRÉPONSE FINALE : ${solution}.`;
      paires.push({ motif: question, reponse, theme: `probleme:${classe.id}` });
    }
  }
  return paires;
}
