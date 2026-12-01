/**
 * GEN3 SYNCHRONIZATION — COHÉRENCE MULTIMODALE (plan §7).
 *
 * Quatre mécanismes indispensables :
 *  A. Semantic Consistency  — le contenu texte ↔ image ↔ son ↔ vidéo ;
 *  B. Temporal Consistency  — ordre des événements, comportement des objets ;
 *  C. Audio-Visual Sync     — parole/événements sonores vs transitions ;
 *  D. Identity Consistency  — visages/voix/vêtements/environnements préservés.
 *
 * Chaque contrôle renvoie un score MESURÉ et une décision (valider /
 * corriger l'élément concerné uniquement — plan : ne pas régénérer toute
 * la vidéo).
 */

import { similariteCosinusLatente } from "../latent/shared-latent-space";

export interface VerdictCoherence {
  readonly nom: string;
  readonly score: number;
  readonly seuil: number;
  readonly valide: boolean;
  readonly elementConcerne: string | null;
  readonly action: "valider" | "corriger";
}

/** A. Cohérence sémantique : similarité latente texte ↔ artefact. */
export function coherenceSemantique(latentTexte: readonly number[], latentArtefact: readonly number[], seuil = 0.5): VerdictCoherence {
  const score = Math.max(0, similariteCosinusLatente(latentTexte, latentArtefact));
  return {
    nom: "semantic-consistency",
    score,
    seuil,
    valide: score >= seuil,
    elementConcerne: score < seuil ? "artefact" : null,
    action: score >= seuil ? "valider" : "corriger",
  };
}

/** B. Cohérence temporelle : dérive inter-frames bornée + ordre préservé. */
export function coherenceTemporelle(latents: readonly number[][], seuilContinuite = 0.4, seuilDivergence = 0.9): VerdictCoherence {
  if (latents.length < 2) return { nom: "temporal-consistency", score: 1, seuil: seuilContinuite, valide: true, elementConcerne: null, action: "valider" };
  const similarites: number[] = [];
  for (let i = 1; i < latents.length; i++) similarites.push(similariteCosinusLatente(latents[i], latents[i - 1]));
  const continuite = similarites.reduce((s, v) => s + v, 0) / similarites.length;
  const divergence = Math.max(...similarites.map((s) => Math.abs(s)));
  const score = continuite * (1 - Math.max(0, divergence - seuilDivergence));
  const pire = similarites.indexOf(Math.min(...similarites)) + 1;
  return {
    nom: "temporal-consistency",
    score,
    seuil: seuilContinuite,
    valide: continuite >= seuilContinuite,
    elementConcerne: continuite < seuilContinuite ? `frame-${pire}` : null,
    action: continuite >= seuilContinuite ? "valider" : "corriger",
  };
}

/** C. Synchronisation audio-visuelle : parole alignée avec la narration. */
export interface PlanAudiovisuel {
  readonly segments: Array<{ texte: string; debutS: number; finS: number; audioMs: number }>;
}

export function synchronisationAudiovisuelle(plan: PlanAudiovisuel, toleranceMs = 350): VerdictCoherence {
  if (plan.segments.length === 0) return { nom: "audiovisual-sync", score: 1, seuil: toleranceMs, valide: true, elementConcerne: null, action: "valider" };
  let conforme = 0;
  let pire = 0;
  let elementPire: string | null = null;
  for (const segment of plan.segments) {
    const dureeS = segment.finS - segment.debutS;
    const ecart = Math.abs(segment.audioMs - dureeS * 1000);
    if (ecart <= toleranceMs) conforme += 1;
    if (ecart > pire) { pire = ecart; elementPire = segment.texte.slice(0, 30); }
  }
  const score = conforme / plan.segments.length;
  return {
    nom: "audiovisual-sync",
    score,
    seuil: 1,
    valide: score === 1,
    elementConcerne: score === 1 ? null : elementPire,
    action: score === 1 ? "valider" : "corriger",
  };
}

/** D. Cohérence d'identité : vecteurs d'entités préservés entre scènes. */
export function coherenceIdentite(vecteursParScene: ReadonlyArray<Record<string, readonly number[]>>, seuil = 0.6): VerdictCoherence {
  if (vecteursParScene.length < 2) return { nom: "identity-consistency", score: 1, seuil, valide: true, elementConcerne: null, action: "valider" };
  const entites = Object.keys(vecteursParScene[0]);
  const scoresParEntite = entites.map((entite) => {
    const vecteurs = vecteursParScene.map((scene) => scene[entite]).filter(Boolean);
    if (vecteurs.length < 2) return { entite, score: 1 };
    let s = 0;
    for (let i = 1; i < vecteurs.length; i++) s += similariteCosinusLatente(vecteurs[i], vecteurs[i - 1]);
    return { entite, score: s / (vecteurs.length - 1) };
  });
  const pire = scoresParEntite.reduce((min, e) => (e.score < min.score ? e : min), scoresParEntite[0]);
  return {
    nom: "identity-consistency",
    score: pire.score,
    seuil,
    valide: pire.score >= seuil,
    elementConcerne: pire.score >= seuil ? null : pire.entite,
    action: pire.score >= seuil ? "valider" : "corriger",
  };
}

/**
 * BOUCLE DE CORRECTION CIBLÉE (plan §7) : si un contrôle échoue, on
 * régénère UNIQUEMENT l'élément signalé — via la fonction de correction
 * injectée — jusqu'à validation (max N essais).
 */
export async function corrigerCible(params: {
  verdicts: readonly VerdictCoherence[];
  corriger: (element: string, verdict: VerdictCoherence) => Promise<VerdictCoherence>;
  essaisMax?: number;
}): Promise<{ verdictsFinaux: VerdictCoherence[]; corrections: number; valide: boolean }> {
  const verdicts = [...params.verdicts];
  let corrections = 0;
  const essaisMax = params.essaisMax ?? 3;
  for (let essai = 0; essai < essaisMax; essai++) {
    const echoue = verdicts.find((v) => !v.valide);
    if (!echoue) break;
    const corrige = await params.corriger(echoue.elementConcerne ?? "artefact", echoue);
    const index = verdicts.findIndex((v) => v.nom === corrige.nom);
    if (index >= 0) verdicts[index] = corrige;
    corrections += 1;
  }
  return { verdictsFinaux: verdicts, corrections, valide: verdicts.every((v) => v.valide) };
}
