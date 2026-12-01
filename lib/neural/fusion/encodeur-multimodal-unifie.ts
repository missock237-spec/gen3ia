/**
 * GEN3 FUSION — ENCODEUR MULTIMODAL UNIFIÉ (plan §4/§11).
 *
 * Évolution SANS casser les consommateurs :
 *  - voie 1 (historique) : signatures déterministes par impulsions
 *    (FNV-1a — mêmes sorties que l'ancienne voie, signatures stables) ;
 *  - voie 2 (nouvelle, plan §4) : embeddings APPRIS via l'espace latent
 *    partagé — la représentation latente est apprise, pas simplement
 *    hachée (critère §10).
 */

import { featurizerTexte, featurizerImage, featurizerAudio, featurizerVideo } from "../multimodal/perception/featurizers";
import { creerEspaceLatent, similariteCosinusLatente, type EspaceLatentPartage } from "../multimodal/latent/shared-latent-space";
import { fusionner } from "../multimodal/latent/cross-attention";

/** Signature déterministe FNV-1a (voie historique conservée, §11). */
export function signatureFnv(entree: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < entree.length; i++) {
    h ^= entree.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Impulsions neuronales dérivées de la signature (format historique). */
export function impulsionsDepuisSignature(signature: number, nombreImpulsions = 8): Array<{ intensite: number; position: number }> {
  const impulsions: Array<{ intensite: number; position: number }> = [];
  let etat = signature;
  for (let i = 0; i < nombreImpulsions; i++) {
    etat = Math.imul(etat ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
    impulsions.push({ intensite: ((etat >>> 16) & 0xff) / 255, position: (etat >>> 8) & 0x7f });
  }
  return impulsions;
}

export interface EncodageUnifie {
  /** Signature déterministe historique (compatibilité). */
  readonly signature: number;
  readonly impulsions: Array<{ intensite: number; position: number }>;
  /** Embedding APPRIS dans l'espace latent partagé (plan §4). */
  readonly latent: number[];
}

export interface EncodeurMultimodalUnifie {
  readonly espace: EspaceLatentPartage;
  encoderTexte(texte: string): EncodageUnifie;
  encoderImage(pixels: readonly number[], largeur: number, hauteur: number): EncodageUnifie;
  encoderAudio(mel: readonly number[]): EncodageUnifie;
  encoderVideo(frames: readonly number[][]): EncodageUnifie;
  /** Fusion multi-modalités en UNE représentation (plan §4.1). */
  fusionner(encodages: readonly EncodageUnifie[]): number[];
}

export function creerEncodeurUnifie(): EncodeurMultimodalUnifie {
  const espace = creerEspaceLatent();
  const envelopper = (donnees: string, latent: number[]): EncodageUnifie => ({
    signature: signatureFnv(donnees),
    impulsions: impulsionsDepuisSignature(signatureFnv(donnees)),
    latent,
  });
  return {
    espace,
    encoderTexte: (texte) => envelopper(`texte:${texte}`, espace.encoderTexte(texte)),
    encoderImage: (pixels, largeur, hauteur) => envelopper(`image:${pixels.length}:${largeur}x${hauteur}`, espace.encoderImage(pixels, largeur, hauteur)),
    encoderAudio: (mel) => envelopper(`audio:${mel.length}`, espace.encoderAudio(mel)),
    encoderVideo: (frames) => envelopper(`video:${frames.length}`, espace.encoderVideo(frames)),
    fusionner: (encodages) => fusionner(encodages.map((e) => e.latent), encodages.map((e) => e.latent)[0] ?? []),
  };
}

/** Similarité entre un encodage unifié et un latent (voie apprie). */
export function similariteUnifieeVersLatent(encodage: EncodageUnifie, latent: readonly number[]): number {
  return similariteCosinusLatente(encodage.latent, latent);
}

/* Compatibilité : les featurizers restent exportés (consommateurs existants). */
export { featurizerTexte, featurizerImage, featurizerAudio, featurizerVideo };
