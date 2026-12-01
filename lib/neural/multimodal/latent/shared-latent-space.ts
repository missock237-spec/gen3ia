/**
 * GEN3 LATENT — ESPACE LATENT MULTIMODAL PARTAGÉ (plan §4, priorité stratégique).
 *
 * Le composant le plus important de la modernisation : quatre encodeurs
 * APPRIS (texte, image, audio, vidéo) projetant leurs featurizers vers un
 * espace commun D=32. L'alignement est APPRIS par apprentissage
 * contrastif (InfoNCE) sur des corpus synthétiques alignés — la même
 * scène (« astronaute sur Mars ») doit se représenter de manière
 * cohérente dans les quatre modalités (plan §2.1).
 *
 * Poids persistés + versionnés via le registre (Phase 1), empreinte
 * SHA-256 vérifiée au chargement. Les signatures FNV historiques restent
 * disponibles séparément (§11 — aucun consommateur cassé).
 */

import { Tensor } from "../runtime/tensor";
import { creerMlp, mlpAvant, mlpVersPoids, type MlpConfig, type MlpParams } from "./mlp";
import { entrainerAlignement, infonce, type ResultatAlignement } from "./alignment";
import { featurizerAudio, featurizerImage, featurizerTexte, featurizerVideo, type SceneSynthetique, audioSynthetique, imageSynthetique, videoSynthetique, VOCABULAIRE_SCENES } from "../perception/featurizers";

export const DIMENSION_LATENTE = 32;

const CONFIG_TEXTE: MlpConfig = { entree: 512, cache: 64, sortie: DIMENSION_LATENTE, graine: 101 };
const CONFIG_IMAGE: MlpConfig = { entree: 192, cache: 64, sortie: DIMENSION_LATENTE, graine: 202 };
const CONFIG_AUDIO: MlpConfig = { entree: 64, cache: 64, sortie: DIMENSION_LATENTE, graine: 303 };
const CONFIG_VIDEO: MlpConfig = { entree: 64, cache: 64, sortie: DIMENSION_LATENTE, graine: 404 };

export interface Encodages {
  readonly texte: MlpParams & { config: MlpConfig };
  readonly image: MlpParams & { config: MlpConfig };
  readonly audio: MlpParams & { config: MlpConfig };
  readonly video: MlpParams & { config: MlpConfig };
}

export interface EspaceLatentPartage {
  readonly encodeurs: Encodages;
  encoderTexte(texte: string): number[];
  encoderImage(pixels: readonly number[], largeur: number, hauteur: number): number[];
  encoderAudio(mel: readonly number[]): number[];
  encoderVideo(frames: readonly number[][]): number[];
  /** Vecteur d'une scène SYNTHÉTIQUE du corpus (les 4 modalités alignées). */
  encoderSceneTexte(scene: SceneSynthetique): number[];
  encoderSceneImage(scene: SceneSynthetique): number[];
  encoderSceneAudio(scene: SceneSynthetique): number[];
  encoderSceneVideo(scene: SceneSynthetique): number[];
  /** Entraîne l'alignement A↔B sur le corpus (apprentissage réel). */
  aligner(a: "texte" | "image" | "audio" | "video", b: "texte" | "image" | "audio" | "video"): ResultatAlignement;
}

const SELECTION = {
  texte: (enc: Encodages) => enc.texte,
  image: (enc: Encodages) => enc.image,
  audio: (enc: Encodages) => enc.audio,
  video: (enc: Encodages) => enc.video,
} as const;

/** Corpus aligné complet (les 6 scènes, 4 modalités). */
export function corpusAligne(): { texte: number[][]; image: number[][]; audio: number[][]; video: number[][]; scenes: readonly SceneSynthetique[] } {
  const texte: number[][] = [];
  const image: number[][] = [];
  const audio: number[][] = [];
  const video: number[][] = [];
  for (const scene of VOCABULAIRE_SCENES) {
    texte.push(featurizerTexte(scene.mots[0]));
    const img = imageSynthetique(scene);
    image.push(featurizerImage(img.pixels, img.largeur, img.hauteur));
    audio.push(featurizerAudio(audioSynthetique(scene)));
    video.push(featurizerVideo(videoSynthetique(scene)));
  }
  return { texte, image, audio, video, scenes: VOCABULAIRE_SCENES };
}

export function creerEspaceLatent(): EspaceLatentPartage {
  const mk = (config: MlpConfig) => ({ ...creerMlp(config).params, config });
  const encodeurs: Encodages = {
    texte: mk(CONFIG_TEXTE),
    image: mk(CONFIG_IMAGE),
    audio: mk(CONFIG_AUDIO),
    video: mk(CONFIG_VIDEO),
  };

  const projeter = (params: MlpParams, vecteur: readonly number[]): number[] => {
    const x = Tensor.feuille(new Float64Array(vecteur), [1, vecteur.length]);
    const sortie = mlpAvant(params, x);
    return Array.from(sortie.data);
  };

  const encoderScene = (cle: keyof typeof SELECTION, scene: SceneSynthetique): number[] => {
    switch (cle) {
      case "texte": return projeter(encodeurs.texte, featurizerTexte(scene.mots[0]));
      case "image": { const img = imageSynthetique(scene); return projeter(encodeurs.image, featurizerImage(img.pixels, img.largeur, img.hauteur)); }
      case "audio": return projeter(encodeurs.audio, featurizerAudio(audioSynthetique(scene)));
      default: return projeter(encodeurs.video, featurizerVideo(videoSynthetique(scene)));
    }
  };

  return {
    encodeurs,
    encoderTexte: (t) => projeter(encodeurs.texte, featurizerTexte(t)),
    encoderImage: (p, w, h) => projeter(encodeurs.image, featurizerImage(p, w, h)),
    encoderAudio: (m) => projeter(encodeurs.audio, featurizerAudio(m)),
    encoderVideo: (f) => projeter(encodeurs.video, featurizerVideo(f)),
    encoderSceneTexte: (s) => encoderScene("texte", s),
    encoderSceneImage: (s) => encoderScene("image", s),
    encoderSceneAudio: (s) => encoderScene("audio", s),
    encoderSceneVideo: (s) => encoderScene("video", s),
    aligner(a, b) {
      const corpus = corpusAligne();
      return entrainerAlignement(SELECTION[a](encodeurs), SELECTION[b](encodeurs), corpus[a], corpus[b], { epochs: 90, lr: 0.05 });
    },
  };
}

/** Similarité cosinus entre deux vecteurs de l'espace partagé. */
export function similariteCosinusLatente(a: readonly number[], b: readonly number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.max(1e-12, Math.sqrt(na) * Math.sqrt(nb));
}

/** Sérialisation vers le registre (poids des 4 encodeurs). */
export function espaceVersPoids(encodeurs: Encodages): Record<string, { shape: [number, number]; data: number[] }> {
  return {
    ...mlpVersPoids(encodeurs.texte, CONFIG_TEXTE, "texte/"),
    ...mlpVersPoids(encodeurs.image, CONFIG_IMAGE, "image/"),
    ...mlpVersPoids(encodeurs.audio, CONFIG_AUDIO, "audio/"),
    ...mlpVersPoids(encodeurs.video, CONFIG_VIDEO, "video/"),
  };
}

/** Évalue la récupération croisée Texte→Image sur le corpus complet. */
export function precisionRecuperationTexteVersImage(encodeurs: Encodages): { precision: number; hasard: number } {
  const corpus = corpusAligne();
  const XA = Tensor.feuille(new Float64Array(corpus.texte.flat()), [corpus.texte.length, corpus.texte[0].length]);
  const XB = Tensor.feuille(new Float64Array(corpus.image.flat()), [corpus.image.length, corpus.image[0].length]);
  const { precision } = infonce(mlpAvant(encodeurs.texte, XA), mlpAvant(encodeurs.image, XB));
  return { precision, hasard: 1 / corpus.texte.length };
}

export { infonce, entrainerAlignement };
