/**
 * GEN3 PERCEPTION — FEATURIZERS DÉTERMINISTES PAR MODALITÉ (plan §4.1).
 *
 * Chaque encodeur appris consomme un featurizer DÉTERMINISTE de sa
 * modalité (brutes → vecteurs exploitables) ; la projection vers l'espace
 * latent COMMUN est APPRISE (§latent) — c'est elle qui aligne les
 * modalités entre elles.
 */

import { embedderLexical } from "@/lib/neural/encoding/lexical-embedding";
import { prng } from "../runtime/tensor";

/** Texte → 512 dimensions (embedding lexical existant du dépôt). */
export function featurizerTexte(texte: string): number[] {
  return embedderLexical(texte);
}

/** Image brute (RGB normalisé [0,1], ligne par ligne) → 192 dims (8×8×3). */
export function featurizerImage(pixels: readonly number[], largeur: number, hauteur: number): number[] {
  const cible = 8;
  const sortie = new Array<number>(cible * cible * 3).fill(0);
  const pasX = Math.max(1, Math.floor(largeur / cible));
  const pasY = Math.max(1, Math.floor(hauteur / cible));
  let n = 0;
  for (let y = 0; y < cible; y++) {
    for (let x = 0; x < cible; x++) {
      for (let c = 0; c < 3; c++) {
        const sx = Math.min(largeur - 1, x * pasX);
        const sy = Math.min(hauteur - 1, y * pasY);
        sortie[n++] = pixels[(sy * largeur + sx) * 3 + c] ?? 0;
      }
    }
  }
  return sortie;
}

/** Audio (trame d'énergie spectrale par bandes mélographiques) → 64 dims. */
export function featurizerAudio(mel: readonly number[]): number[] {
  const cible = 64;
  const sortie = new Array<number>(cible).fill(0);
  for (let i = 0; i < cible; i++) {
    const debut = Math.floor((i * mel.length) / cible);
    const fin = Math.max(debut + 1, Math.floor(((i + 1) * mel.length) / cible));
    let s = 0;
    for (let j = debut; j < fin; j++) s += mel[j];
    sortie[i] = s / (fin - debut);
  }
  return sortie;
}

/** Vidéo (suite de featurizers d'images) → 64 dims (moyenne temporelle + dispersion). */
export function featurizerVideo(frames: readonly number[][]): number[] {
  const cible = 64;
  const sortie = new Array<number>(cible).fill(0);
  if (frames.length === 0) return sortie;
  for (const frame of frames) {
    for (let i = 0; i < cible; i++) {
      const debut = Math.floor((i * frame.length) / cible);
      const fin = Math.max(debut + 1, Math.floor(((i + 1) * frame.length) / cible));
      let s = 0;
      for (let j = debut; j < fin; j++) s += frame[j];
      sortie[i] += s / (fin - debut);
    }
  }
  for (let i = 0; i < cible; i++) sortie[i] /= frames.length;
  return sortie;
}

/* ---------------- Corpus synthétiques ALIGNÉS (plan §6.2) ---------------- */

/**
 * Vocabulaire de scènes du corpus pilote : chaque concept possède une
 * signature DÉTERMINISTE dans chaque modalité (même concept → même
 * contenu perceptif). L'alignement contrastif doit APPRENDRE à rapprocher
 * ces représentations — c'est l'objectif mesurable du plan §4.1/§10.2.
 */
export const VOCABULAIRE_SCENES = [
  { id: "astronaute-mars", mots: ["astronaute sur Mars", "explorateur martien en combinaison"], teinte: 12, forme: 0.8, freq: 320, mouvement: 0.9 },
  { id: "foret-pluie", mots: ["forêt sous la pluie", "sous-bois battu par l'averse"], teinte: 120, forme: 0.3, freq: 640, mouvement: 0.4 },
  { id: "ocean-tempete", mots: ["océan en tempête", "mer déchaînée et vagues sombres"], teinte: 200, forme: 0.5, freq: 180, mouvement: 1.0 },
  { id: "desert-nuit", mots: ["désert la nuit", "dunes sous un ciel étoilé"], teinte: 260, forme: 0.2, freq: 90, mouvement: 0.15 },
  { id: "ville-nuit", mots: ["ville la nuit", "métropolis illuminée"], teinte: 45, forme: 0.95, freq: 520, mouvement: 0.7 },
  { id: "champ-ete", mots: ["champ en été", "prairie dorée au soleil"], teinte: 55, forme: 0.35, freq: 440, mouvement: 0.3 },
] as const;

export type SceneSynthetique = (typeof VOCABULAIRE_SCENES)[number];
/** Scène dérivée (dérive temporelle) : mêmes champs, valeurs libres. */
export interface SceneDerivee { id: string; mots: readonly string[]; teinte: number; forme: number; freq: number; mouvement: number; }

/** Image synthétique du concept (grille 16×16 RGB déterministe). */
export function imageSynthetique(scene: SceneSynthetique | SceneDerivee, graine = 7): { pixels: number[]; largeur: number; hauteur: number } {
  const taille = 16;
  const alea = prng(graine + scene.teinte);
  const pixels: number[] = [];
  const base = scene.teinte / 360;
  for (let y = 0; y < taille; y++) {
    for (let x = 0; x < taille; x++) {
      const onde = Math.sin((x + y) * scene.forme * Math.PI + base * 6);
      const r = Math.min(1, Math.max(0, base + onde * 0.2 + alea() * 0.05));
      const g = Math.min(1, Math.max(0, onde * 0.5 + 0.4 + alea() * 0.05));
      const b = Math.min(1, Math.max(0, 1 - base + onde * 0.1 + alea() * 0.05));
      pixels.push(r, g, b);
    }
  }
  return { pixels, largeur: taille, hauteur: taille };
}

/** Audio synthétique du concept (spectre mélo 128 bandes déterministe). */
export function audioSynthetique(scene: SceneSynthetique | SceneDerivee, graine = 11): number[] {
  const alea = prng(graine + Math.round(scene.freq));
  const bandes: number[] = [];
  for (let i = 0; i < 128; i++) {
    const f = (i / 128) * 8000;
    const resonance = Math.exp(-((f - scene.freq) ** 2) / (2 * 300 ** 2));
    const souffle = scene.mouvement * 0.4 * alea();
    bandes.push(Math.min(1, resonance + souffle * 0.3));
  }
  return bandes;
}

/** Vidéo synthétique : 6 frames du concept avec dérive de teinte (mouvement). */
export function videoSynthetique(scene: SceneSynthetique): number[][] {
  const frames: number[][] = [];
  for (let t = 0; t < 6; t++) {
    const derivee: SceneDerivee = { ...scene, teinte: (scene.teinte + t * 6) % 360 };
    frames.push(imageSynthetique(derivee, 7 + t).pixels.map((v) => v * 255));
  }
  return frames;
}
