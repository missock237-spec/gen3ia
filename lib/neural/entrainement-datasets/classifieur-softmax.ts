/**
 * CLASSIFIEUR SOFTMAX — cœur d'APPRENTISSAGE SUPERVISÉ RÉEL de gen3ia
 * (entraînement par descente de gradient, zéro dépendance externe).
 *
 * Mission (demande propriétaire 2026-12-04) : à partir de datasets de
 * qualité (Hugging Face, Kaggle), gen3 doit « faire la distinction entre
 * chaque chose » — reconnaissance entraînable sur CPU, déterministe,
 * persistable en JSON, intégrable aux pipelines multimodaux.
 *
 * Caractéristiques :
 *  - softmax multiclasse + entropie croisée, L2 ;
 *  - standardisation des entrées (moyenne/écart appris = scaler intégré) ;
 *  - initialisation et mélange SEMÉS (même dataset → mêmes poids bit à bit) ;
 *  - métriques honnêtes : exactitude, rappel par classe, historique de perte.
 *
 * HONNÊTETÉ : c'est une régression logistique multiclasse entraînée —
 * pas un réseau profond ; les exactitudes attendues sont celles d'un
 * modèle linéaire sur des caractéristiques artisanales, et elles sont
 * rapportées TELLES QUELLES.
 */

/** PRNG mulberry32 (déterministe, sans dépendance). */
export function prng32(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Scaler {
  moyennes: number[];
  ecarts: number[];
}

export interface MetriquesClassifieur {
  exactitude: number;
  parClasse: Record<string, { rappel: number; echantillons: number }>;
  perte: number;
  historiquePerte: number[];
}

export interface ModeleClassifieur {
  nom: string;
  classes: readonly string[];
  dimensions: number;
  scaler: Scaler;
  /** Poids W[classe][dimension] et biais b[classe]. */
  W: number[][];
  b: number[];
  metriques: MetriquesClassifieur;
  entraineLe: string;
  source: string;
}

function appliquerScaler(x: readonly number[], scaler: Scaler | null): number[] {
  if (!scaler) return [...x];
  return x.map((v, i) => {
    const e = scaler.ecarts[i] || 1;
    return (v - scaler.moyennes[i]) / e;
  });
}

function softmax(scores: number[]): number[] {
  const max = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - max));
  const somme = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((e) => e / somme);
}

export class ClassifieurSoftmax {
  readonly classes: readonly string[];
  readonly dimensions: number;
  W: number[][] = [];
  b: number[] = [];
  scaler: Scaler | null = null;
  historiquePerte: number[] = [];

  constructor(classes: readonly string[], dimensions: number, graine = 42) {
    this.classes = [...classes];
    this.dimensions = dimensions;
    const rng = prng32(graine);
    // Initialisation Xavier légère (petits poids symétriques rompus par le PRNG).
    const amplitude = Math.sqrt(6 / (dimensions + classes.length));
    this.W = classes.map(() =>
      Array.from({ length: dimensions }, () => (rng() * 2 - 1) * amplitude),
    );
    this.b = classes.map(() => 0);
  }

  /** Standardise les caractéristiques APPRISES sur le jeu d'entraînement. */
  ajusterScaler(echantillons: readonly number[][]): void {
    const d = this.dimensions;
    const moyennes = Array.from({ length: d }, (_, i) =>
      echantillons.reduce((a, e) => a + (e[i] ?? 0), 0) / Math.max(1, echantillons.length));
    const ecarts = Array.from({ length: d }, (_, i) => {
      const m = moyennes[i]!;
      const v = echantillons.reduce((a, e) => a + ((e[i] ?? 0) - m) ** 2, 0) / Math.max(1, echantillons.length);
      return Math.sqrt(v) || 1;
    });
    this.scaler = { moyennes, ecarts };
  }

  private scores(xBrut: readonly number[]): number[] {
    const x = appliquerScaler(xBrut, this.scaler);
    return this.classes.map((_, k) =>
      this.W[k]!.reduce((a, w, i) => a + w * (x[i] ?? 0), this.b[k] ?? 0));
  }

  /** Distribution de probabilités sur les classes. */
  probas(x: readonly number[]): number[] {
    return softmax(this.scores(x));
  }

  /** Classe prédite + confiance (probabilité max). */
  predire(x: readonly number[]): { classe: string; confiance: number } {
    const p = this.probas(x);
    let meilleur = 0;
    for (let i = 1; i < p.length; i++) if (p[i]! > p[meilleur]!) meilleur = i;
    return { classe: this.classes[meilleur]!, confiance: p[meilleur]! };
  }

  /** ENTRAÎNEMENT RÉEL : entropie croisée + L2, descente de gradient
   *  full-batch, décroissance linéaire du taux. Retourne la perte finale. */
  entrainer(
    echantillons: readonly { x: number[]; y: number }[],
    options: { epochs?: number; taux?: number; l2?: number; graineMelange?: number } = {},
  ): MetriquesClassifieur {
    const epochs = options.epochs ?? 300;
    const tauxInitial = options.taux ?? 0.5;
    const l2 = options.l2 ?? 1e-3;
    const rng = prng32(options.graineMelange ?? 7);
    const indices = echantillons.map((_, i) => i);
    const n = Math.max(1, echantillons.length);
    this.historiquePerte = [];

    for (let epoch = 0; epoch < epochs; epoch++) {
      const taux = tauxInitial * (1 - epoch / epochs);
      // Mélange Fisher-Yates semé (déterministe).
      for (let i = indices.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [indices[i], indices[j]] = [indices[j]!, indices[i]!];
      }
      const gW = this.classes.map(() => Array<number>(this.dimensions).fill(0));
      const gb = Array<number>(this.classes.length).fill(0);
      let perte = 0;
      for (const idx of indices) {
        const { x, y } = echantillons[idx]!;
        const p = softmax(this.scores(x));
        perte += -Math.log(Math.max(1e-12, p[y]!));
        const xNormal = appliquerScaler(x, this.scaler);
        for (let k = 0; k < this.classes.length; k++) {
          const delta = (p[k]! - (k === y ? 1 : 0)) / n;
          gb[k]! += delta;
          const gk = gW[k]!;
          for (let i = 0; i < this.dimensions; i++) gk[i]! += delta * (xNormal[i] ?? 0);
        }
      }
      for (let k = 0; k < this.classes.length; k++) {
        const wk = this.W[k]!;
        const gk = gW[k]!;
        for (let i = 0; i < this.dimensions; i++) {
          wk[i]! -= taux * (gk[i]! + l2 * wk[i]!);
        }
        this.b[k]! -= taux * gb[k]!;
      }
      const perteMoyenne = perte / n;
      this.historiquePerte.push(perteMoyenne);
    }

    return this.evaluer(echantillons);
  }

  /** Évaluation honnête : exactitude, rappel par classe, perte moyenne. */
  evaluer(echantillons: readonly { x: number[]; y: number }[]): MetriquesClassifieur {
    const compteOk: Record<number, number> = {};
    const compteTotal: Record<number, number> = {};
    let ok = 0;
    let perte = 0;
    for (const { x, y } of echantillons) {
      const p = softmax(this.scores(x));
      perte += -Math.log(Math.max(1e-12, p[y] ?? 1e-12));
      let meilleur = 0;
      for (let i = 1; i < p.length; i++) if (p[i]! > p[meilleur]!) meilleur = i;
      compteTotal[y] = (compteTotal[y] ?? 0) + 1;
      if (meilleur === y) {
        ok += 1;
        compteOk[y] = (compteOk[y] ?? 0) + 1;
      }
    }
    const parClasse: Record<string, { rappel: number; echantillons: number }> = {};
    for (let k = 0; k < this.classes.length; k++) {
      const total = compteTotal[k] ?? 0;
      parClasse[this.classes[k]!] = {
        rappel: total > 0 ? (compteOk[k] ?? 0) / total : 0,
        echantillons: total,
      };
    }
    return {
      exactitude: echantillons.length > 0 ? ok / echantillons.length : 0,
      parClasse,
      perte: echantillons.length > 0 ? perte / echantillons.length : 0,
      historiquePerte: this.historiquePerte,
    };
  }

  /** Sérialisation JSON (persistance du modèle entraîné). */
  serialiser(nom: string, source: string, metriques: MetriquesClassifieur): ModeleClassifieur {
    return {
      nom,
      classes: this.classes,
      dimensions: this.dimensions,
      scaler: this.scaler ?? { moyennes: [], ecarts: [] },
      W: this.W,
      b: this.b,
      metriques,
      entraineLe: new Date().toISOString().slice(0, 10),
      source,
    };
  }

  /** Charge un modèle sérialisé (prêt à prédire, sans ré-entraînement). */
  static charger(m: ModeleClassifieur): ClassifieurSoftmax {
    const c = new ClassifieurSoftmax(m.classes, m.dimensions);
    c.W = m.W;
    c.b = m.b;
    c.scaler = m.scaler;
    return c;
  }
}
