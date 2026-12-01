/**
 * GEN3 RUNTIME — CONTRATS COMMUNS DE GÉNÉRATION (plan §2, Phase 1 P0).
 *
 * L'interface `Multimodal Neural Runtime` : point d'entrée UNIQUE des
 * quatre générateurs. Le cerveau (GUNCA) demande une opération générative
 * sans connaître les détails d'implémentation des modèles.
 *
 * Décisions du plan :
 *  - génération NATIVE : modèles, poids, décodeurs et logique appartiennent
 *    à Gen3ia ;
 *  - calcul externe : la puissance GPU louée n'exécute que des modèles
 *    Gen3ia (aucun modèle génératif externe dans le chemin normal) ;
 *  - les moteurs structurels existants restent des SECOURS pendant la
 *    transition (provenance « secours-structurel »).
 */

export type Modalite = "text" | "image" | "audio" | "video";
export type NiveauQualite = "standard" | "high" | "maximum";
export type RessourceCalcul = "auto" | "cpu" | "webgpu" | "cloud_gpu";

/** Contexte multimodal partagé (représentation latente + mémoire). */
export interface MultimodalContext {
  /** Vecteur latent partagé (espace appris §4) — la même scène, 4 modalités. */
  readonly latent?: readonly number[];
  /** Entités à préserver entre modalités (cohérence d'identité §7). */
  readonly entites?: readonly string[];
  /** Historique récent (tour de conversation, scène précédente…). */
  readonly historique?: readonly string[];
}

/** Demande de génération — identique au contrat du plan §2. */
export interface GenerationRequest {
  readonly modality: Modalite;
  readonly prompt: string;
  readonly context?: MultimodalContext;
  readonly quality: NiveauQualite;
  readonly compute: RessourceCalcul;
  /** Options par générateur (dimensions, durée, voix, seed…). */
  readonly options?: Record<string, unknown>;
}

/** Résultat de génération — identique au contrat du plan §2. */
export interface GenerationResult {
  readonly modality: string;
  /** Identifiant de l'artefact produit (R2 ou stockage local). */
  readonly artifactId: string;
  /** Version du modèle générateur (registre §Phase 1). */
  readonly modelVersion: string;
  /** Métriques de qualité MESURÉES (§10 — jamais inventées). */
  readonly qualityMetrics: Record<string, number>;
  readonly durationMs: number;
  /** Provenance : « gen3-native » ou « secours-structurel ». */
  readonly provenance: string;
  /** Charge utile (texte, chemins d'artefacts, audio base64…). */
  readonly payload?: Record<string, unknown>;
}

/** Contrat implémenté par chaque générateur GEN3-*. */
export interface GenerateurMultimodal {
  readonly modality: Modalite;
  readonly nom: string;
  readonly version: string;
  /** Le modèle natif est-il entraîné et chargeable ? */
  readonly pret: boolean;
  generer(requete: GenerationRequest): Promise<GenerationResult>;
}
