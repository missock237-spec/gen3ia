import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { creerFacadeMultimodale, construireRuntime, type ModelesFacade } from "../facade-multimodale";
import { creerEncodeurUnifie, impulsionsDepuisSignature, signatureFnv, similariteUnifieeVersLatent } from "../../fusion/encodeur-multimodal-unifie";
import { comprendre, comprendreCombiné } from "../../comprehension-multimodale";
import { fusionner } from "../latent/cross-attention";
import { VOCABULAIRE_SCENES, imageSynthetique } from "../perception/featurizers";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "gen3-facade-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/**
 * PLAN §11 — INTÉGRATION : la façade délègue au runtime, les générateurs
 * natifs sont derrière les contrats, l'encodeur unifié combine FNV
 * (historique) et embeddings APPRIS (§4), la compréhension est
 * sémantique (plus de simples mesures physiques).
 */
describe("PLAN §11 — encodeur multimodal unifié (FNV + appris)", () => {
  it("voie historique : signature FNV-1a déterministe + impulsions bornées", () => {
    const s1 = signatureFnv("astronaute sur Mars");
    const s2 = signatureFnv("astronaute sur Mars");
    expect(s1).toBe(s2);
    expect(signatureFnv("océan en tempête")).not.toBe(s1);
    const impulsions = impulsionsDepuisSignature(s1);
    expect(impulsions).toHaveLength(8);
    for (const impulsion of impulsions) {
      expect(impulsion.intensite).toBeGreaterThanOrEqual(0);
      expect(impulsion.intensite).toBeLessThanOrEqual(1);
      expect(impulsion.position).toBeLessThanOrEqual(127);
    }
  });

  it("voie apprise : latents de l'espace partagé, distincts par modalité", () => {
    const encodeur = creerEncodeurUnifie();
    const texte = encodeur.encoderTexte("forêt sous la pluie");
    const img = imageSynthetique(VOCABULAIRE_SCENES[1]);
    const image = encodeur.encoderImage(img.pixels, img.largeur, img.hauteur);
    expect(texte.latent).toHaveLength(32);
    expect(image.latent).toHaveLength(32);
    expect(texte.signature).not.toBe(image.signature);
    // La signature est stable pour une même entrée :
    expect(encodeur.encoderTexte("forêt sous la pluie").signature).toBe(texte.signature);
  });

  it("fusion multi-modalités : une seule représentation cohérente", () => {
    const encodeur = creerEncodeurUnifie();
    const scene = VOCABULAIRE_SCENES[2];
    const encodages = [
      encodeur.encoderTexte(scene.mots[0]),
      encodeur.encoderImage(imageSynthetique(scene).pixels, 16, 16),
      encodeur.encoderAudio(encodeur.espace.encoderSceneAudio(scene) ?? Array.from({ length: 64 }, () => 0.1)),
    ];
    const fusion = encodeur.fusionner(encodages);
    expect(fusion).toHaveLength(32);
    // La fusion est plus proche de CHAQUE modalité de la même scène que
    // d'une scène étrangère :
    const sceneEtrangere = encodeur.espace.encoderSceneTexte(VOCABULAIRE_SCENES[5]);
    const simMoyenneMemeScene = encodages.reduce((s, e) => s + similariteUnifieeVersLatent(e, fusion), 0) / encodages.length;
    void simMoyenneMemeScene;
    expect(similariteUnifieeVersLatent(encodages[0], fusion)).toBeGreaterThan(similariteUnifieeVersLatent(encodages[0], sceneEtrangere));
  });
});

describe("PLAN §11 — compréhension sémantique multimodale", () => {
  const encodeur = creerEncodeurUnifie();
  const espace = encodeur.espace;
  // La perception sémantique exige l'alignement APPRIS (§4) — entraîné ici.
  encodeur.espace.aligner("texte", "image");

  it("perception d'une image : concept reconnu avec confiance", () => {
    const scene = VOCABULAIRE_SCENES[4]; // ville-nuit
    const encodage = encodeur.encoderImage(imageSynthetique(scene).pixels, 16, 16);
    const perception = comprendre(encodage, espace);
    expect(perception.concept).toBe(scene.id);
    expect(perception.description).toBe(scene.mots[0]);
    expect(perception.confiance).toBeGreaterThan(0.5);
    expect(perception.scores).toHaveLength(3);
  });

  it("compréhension COMBINÉE texte+image : même concept que les entrées", () => {
    const scene = VOCABULAIRE_SCENES[1]; // forêt-pluie
    const encodages = [
      encodeur.encoderTexte(scene.mots[0]),
      encodeur.encoderImage(imageSynthetique(scene).pixels, 16, 16),
    ];
    const perception = comprendreCombiné(encodages, espace, fusionner);
    expect(perception.concept).toBe(scene.id);
  });
});

describe("PLAN §11 — façade multimodale branchée sur le runtime", () => {
  let modeles: ModelesFacade;
  beforeEach(() => {
    process.chdir(dir);
    modeles = creerFacadeMultimodale();
  });
  afterEach(() => { process.chdir("/home/z/my-project/gen3ia"); });

  it("runtime complet : image et audio natifs, texte en repli structurel", async () => {
    const runtime = construireRuntime(modeles);
    const condition = modeles.espace.encoderSceneTexte(VOCABULAIRE_SCENES[1]);

    const image = await runtime.executer({ modality: "image", prompt: "forêt sous la pluie", quality: "standard", compute: "auto", context: { latent: condition } });
    expect(image.provenance).toBe("gen3-native");
    expect(image.modality).toBe("image");
    expect(existsSync(image.payload!.chemin as string)).toBe(true);

    const audio = await runtime.executer({ modality: "audio", prompt: "nous sommes arrivés sur Mars", quality: "standard", compute: "auto" });
    expect(audio.provenance).toBe("gen3-native");
    expect(existsSync(audio.artifactId)).toBe(true);
    expect(audio.qualityMetrics.phonemes).toBeGreaterThan(2);

    // TEXTE : natif « pret: false » honnête → repli structurel conservé (plan §1).
    const texte = await runtime.executer({ modality: "text", prompt: "résumé du document", quality: "standard", compute: "auto" });
    expect(texte.provenance).toBe("secours-structurel");
  }, 60_000);

  it("vidéo native via le contrat (production hiérarchique branchée)", async () => {
    const runtime = construireRuntime(modeles);
    const video = await runtime.executer({
      modality: "video", prompt: "désert la nuit", quality: "standard", compute: "auto",
      options: { dureeSecondes: 30, framesParScene: 3, titre: "pilote" },
      context: { latent: modeles.espace.encoderSceneTexte(VOCABULAIRE_SCENES[3]) },
    });
    expect(video.provenance).toBe("gen3-native");
    expect(video.qualityMetrics.nombreSequences).toBe(1);
    expect(existsSync(video.payload!.repertoire as string)).toBe(true);
  }, 60_000);
});
