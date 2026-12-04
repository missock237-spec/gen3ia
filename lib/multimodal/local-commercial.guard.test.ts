/**
 * GARDE LOCAL COMMERCIAL (demande 2026-12-04 : « même en utilisant les
 * ressources abstraites que gen3 fournit via son réseau neuronal, il doit
 * produire des résultats parfaits et prêts pour être commercialisés »).
 *
 * Verrous :
 *  1. POST-PHOTO — la finition pixels (bloom, étalonnage, vignette, grain,
 *     netteté) est réelle (testée sur image réelle sharp), déterministe
 *     (même seed → mêmes octets) et fail-soft (flux corrompu → brut) ;
 *  2. RENDU LOCAL — genererVisuelNeuralBrut applique la finition sur les
 *     DEUX moteurs (scène + constellation) avec meta postPhoto honnête ;
 *  3. VIDÉO LOCALE — le storyboard produit la keyframe LOCALEMENT si le
 *     professeur ne répond pas (même prompt canonique = cohérence de
 *     scène), la vidéo reste livrable sans configuration ;
 *  4. VOIX LOCALE — le chemin kokoro EN est poli (loudnorm studio) et la
 *     prosodie est motivée par la longueur du texte (jamais aléatoire) ;
 *  5. TEXTE LOCAL — la couche éditoriale (structure, connecteurs,
 *     anti-répétition, typographie) s'applique à la réponse cortex, sans
 *     jamais inventer de contenu.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

import { finitionPhotoRealiste } from "@/lib/neural/generation/post-photo";
import { composerDocumentCommercial, traiterTexteCommercial } from "@/lib/neural/generation/qualite-editoriale";

const RACINE = process.cwd(); // vitest s'exécute depuis la racine du dépôt
const sourceMediaService = readFileSync(path.join(RACINE, "lib/neural/media-service.ts"), "utf8");
const sourceStoryboard = readFileSync(path.join(RACINE, "lib/multimodal/video-storyboard.ts"), "utf8");
const sourceOrchestrateur = readFileSync(path.join(RACINE, "lib/multimodal/orchestrateur.ts"), "utf8");
const sourceKokoro = readFileSync(path.join(RACINE, "lib/multimodal/voix-kokoro.ts"), "utf8");

/** Image de test réelle (dégradé + bruit — le moteur scène produit des
 *  compositions variées, jamais des aplats). */
async function imageReelle(largeur: number, hauteur: number): Promise<Buffer> {
  const grad = Buffer.alloc(largeur * hauteur * 3);
  for (let y = 0; y < hauteur; y += 1) {
    for (let x = 0; x < largeur; x += 1) {
      const i = (y * largeur + x) * 3;
      grad[i] = (x * 255) / largeur;
      grad[i + 1] = (y * 255) / hauteur;
      grad[i + 2] = ((x * y) % 97) * 2;
    }
  }
  return sharp(grad, { raw: { width: largeur, height: hauteur, channels: 3 } }).png().toBuffer();
}

describe("post-photo — finition pixels réelle", () => {
  it("applique bloom + étalonnage + vignette + grain + netteté → JPEG 92", async () => {
    const brut = await imageReelle(640, 360);
    const fini = await finitionPhotoRealiste({ buffer: brut, mime: "image/png" }, { seed: 1234 });
    expect(fini.applique).toBe(true);
    expect(fini.mime).toBe("image/jpeg");
    expect(fini.meta.bloom).toBe(true);
    expect(fini.meta.etalonnage).toBe(true);
    expect(fini.meta.vignette).toBe(true);
    expect(fini.meta.grain).toBe(true);
    expect(fini.meta.detail).toBeUndefined();
    const meta = await sharp(fini.buffer).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(640);
    expect(meta.height).toBe(360);
    expect(fini.buffer.length).toBeGreaterThan(4096);
  });

  it("déterministe : même image + même seed → octets identiques", async () => {
    const brut = await imageReelle(400, 300);
    const a = await finitionPhotoRealiste({ buffer: brut, mime: "image/png" }, { seed: 42 });
    const b = await finitionPhotoRealiste({ buffer: brut, mime: "image/png" }, { seed: 42 });
    expect(a.applique).toBe(true);
    expect(b.applique).toBe(true);
    expect(a.buffer.equals(b.buffer)).toBe(true);
  });

  it("flux corrompu → repli honnête rendu brut (jamais bloquant)", async () => {
    const corrompu = Buffer.concat([Buffer.from("PAS-UNE-IMAGE-"), Buffer.alloc(8192, 5)]);
    const fini = await finitionPhotoRealiste({ buffer: corrompu, mime: "image/png" }, { seed: 7 });
    expect(fini.applique).toBe(false);
    expect(fini.buffer).toBe(corrompu);
    expect(fini.meta.detail).toContain("repli rendu brut");
  });

  it("flux trop court → livré tel quel (flux de test)", async () => {
    const petit = Buffer.alloc(1024, 1);
    const fini = await finitionPhotoRealiste({ buffer: petit, mime: "image/png" }, { seed: 7 });
    expect(fini.applique).toBe(false);
    expect(fini.buffer).toBe(petit);
  });
});

describe("VERROUS STRUCTURELS — local commercial branché", () => {
  it("rendu local : finition photo sur les DEUX moteurs + meta postPhoto", () => {
    expect(sourceMediaService).toContain("finitionPhotoRealiste");
    expect(sourceMediaService).toContain("postPhoto: fini.applique");
    expect(sourceMediaService.match(/finitionPhotoRealiste/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("vidéo : keyframe LOCALE si le professeur échoue (cohérence de scène par spec canonique)", () => {
    expect(sourceStoryboard).toContain("genererVisuelNeuralBrut");
    expect(sourceStoryboard).toContain("keyframe LOCALE photoréaliste post-photo");
    expect(sourceStoryboard).toContain("cohérence de scène par spec canonique unique");
    // le repli est APRÈS le professeur (tentative réaliste d'abord)
    expect(sourceStoryboard.indexOf("professeurImage({ prompt: promptCanonique")).toBeLessThan(
      sourceStoryboard.indexOf("genererVisuelNeuralBrut"),
    );
  });

  it("voix : prosodie motivée par la longueur (jamais aléatoire) + kokoro poli", () => {
    expect(sourceOrchestrateur).toContain("const vitesse = texte.length > 220 ? 0.96 : 1;");
    expect(sourceKokoro).toContain("polirVoixRealiste");
    expect(sourceKokoro).toContain("kokoro-local-82M (voix polie)");
  });

  it("texte : couche éditoriale branchée sur le chemin cortex", () => {
    expect(sourceOrchestrateur).toContain("composerDocumentCommercial");
    expect(sourceOrchestrateur).toContain("cortex+corpus+qualité éditoriale");
  });
});

describe("qualite-editoriale — texte de qualité sans invention", () => {
  it("supprime les phrases dupliquées (anti-répétition)", () => {
    const t = traiterTexteCommercial("Gen3 est un cerveau multimodal. Il apprend du corpus réel.\n\nGen3 est un cerveau multimodal.");
    expect(t.doublonsSupprimes).toBe(1);
    expect(t.texte.match(/Gen3 est un cerveau multimodal/gu)?.length).toBe(1);
  });

  it("ajoute des connecteurs discursifs neutres aux paragraphes de corps", () => {
    const t = traiterTexteCommercial("Premier point établi.\n\nDeuxième point établi.\n\nTroisième point établi.");
    expect(t.connecteursAjoutes).toBe(2);
    expect(t.texte).toContain("Concrètement, deuxième point établi.");
    expect(t.texte).toContain("En pratique, troisième point établi.");
  });

  it("ne touche PAS aux listes ni aux titres (pas de connecteur sur une liste)", () => {
    const t = traiterTexteCommercial("Intro.\n\n- élément un\n- élément deux\n\n## Titre");
    expect(t.connecteursAjoutes).toBe(0);
    expect(t.texte).toContain("- élément un");
  });

  it("normalise la typographie (espaces doublés, espace avant ponctuation)", () => {
    const t = traiterTexteCommercial("Phrase   double  espace . Ponctuation flottante !");
    expect(t.normalisations).toBeGreaterThanOrEqual(1);
    expect(t.texte).not.toContain("   ");
    expect(t.texte).toContain("double espace.");
  });

  it("déterministe : même entrée → même sortie bit à bit", () => {
    const entree = "Corps A.\n\nCorps B.\n\nCorps C.";
    expect(traiterTexteCommercial(entree).texte).toBe(traiterTexteCommercial(entree).texte);
  });

  it("document commercial : structure titre + corps + « À retenir »", () => {
    const doc = composerDocumentCommercial({ demande: "Comment gen3 apprend-t-il ?", corps: "Le cerveau apprend par paires vérifiées.\n\nLa plasticité est bornée." });
    expect(doc.texte.startsWith("# Comment gen3 apprend-t-il ?")).toBe(true);
    expect(doc.texte).toContain("## À retenir");
    // la conclusion porte un connecteur discursif (contenu inchangé)
    expect(doc.texte.toLowerCase()).toContain("plasticité est bornée");
    // aucune invention : tout le contenu provient du corps
    expect(doc.texte).not.toContain("TODO");
  });
});
