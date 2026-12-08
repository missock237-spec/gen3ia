/**
 * TEST DE GÉNÉRATION MEDIA AVEC LES COMPÉTENCES DE GEN3 — HORS PRODUCTION.
 *
 *   npx tsx scripts/test-generation-media.ts
 *
 * Demande : « un bébé sur un canapé » (image) et « un homme qui fait la pub
 * pour une marque célèbre en Chine » (vidéo), avec les capacités RÉELLES de
 * gen3 : lexique multimodal (apprentissage incrémental mesuré avant/après —
 * « bebe », « chine », « presentateur »… enseignés ce jour), analyseur de
 * scène v2 (sujet/cadre/moment/couverture), moteur visuel v2 (composition
 * SVG vectorielle depuis le snapshot SNN) et moteur vidéo storyboard (SMIL).
 *
 * HONNÊTETÉ (doctrine du dépôt, docs/multimodal/gen3-multimodal.md) : rendu
 * vectoriel stylisé du moteur local — PAS un rendu photoréaliste type
 * diffusion ; « canapé » n'appartient pas au vocabulaire de cadres rendables
 * du moteur v2 (meuble), la couverture du prompt le reflète.
 */

import { mkdirSync, writeFileSync } from "node:fs";

import { ReseauNeuronalGen3 } from "../lib/neural/core/network";
import { capturerSnapshot } from "../lib/neural/generation/snapshot";
import {
  analyserScene,
  analyserScenesMultiples,
  construireLexique,
  sceneRendable,
} from "../lib/neural/generation/scene-spec";
import { genererVisuelScene } from "../lib/neural/generation/visual-scene";
import { genererVideoScene } from "../lib/neural/generation/video-storyboard";
import { entrainerLexiqueMultimodal } from "../lib/neural/generation/entrainement-lexique";

const SORTIE = "/home/z/my-project/download/gen3-media-test";
const PROMPT_IMAGE = "un bébé sur un canapé";
const PROMPT_VIDEO = "un homme qui fait la pub pour une marque célèbre en Chine";

function segmenterCommeMoteur(prompt: string): string[] {
  return prompt
    .split(/[.!?;]+|,\s*(?:puis|ensuite|ensuite\s+que|après|apres|then|after)\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
    .slice(0, 4);
}

async function principal(): Promise<void> {
  mkdirSync(SORTIE, { recursive: true });

  // 1) Apprentissage incrémental RÉEL du lexique (enseignements du jour).
  const { appris, rapport } = entrainerLexiqueMultimodal({
    environnement: "sandbox-test-media",
  });
  console.log("APPRENTISSAGE LEXIQUE —", JSON.stringify(rapport));
  writeFileSync(
    `${SORTIE}/apprentissage-lexique.json`,
    JSON.stringify({ genereLe: new Date().toISOString(), ...rapport, enseignementsAppliques: appris.entries }, null, 1),
    "utf8",
  );

  const lexique = construireLexique(appris);

  // 2) Snapshot du réseau (synapses + neurones — déterministe).
  const reseau = new ReseauNeuronalGen3({ nbNeurones: 64, seed: 42 } as never);
  const snapshot = capturerSnapshot(reseau, "test-media");

  // 3) IMAGE — « un bébé sur un canapé »
  const sceneImage = analyserScene(PROMPT_IMAGE, lexique);
  console.log("SCENE IMAGE —", JSON.stringify({
    sujet: sceneImage.sujet, cadre: sceneImage.cadre, moment: sceneImage.moment,
    style: sceneImage.style, ambiance: sceneImage.ambiance,
    motsReconnus: sceneImage.motsReconnus, couverture: Number(sceneImage.couverture.toFixed(3)),
    rendable: sceneRendable(sceneImage),
  }));
  const renduImage = genererVisuelScene(PROMPT_IMAGE, "16:9", snapshot, sceneImage);
  writeFileSync(`${SORTIE}/image-bebe-canape.svg`, renduImage.svg, "utf8");
  writeFileSync(`${SORTIE}/image-bebe-canape.meta.json`, JSON.stringify({
    genereLe: new Date().toISOString(),
    prompt: PROMPT_IMAGE,
    moteur: "gen3 v2 — moteur visuel local (composition vectorielle depuis synapses apprises, aucune IA externe)",
    analyse: { ...sceneImage, couverture: Number(sceneImage.couverture.toFixed(3)) },
    calques: renduImage.meta.calques,
    dimensions: { w: renduImage.width, h: renduImage.height },
    limites_honnetes: "« canapé » : meuble hors vocabulaire de cadres rendables du moteur v2 — non représenté ; « bébé » rendu via le sujet personnage (enseignement du jour).",
  }, null, 1), "utf8");

  // 4) VIDÉO — « un homme qui fait la pub pour une marque célèbre en Chine »
  const scenesVideo = analyserScenesMultiples(PROMPT_VIDEO, lexique);
  console.log("SCENES VIDEO —", JSON.stringify(scenesVideo.map((s) => ({
    sujet: s.sujet?.type ?? null, cadre: s.cadre, moment: s.moment,
    motsReconnus: s.motsReconnus, couverture: Number(s.couverture.toFixed(3)),
  }))));
  const scenesRendables = scenesVideo.filter((s) => sceneRendable(s));
  const storyboard = genererVideoScene(PROMPT_VIDEO, 10, snapshot, scenesRendables);
  writeFileSync(`${SORTIE}/video-pub-chine-storyboard.svg`, storyboard.svg, "utf8");
  writeFileSync(`${SORTIE}/video-pub-chine-storyboard.meta.json`, JSON.stringify({
    genereLe: new Date().toISOString(),
    prompt: PROMPT_VIDEO,
    moteur: "gen3 v2 — moteur vidéo storyboard local (SMIL animé, caméra + animations météo/sujet, aucune IA externe)",
    analyse_scenes: storyboard.meta.scenes,
    nbScenes: storyboard.meta.nbScenes,
    dureeSecondes: storyboard.dureeSecondes,
    dimensions: { w: storyboard.width, h: storyboard.height },
    limites_honnetes: "rendu vectoriel stylisé — pas photoréaliste ; « marque célèbre » non représentable (marque hors vocabulaire scène) ; « Chine » rendu comme cadre ville (enseignement du jour, approximation documentée).",
  }, null, 1), "utf8");

  // 5) Prises statiques (rasterisation MP4) : une prise par variante du
  //    snapshot (sels distincts) — même scène, compositions différentes.
  const segments = segmenterCommeMoteur(PROMPT_VIDEO);
  const prises: Array<{ scene: ReturnType<typeof analyserScene>; segment: string; prise: number }> = [];
  for (let i = 0; i < 3; i++) {
    const reseauPrise = new ReseauNeuronalGen3({ nbNeurones: 64, seed: 42 + i * 7 } as never);
    const snapPrise = capturerSnapshot(reseauPrise, `test-media-prise-${i}`);
    const scene = scenesRendables[0] ?? analyserScene(PROMPT_VIDEO, lexique);
    prises.push({ scene, segment: segments[0] ?? PROMPT_VIDEO, prise: i + 1 });
    const rendu = genererVisuelScene(PROMPT_VIDEO, "16:9", snapPrise, scene);
    writeFileSync(`${SORTIE}/prise-${i + 1}.svg`, rendu.svg, "utf8");
    console.log(`PRISE ${i + 1} — calques: ${rendu.meta.calques.join(", ")}`);
  }
  writeFileSync(`${SORTIE}/prises.json`, JSON.stringify({
    note: "3 prises du même storyboard (snapshots sels distincts) — montage MP4 par ffmpeg (zoom lent + fondus), matière première 100 % moteur gen3.",
    prises: prises.map((p) => ({ prise: p.prise, calques: p.scene.sujet?.type ?? null })),
  }, null, 1), "utf8");

  console.log("SORTIE:", SORTIE);
}

void principal();
