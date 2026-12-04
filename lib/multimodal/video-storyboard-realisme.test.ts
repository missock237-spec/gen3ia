/**
 * GARDE VIDÉO RÉALISTE COMMERCIALE (demande 2026-12-03 : « génération
 * réaliste prête à être commercialisée »). Verrous :
 *  1. RENDU PUBLICATION : 30 fps, CRF 20, grain film temporel — le rendu
 *     ne doit plus ressembler à un diaporama 24 fps compressé ;
 *  2. MONTAGE PRO : fondus enchaînés xfade entre plans (jamais de cut
 *     sec), offsets calculés sur la GRILLE DE FRAMES réelle (sinon le
 *     fondu mord sur le mauvais plan) ;
 *  3. REPLI PHOTORÉALISTE : l'orchestrateur vidéo tente le storyboard
 *     photoréaliste (keyframes professeur image) AVANT l'animation du
 *     monde virtuel (dernier repli honnête) ;
 *  4. AUDIO COMMERCIAL : casting par personnage + polissage studio
 *     (polirVoixRealiste) branchés sur le chemin audio de l'orchestrateur.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { FONDU_SECONDES, planifierXfade } from "@/lib/multimodal/video-storyboard";

const RACINE = path.join(import.meta.dirname, "..");
const sourceStoryboard = readFileSync(path.join(RACINE, "multimodal/video-storyboard.ts"), "utf8");
const sourceOrchestrateur = readFileSync(path.join(RACINE, "multimodal/orchestrateur.ts"), "utf8");

describe("planifierXfade — offsets sur la grille de frames", () => {
  it("3 plans restaurant : offsets [2.8, 5.7], total 9,0 s (au lieu de 10 s en cut sec)", () => {
    const p = planifierXfade([3.3, 3.4, 3.3]);
    expect(p.offsets).toEqual([2.8, 5.7]);
    expect(p.total).toBe(9.0);
  });

  it("plan unique : aucun offset, total = durée du plan", () => {
    const p = planifierXfade([4]);
    expect(p.offsets).toEqual([]);
    expect(p.total).toBe(4);
  });

  it("les durées sont recalées sur la grille de frames (round(d·fps)/fps)", () => {
    // 3.333 s × 30 fps = 99.99 frames → 100 frames = 3.3333… s réelles
    const p = planifierXfade([3.333, 3.0]);
    expect(p.offsets[0]).toBeCloseTo(Math.round(3.333 * 30) / 30 - FONDU_SECONDES, 2);
    expect(p.total).toBeCloseTo(p.offsets[0]! + 3.0, 2);
  });

  it("déterministe : mêmes durées → même planification bit à bit", () => {
    expect(planifierXfade([2, 3, 4])).toEqual(planifierXfade([2, 3, 4]));
  });
});

describe("VERROUS STRUCTURELS — rendu publication", () => {
  it("30 fps (fluèté de diffusion), CRF 20 (publication), grain film temporel", () => {
    expect(sourceStoryboard).toContain("FPS = 30");
    expect(sourceStoryboard).toContain("CRF_PUBLICATION = 20");
    expect(sourceStoryboard).toContain("noise=alls=5:allf=t");
  });

  it("fondus enchaînés xfade entre plans (jamais de cut sec — l'ancien concat -c copy est interdit sur plusieurs plans)", () => {
    expect(sourceStoryboard).toContain("xfade=transition=fade");
    expect(sourceStoryboard).toContain("FONDU_SECONDES = 0.5");
    expect(sourceStoryboard).not.toContain('"-f", "concat"');
  });
});

describe("VERROUS STRUCTURELS — orchestrateur (réalisme commercial branché)", () => {
  it("vidéo : storyboard photoréaliste tenté AVANT le repli monde virtuel", () => {
    // lastIndexOf = site d'APPEL réel dans genererVideo (les imports
    // apparaissent avant dans l'ordre alphabétique des modules).
    const appelStoryboard = sourceOrchestrateur.lastIndexOf("await genererVideoStoryboard(");
    const appelOnde = sourceOrchestrateur.lastIndexOf("await genererVideoOnde(");
    expect(appelStoryboard).toBeGreaterThan(-1);
    expect(appelOnde).toBeGreaterThan(appelStoryboard);
  });

  it("audio : casting par personnage + polissage studio sur le chemin voix", () => {
    expect(sourceOrchestrateur).toContain("choisirVoixSelonPersonnage");
    expect(sourceOrchestrateur).toContain("polirVoixRealiste");
    expect(sourceOrchestrateur).toContain("voix ${cast.genreLabel} réelle");
  });

  it("image : prompt compilé par scene-spec, JAMAIS le prompt enrichi corpus", () => {
    expect(sourceOrchestrateur).toContain("compilerPromptImageDepuisDemande");
    // le prompt passé au professeur est le prompt PROPRE
    expect(sourceOrchestrateur).toContain("professeurImage({ prompt: promptImage, ratio })");
    // l'ancien chemin empoisonné est interdit
    expect(sourceOrchestrateur).not.toContain("professeurImage({ prompt: promptEnrichi");
  });
});
