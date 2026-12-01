/**
 * GEN3 — COMPRÉHENSION MULTIMODALE (plan §11).
 *
 * Au-delà des mesures physiques simples : perception SÉMANTIQUE via
 * l'espace latent partagé — le cerveau comprend le contenu d'une entrée
 * (concept le plus proche du corpus, scores de confiance) et raisonne
 * sur les entrées combinées (fusion).
 */

import { VOCABULAIRE_SCENES, type SceneSynthetique } from "./multimodal/perception/featurizers";
import { imageSynthetique, audioSynthetique, videoSynthetique } from "./multimodal/perception/featurizers";
import { similariteCosinusLatente, type EspaceLatentPartage } from "./multimodal/latent/shared-latent-space";
import type { EncodageUnifie } from "./fusion/encodeur-multimodal-unifie";

export interface PerceptionSemantique {
  readonly concept: string;
  readonly description: string;
  readonly confiance: number;
  /** Scores par concept du corpus (les plus proches d'abord). */
  readonly scores: Array<{ concept: string; score: number }>;
}

function classer(espace: EspaceLatentPartage, latent: readonly number[]): PerceptionSemantique {
  const scores = VOCABULAIRE_SCENES.map((scene: SceneSynthetique) => ({
    concept: scene.id,
    score: Math.max(0, similariteCosinusLatente(latent, espace.encoderSceneTexte(scene))),
  })).sort((a, b) => b.score - a.score);
  const meilleur = scores[0];
  const scene = VOCABULAIRE_SCENES.find((s) => s.id === meilleur.concept)!;
  return {
    concept: meilleur.concept,
    description: scene.mots[0],
    confiance: meilleur.score,
    scores: scores.slice(0, 3),
  };
}

/** Compréhension d'une entrée unique (texte, image, audio ou vidéo). */
export function comprendre(encodage: EncodageUnifie, espace: EspaceLatentPartage): PerceptionSemantique {
  return classer(espace, encodage.latent);
}

/** Compréhension COMBINÉE : texte + image + audio fusionnés (plan §10.2). */
export function comprendreCombiné(
  encodages: readonly EncodageUnifie[],
  espace: EspaceLatentPartage,
  fusionnerVecteurs: (vecteurs: readonly number[][], requete: readonly number[]) => number[],
): PerceptionSemantique {
  if (encodages.length === 0) throw new Error("aucune entrée à comprendre");
  const fusion = fusionnerVecteurs(encodages.map((e) => e.latent), encodages[0].latent);
  return classer(espace, fusion);
}

/** Cache des scènes (évite les recomptes) — déterministe. */
export function sceneParId(id: string): SceneSynthetique | null {
  return VOCABULAIRE_SCENES.find((s) => s.id === id) ?? null;
}

void imageSynthetique;
void audioSynthetique;
void videoSynthetique;
