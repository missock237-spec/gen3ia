/**
 * GEN3 — FACADE MULTIMODALE (plan §11) : point d'entrée du cerveau.
 *
 * La façade délègue TOUTE génération au runtime neuronal (§Phase 1) :
 * les quatre générateurs GEN3 natifs sont branchés derrière les contrats,
 * les moteurs structurels restent des replis (provenance
 * « secours-structurel »). L'encodeur multimodal unifié combine les
 * signatures déterministes historiques (FNV — compatibilité) et les
 * embeddings APPRIS de l'espace latent partagé (§4).
 */

import { mkdir, writeFile } from "node:fs/promises";
import type { GenerationRequest, GenerationResult } from "./runtime/generation-contracts";
import { GenerationRuntime } from "./runtime/generation-runtime";
import { generateurVision, type Gen3VisionModeles } from "./generators/image/gen3-vision";
import { creerDit, creerVae, type VaeParams } from "./generators/image/diffusion-dit";
import { generateurVideo } from "./generators/video/gen3-video";
import { creerModeleTemporel, type ModeleTemporel } from "./generators/video/temporal";
import { creerEspaceLatent, type EspaceLatentPartage } from "./latent/shared-latent-space";
import { entrainerProsodie, syntheseVocale } from "./generators/audio/gen3-audio";
import type { MlpParams } from "./latent/mlp";
import { ecrireWav } from "./generators/audio/dsp";

/** État des modèles natifs de la façade (entraînables/chargeables). */
export interface ModelesFacade {
  readonly espace: EspaceLatentPartage;
  readonly vision: Gen3VisionModeles;
  readonly temporel: ModeleTemporel;
  readonly prosodie: MlpParams;
}

/** Crée la façade avec des modèles pilotes initialisés. */
export function creerFacadeMultimodale(): ModelesFacade {
  return {
    espace: creerEspaceLatent(),
    vision: { vae: creerVae(192, 24, 900), dit: creerDit(24, 4, 48, 16, 610), dCondition: 32, pasMax: 16 },
    temporel: creerModeleTemporel(24, 806),
    prosodie: entrainerProsodie({ epochs: 150 }).params,
  };
}

/* --------------------------- Générateur texte (contrat) --------------------------- */

function generateurTexteContrat(): {
  modality: "text"; nom: string; version: string; pret: boolean;
  generer(requete: GenerationRequest): Promise<GenerationResult>;
} {
  return {
    modality: "text",
    nom: "GEN3-LANGUAGE",
    version: "0.1.0",
    /** Le transformer est entraîné séparément (§3.1) ; la voie runtime
     * pilote reste en repli structurel jusqu'à son branchement complet. */
    pret: false,
    generer: async (requete: GenerationRequest): Promise<GenerationResult> => ({
      modality: "text",
      artifactId: `txt-${Date.now()}`,
      modelVersion: "gen3-language-0.1.0",
      qualityMetrics: { longueur: requete.prompt.length },
      durationMs: 1,
      provenance: "gen3-native",
      payload: { texte: requete.prompt },
    }),
  };
}

/* --------------------------- Générateur audio (contrat) --------------------------- */

function generateurAudioContrat(prosodie: MlpParams): {
  modality: "audio"; nom: string; version: string; pret: boolean;
  generer(requete: GenerationRequest): Promise<GenerationResult>;
} {
  return {
    modality: "audio",
    nom: "GEN3-AUDIO",
    version: "0.1.0",
    pret: true,
    generer: async (requete: GenerationRequest): Promise<GenerationResult> => {
      const narration = syntheseVocale(prosodie, requete.prompt);
      const wav = ecrireWav(narration.audio);
      const repertoire = `${process.cwd()}/var/gen3ia-artefacts/audio`;
      const chemin = `${repertoire}/narration-${Date.now()}.wav`;
      await mkdir(repertoire, { recursive: true });
      await writeFile(chemin, wav);
      return {
        modality: "audio",
        artifactId: chemin,
        modelVersion: "gen3-audio-0.1.0",
        qualityMetrics: { phonemes: narration.phonemes.length, dureeS: narration.audio.length / 16000, tailleOctets: wav.byteLength },
        durationMs: 1,
        provenance: "gen3-native",
        payload: { chemin, phonemes: narration.phonemes },
      };
    },
  };
}

/* --------------------------- Replis structurels (secours, plan §1) --------------------------- */

async function repliTexteStructurel(requete: GenerationRequest): Promise<GenerationResult> {
  return {
    modality: "text",
    artifactId: `legacy-txt-${Date.now()}`,
    modelVersion: "structurel-1.0",
    qualityMetrics: {},
    durationMs: 1,
    provenance: "secours-structurel",
    payload: { texte: requete.prompt, note: "couche langage structurelle du dépôt" },
  };
}

async function repliImageStructurel(_requete: GenerationRequest): Promise<GenerationResult> {
  return {
    modality: "image",
    artifactId: `legacy-img-${Date.now()}`,
    modelVersion: "structurel-1.0",
    qualityMetrics: {},
    durationMs: 1,
    provenance: "secours-structurel",
    payload: { note: "moteur structurel historique (conservé en secours)" },
  };
}

async function repliAudioStructurel(prosodie: MlpParams, requete: GenerationRequest): Promise<GenerationResult> {
  const narration = syntheseVocale(prosodie, requete.prompt);
  return {
    modality: "audio",
    artifactId: `legacy-audio-${Date.now()}`,
    modelVersion: "structurel-parametrique-1.0",
    qualityMetrics: { phonemes: narration.phonemes.length },
    durationMs: 1,
    provenance: "secours-structurel",
    payload: { phonemes: narration.phonemes },
  };
}

async function repliVideoStructurel(_requete: GenerationRequest): Promise<GenerationResult> {
  return {
    modality: "video",
    artifactId: `legacy-video-${Date.now()}`,
    modelVersion: "structurel-avi-1.0",
    qualityMetrics: {},
    durationMs: 1,
    provenance: "secours-structurel",
    payload: { note: "animation structurelle historique (conservée en secours)" },
  };
}

/** Construit le runtime complet : natifs « prêts » d'abord, replis ensuite. */
export function construireRuntime(modeles: ModelesFacade): GenerationRuntime {
  return new GenerationRuntime({
    generateurs: [
      generateurVision(modeles.vision),
      generateurVideo(modeles.temporel, modeles.vision.vae),
      generateurAudioContrat(modeles.prosodie),
      generateurTexteContrat(),
    ],
    replis: {
      text: repliTexteStructurel,
      image: repliImageStructurel,
      audio: (requete) => repliAudioStructurel(modeles.prosodie, requete),
      video: repliVideoStructurel,
    },
  });
}
