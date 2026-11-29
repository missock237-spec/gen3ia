/**
 * OMNIFLOWRUNTIME — types centraux (plan d'implémentation 2026-11).
 *
 * Découplage strict : le routeur existant (lib/ai/router.ts) reçoit
 * exactement les mêmes types de retour via getNeuralRuntime() — OmniFlow
 * s'intercale SOUS cette interface, sans modifier les contrats publics.
 *
 * Modalité par modalité : chaque flag GEN3_OMNIFLOW_* bascule
 * indépendamment entre `legacy` (moteurs actuels, zéro rupture) et
 * `omniflow` (plan latent + décodeur spécialisé + auto-critique).
 */

export type Modality = "text" | "image" | "audio" | "video";

export interface OmniFlowFlags {
  text: "legacy" | "omniflow";
  image: "legacy" | "omniflow";
  audio: "legacy" | "omniflow";
  video: "legacy" | "omniflow";
}

/** Plan latent partagé produit par le pré-cortex SNN (< 5 ms mesuré). */
export interface LatentPlan {
  requestId: string;
  intent: Modality;
  /** Couverture d'encodage SNN réelle du prompt (tokens connus / total). */
  snnConfidence: number;
  /** Contexte hippocampe (fenêtre récente) — pont mémoire → décodeurs. */
  ragContext: string[];
  /** Faits attendus détectés dans le corpus (base de l'auto-critique texte). */
  faits: Array<{ sujet: string; relation: string; objet: string }>;
  seed: number;
  /** Latence mesurée du pré-cortex (ms) — budget cible < 5 ms. */
  latencePrecortexMs: number;
}

export interface CritiqueScore {
  passed: boolean;
  /** 0.0 à 1.0 (cohérence SNN texte ; score critique worker pour médias). */
  score: number;
  reason?: string;
}

export interface OmniFlowArtifact {
  modality: Modality;
  mimeType: string;
  /** Contenu texte ou data-uri (archivage local ; R2 en production). */
  contenu: string;
  critique: CritiqueScore;
  latencyMs: number;
  traceId: string;
}

export type OmniFlowMode = "legacy" | "omniflow" | "fallback";

export interface OmniFlowResult {
  mode: OmniFlowMode;
  /** Réponse texte (mode legacy/fallback : moteur complet ; omniflow texte). */
  texte?: string;
  /** Artefact média (omniflow image/audio/video via worker GPU). */
  artefact?: OmniFlowArtifact;
  plan?: LatentPlan;
  /** Raison du basculement (traçabilité des décisions du runtime). */
  raisonBascule?: string;
}
