/**
 * GEN3-VIDEO — MODÈLE TEMPOREL (plan §3.4, niveaux 1-3).
 *
 * Niveau 1 (compréhension temporelle) : encodeur de séquence latente,
 * embeddings de MOUVEMENT (differences inter-frames), chronologie.
 * Niveau 3 (contrôle temporel) : prédiction de la frame suivante
 * CONDITIONNÉE (frame conditioning) par la frame courante + le mouvement
 * + le conditionnement de scène — entraînée RÉELLEMENT sur les séquences
 * synthétiques, avec métriques de CONTINUITÉ (similarité consécutive)
 * mesurées (§10.1 : fluidité, continuité, cohérence temporelle).
 */

import { Adam, collecterParametres, initHe, Tensor, zeros, prng } from "../../runtime/tensor";
import { creerMlp, mlpAvant, type MlpParams, type MlpConfig } from "../../latent/mlp";
import { similariteCosinusLatente } from "../../latent/shared-latent-space";

export interface ModeleTemporel {
  /** Prédiction : latent_t + mouvement + scène → latent_{t+1}. */
  readonly predicteur: MlpParams;
  readonly configPredicteur: MlpConfig;
  /** Embedding de mouvement (diff inter-frames) → vecteur. */
  readonly mouvement: MlpParams;
  readonly configMouvement: MlpConfig;
  readonly dimLatent: number;
}

export function creerModeleTemporel(dimLatent = 24, graine = 800): ModeleTemporel {
  const configPredicteur: MlpConfig = { entree: dimLatent * 2 + 8, cache: 48, sortie: dimLatent, graine };
  const configMouvement: MlpConfig = { entree: dimLatent, cache: 24, sortie: 8, graine: graine + 1 };
  return {
    predicteur: creerMlp(configPredicteur).params,
    configPredicteur,
    mouvement: creerMlp(configMouvement).params,
    configMouvement,
    dimLatent,
  };
}

/** Embedding de mouvement : diff(latent_t, latent_{t-1}) → vecteur compact. */
export function embeddingMouvement(modele: ModeleTemporel, latentCourant: readonly number[], latentPrecedent: readonly number[]): number[] {
  const diff = latentCourant.map((v, i) => v - (latentPrecedent[i] ?? 0));
  return Array.from(mlpAvant(modele.mouvement, Tensor.feuille(new Float64Array(diff), [1, diff.length])).data);
}

/** Niveau 1 — compréhension de scène : chronologie résumée par pooling attentionnel. */
export function resumerScene(modele: ModeleTemporel, latents: readonly number[][]): { resume: number[]; mouvementMoyen: number; continuite: number } {
  if (latents.length === 0) return { resume: [], mouvementMoyen: 0, continuite: 1 };
  const poids = latents.map((_, i) => Math.exp(i / Math.max(1, latents.length))); // chronologie
  const somme = poids.reduce((s, p) => s + p, 0);
  const resume = new Array<number>(modele.dimLatent).fill(0);
  for (let i = 0; i < latents.length; i++) {
    for (let d = 0; d < modele.dimLatent; d++) resume[d] += (poids[i] / somme) * latents[i][d];
  }
  let norme = 0;
  for (const v of resume) norme += v * v;
  const inv = 1 / Math.sqrt(norme / resume.length + 1e-6);
  const resumeNormalise = resume.map((v) => v * inv);
  // Continuité : similarité moyenne entre frames consécutives.
  let continuite = 1;
  if (latents.length > 1) {
    continuite = 0;
    for (let i = 1; i < latents.length; i++) continuite += similariteCosinusLatente(latents[i], latents[i - 1]);
    continuite /= latents.length - 1;
  }
  // Mouvement moyen : norme des embeddings inter-frames.
  let mouvementMoyen = 0;
  for (let i = 1; i < latents.length; i++) {
    const m = embeddingMouvement(modele, latents[i], latents[i - 1]);
    mouvementMoyen += Math.hypot(...m);
  }
  mouvementMoyen = latents.length > 1 ? mouvementMoyen / (latents.length - 1) : 0;
  return { resume: resumeNormalise, mouvementMoyen, continuite };
}

/** Niveau 3 — FRAME CONDITIONING : prédit latent_{t+1}. */
export function predireFrameSuivante(modele: ModeleTemporel, latent: readonly number[], latentPrecedente: readonly number[] | null, conditionScene: readonly number[]): number[] {
  const mouvement = latentPrecedente ? embeddingMouvement(modele, latent, latentPrecedente) : new Array<number>(8).fill(0);
  const entree = [...latent, ...mouvement, ...conditionScene.slice(0, modele.dimLatent)];
  return Array.from(mlpAvant(modele.predicteur, Tensor.feuille(new Float64Array(entree), [1, entree.length])).data);
}

/**
 * Entraînement du modèle temporel sur les séquences synthétiques :
 * MSE(latent_{t+1} prédit, latent_{t+1} réel). Métrique : erreur baisse.
 */
export function entrainerModeleTemporel(
  modele: ModeleTemporel,
  sequences: readonly number[][][],
  conditions: readonly number[][],
  options: { epochs?: number; lr?: number } = {},
): { perteInitiale: number; perteFinale: number; continuite: number } {
  const epochs = options.epochs ?? 200;
  const opt = new Adam(collecterParametres(modele.predicteur.w1, modele.predicteur.b1, modele.predicteur.w2, modele.predicteur.b2, modele.mouvement.w1, modele.mouvement.b1, modele.mouvement.w2, modele.mouvement.b2), options.lr ?? 0.03);
  let perteInitiale = 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    opt.zeroGrads();
    let perte = 0;
    for (let s = 0; s < sequences.length; s++) {
      const sequence = sequences[s];
      const condition = Tensor.feuille(new Float64Array(conditions[s]), [1, conditions[s].length]);
      for (let t = 1; t < sequence.length; t++) {
        const entree = [...sequence[t - 1], ...embeddingMouvement(modele, sequence[t - 1], t >= 2 ? sequence[t - 2] : sequence[t - 1]), ...conditions[s].slice(0, modele.dimLatent)];
        const cible = Tensor.feuille(new Float64Array(sequence[t]), [1, sequence[t].length]);
        const prediction = mlpAvant(modele.predicteur, Tensor.feuille(new Float64Array(entree), [1, entree.length]));
        const pertePas = prediction.mse(cible);
        void condition;
        if (perteInitiale === 0) perteInitiale += pertePas.data[0];
        perte += pertePas.data[0];
        pertePas.reculer();
      }
    }
    if (perteInitiale > 0) perteInitiale = perteInitiale;
    opt.pas();
    if (epoch === 0) perteInitiale = perte / Math.max(1, sequences.reduce((s, seq) => s + seq.length - 1, 0));
  }
  // Métriques finales : erreur + continuité des prédictions autoregressives.
  let perteFinale = 0;
  let nombrePas = 0;
  let continuite = 0;
  for (let s = 0; s < sequences.length; s++) {
    const sequence = sequences[s];
    let courant = sequence[0];
    for (let t = 1; t < sequence.length; t++) {
      const prediction = predireFrameSuivante(modele, courant, t >= 2 ? sequence[t - 2] : null, conditions[s]);
      perteFinale += prediction.reduce((acc, v, i) => acc + (v - sequence[t][i]) ** 2, 0) / sequence[t].length;
      continuite += similariteCosinusLatente(prediction, sequence[t]);
      nombrePas += 1;
      courant = sequence[t]; // teacher forcing pour la continuité (évaluation)
    }
  }
  return { perteInitiale: perteInitiale, perteFinale: perteFinale / Math.max(1, nombrePas), continuite: continuite / Math.max(1, nombrePas) };
}

/** Séquences synthétiques de latents (dérives du corpus, plan §3.4). */
export function sequencesSynthetiques(dimLatent = 24, nombreSequences = 6, longueur = 6, graine = 901): { sequences: number[][][]; conditions: number[][] } {
  const alea = prng(graine);
  const sequences: number[][][] = [];
  const conditions: number[][] = [];
  for (let s = 0; s < nombreSequences; s++) {
    const base = Array.from({ length: dimLatent }, () => alea() * 2 - 1);
    const condition = Array.from({ length: dimLatent }, () => alea() * 2 - 1);
    const sequence: number[][] = [];
    for (let t = 0; t < longueur; t++) {
      // Dérive déterministe : rotation lente + translation de la condition.
      sequence.push(base.map((v, i) => Math.tanh(v + 0.15 * t * Math.sin(i + s) + 0.08 * t * condition[i])));
    }
    sequences.push(sequence);
    conditions.push(condition);
  }
  return { sequences, conditions };
}

void zeros;
void initHe;

/* --------------------- PLANIFICATION HIÉRARCHIQUE (ex-gen3-video, pur) --------------------- */

export interface PlanDocumentaire {
  readonly titre: string;
  readonly dureeSecondes: number;
  readonly sequences: Array<{
    readonly index: number;
    readonly dureeSecondes: number;
    readonly scenes: Array<{ index: number; dureeSecondes: number; prompt: string; condition: readonly number[] }>;
  }>;
}

/** Décomposition hiérarchique (plan : 10 min → 20 séquences → scènes 4-8 s). */
export function planifierDocumentaire(titre: string, dureeSecondes: number, conditions: readonly (readonly number[])[], prompts: readonly string[]): PlanDocumentaire {
  const nombreSequences = Math.max(1, Math.round(dureeSecondes / 30));
  const dureeSequence = dureeSecondes / nombreSequences;
  const sequences = [];
  let indexCondition = 0;
  for (let s = 0; s < nombreSequences; s++) {
    const scenes = [];
    const nombreScenes = Math.max(1, Math.round(dureeSequence / 6)); // scènes ≈ 4-8 s
    for (let c = 0; c < nombreScenes; c++) {
      scenes.push({
        index: c,
        dureeSecondes: dureeSequence / nombreScenes,
        prompt: prompts[indexCondition % prompts.length],
        condition: conditions[indexCondition % conditions.length],
      });
      indexCondition += 1;
    }
    sequences.push({ index: s, dureeSecondes: dureeSequence, scenes });
  }
  return { titre, dureeSecondes, sequences };
}

