"use client";

/**
 * MANIFESTE MÉDIA — 100 % LOCAL (services externes retirés du projet).
 *
 * L'ancien manifeste pointait vers un dépôt Hugging Face externe : cette
 * couche a été SUPPRIMÉE. Les moteurs de génération natifs (GEN3-VISION,
 * GEN3-AUDIO, côté serveur, lib/neural/multimodal) ne dépendent d'aucun
 * hub : leurs poids sont entraînés et persistés localement
 * (var/gen3ia-modeles, empreintes SHA-256 vérifiées).
 */

export interface ManifesteMédia {
  sd?: {
    dir?: string;
    steps?: number;
    dtype?: string;
    steps_haute?: number;
    grille_haute?: number;
  };
  kokoro?: { dir?: string; voice_fr?: string; dtype?: string };
  [k: string]: unknown;
}

let manifeste: ManifesteMédia | null = null;

/** Manifeste LOCAL : aucun dir externe — les moteurs natifs font foi. */
export async function chargerManifeste(): Promise<ManifesteMédia> {
  if (!manifeste) {
    manifeste = {
      note: "moteurs natifs locaux — aucun service externe",
      sd: { dir: "" },
      kokoro: { dir: "" },
    };
  }
  return manifeste;
}

/** Répertoires de poids distants : vides par construction (plus de hub). */
export async function dirSd(): Promise<string> {
  return "";
}

export async function dirKokoro(): Promise<string> {
  return "";
}

/** Pas DDIM du mode haute qualité (conservé pour compatibilité d'appels). */
export function pasQualitéHaute(): number {
  return 26;
}
