"use client";

/**
 * GÉNÉRATION D'IMAGES — DÉLÉGATION AU MOTEUR NATIF GEN3-VISION.
 *
 * L'ancien moteur WebGPU téléchargeait ~2 Go de poids Stable Diffusion
 * depuis Hugging Face (couche EXTERNE retirée du projet). La génération
 * passe désormais par la route FIRST-PARTY /api/ia/generer-image qui
 * exécute GEN3-VISION côté serveur (modèles natifs entraînés localement,
 * poids persistés var/gen3ia-modeles, empreintes vérifiées).
 *
 * Les types restent exportés pour les consommateurs (essaim, chat).
 */

import { authFetch } from "@/lib/firebase/auth-client";

export interface OptionsImageWebGpu {
  readonly prompt: string;
  readonly largeur?: number;
  readonly hauteur?: number;
  readonly graine?: number;
  readonly qualité?: "standard" | "haute";
  readonly progression?: (info: { étape: string; pourcent: number }) => void;
  [k: string]: unknown;
}

export interface RésultatImageWebGpu {
  readonly imageBase64: string;
  /** PNG reconstitué (compatibilité consommateurs historiques). */
  readonly blob: Blob;
  readonly largeur: number;
  readonly hauteur: number;
  readonly modèle: string;
  readonly duréeMs: number;
  readonly provenance: string;
  readonly métriques: Record<string, number>;
}

/** Génère une image via le moteur NATIF (route first-party, zéro externe). */
export async function générerImageWebGpu(opts: OptionsImageWebGpu): Promise<RésultatImageWebGpu> {
  opts.progression?.({ étape: "Moteur natif GEN3-VISION (serveur local)…", pourcent: 20 });
  const réponse = await authFetch("/api/ia/generer-image", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      prompt: opts.prompt,
      largeur: opts.largeur ?? 8,
      hauteur: opts.hauteur ?? 8,
    }),
  }, { timeoutMs: 60_000 });
  if (!réponse.ok) {
    const corps = (await réponse.json().catch(() => ({}))) as { erreur?: string };
    throw new Error(corps.erreur ?? `génération impossible (HTTP ${réponse.status})`);
  }
  opts.progression?.({ étape: "Image prête.", pourcent: 100 });
  const corps = (await réponse.json()) as {
    imageBase64: string;
    largeur: number;
    hauteur: number;
    modelVersion: string;
    provenance: string;
    qualityMetrics: Record<string, number>;
    durationMs: number;
  };
  // Compatibilité consommateurs : champ `blob` reconstruit localement.
  const octets = Uint8Array.from(atob(corps.imageBase64), (c) => c.charCodeAt(0));
  const blob = new Blob([octets], { type: "image/png" });
  return {
    imageBase64: corps.imageBase64,
    blob,
    largeur: corps.largeur,
    hauteur: corps.hauteur,
    modèle: corps.modelVersion,
    duréeMs: corps.durationMs,
    provenance: corps.provenance,
    métriques: corps.qualityMetrics,
  };
}
