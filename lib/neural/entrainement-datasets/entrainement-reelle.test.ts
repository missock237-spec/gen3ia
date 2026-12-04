/**
 * ENTRAÎNEMENT RÉEL GEN3 — exécution de bout en bout des 4 apprentissages
 * sur les datasets téléchargés (demande propriétaire 2026-12-04 : « utilise
 * le token Hugging Face et Kaggle pour obtenir des datasets de qualité puis
 * entraîne gen3 »).
 *
 * GARDÉ derrière GEN3_TEST_ENTRAINEMENT=1 (coût CPU ~2-5 min) ; les
 * exécutions produisent :
 *   - modeles/scenes.json, modeles/objets.json, modeles/sons.json ;
 *   - modeles/palettes-scenes.gen.ts (palettes photo RÉELLES importées par
 *     le moteur de rendu) ;
 *   - ../generation/corpus-encyclopedie.ts (cortex enrichi par Wikipédia) ;
 *   - journal des métriques honnêtes (exactitudes, échantillons).
 *
 * Exécution : GEN3_TEST_ENTRAINEMENT=1 GEN3_DATASETS=/home/z/my-project/datasets \
 *   npx vitest run lib/neural/entrainement-datasets/entrainement-reelle.test.ts
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const DATASETS = process.env.GEN3_DATASETS ?? "/home/z/my-project/datasets";
const RACINE = process.cwd();
const MODELES = join(RACINE, "lib/neural/entrainement-datasets/modeles");

const REEL = process.env.GEN3_TEST_ENTRAINEMENT === "1"
  && existsSync(join(DATASETS, "images-scenes"));

describe.skipIf(!REEL)("entraînement réel gen3 sur datasets de qualité (GEN3_TEST_ENTRAINEMENT=1)", () => {
  it("SCÈNES : Kaggle Intel (3001 photos, 6 classes) → classifieur + palettes photo réelles", { timeout: 600_000 }, async () => {
    const { entrainerImages, persisterModeleImage } = await import("./entrainement-image");
    const resultat = await entrainerImages({
      nom: "scenes",
      dossier: join(DATASETS, "images-scenes/Intel Image Dataset"),
      classes: ["buildings", "forest", "glacier", "mountain", "sea", "street"],
      source: "Kaggle rahmasleam/intel-image-dataset (Intel Image Classification)",
      epochs: 400,
      maxParClasse: 250,
    });
    expect(resultat).not.toBeNull();
    // Honnêteté du seuil : un modèle linéaire sur caractéristiques artisanales
    // fait significativement mieux que le hasard (1/6 ≈ 17 %) — pas un mirage.
    expect(resultat!.exactitude).toBeGreaterThan(0.3);
    expect(resultat!.palettes["sea"]).toBeTruthy();
    const { cheminModele, cheminPalettes } = persisterModeleImage(resultat!, MODELES);
    expect(existsSync(cheminModele)).toBe(true);
    expect(cheminPalettes).toBeTruthy();
    // Les palettes apprises sont AUSSI persistées en JSON pour le runtime
    // (palettes-appries.ts lit ce fichier, fail-soft sans entraînement).
    writeFileSync(join(MODELES, "scenes-palettes.json"), JSON.stringify({
      source: resultat!.modele.source,
      exactitude: resultat!.exactitude,
      palettes: resultat!.palettes,
    }, null, 1));
    console.log("MÉTRIQUE scenes:", (resultat!.exactitude * 100).toFixed(1), "% —",
      resultat!.echantillons.train, "train /", resultat!.echantillons.test, "test");
  });

  it("OBJETS : CIFAR-10 (2500 images, 10 classes) → gen3 distingue les objets", { timeout: 600_000 }, async () => {
    const { entrainerImages, persisterModeleImage } = await import("./entrainement-image");
    const resultat = await entrainerImages({
      nom: "objets",
      // le téléchargeur CIFAR range les images dans train/<classe>/… — le
      // trainer fait son PROPRE split stratifié 80/20 semé sur ce dossier.
      dossier: join(DATASETS, "images-objets/train"),
      classes: ["airplane", "automobile", "bird", "cat", "deer", "dog", "frog", "horse", "ship", "truck"],
      source: "Hugging Face uoft-cs/cifar10 (sous-ensemble 2000 train)",
      epochs: 400,
      maxParClasse: 200,
    });
    expect(resultat).not.toBeNull();
    // Le hasard = 10 % ; le classifieur doit dépasser nettement.
    expect(resultat!.exactitude).toBeGreaterThan(0.2);
    persisterModeleImage(resultat!, MODELES);
    console.log("MÉTRIQUE objets:", (resultat!.exactitude * 100).toFixed(1), "% —",
      resultat!.echantillons.train, "train /", resultat!.echantillons.test, "test");
  });

  it("SONS : ESC-50 (spectrogrammes + 200 clips réels) → 5 familles distinguées", { timeout: 600_000 }, async () => {
    const { entrainerSons } = await import("./entrainement-sons");
    const resultat = await entrainerSons({
      dossierSpectrogrammes: join(DATASETS, "audio/ESC50_Mel_Spectrograms_128"),
      cheminCsv: join(DATASETS, "audio/esc50.csv"),
      dossierClips: join(DATASETS, "audio-clips"),
      epochs: 400,
      maxParFamille: 80,
    });
    expect(resultat).not.toBeNull();
    // Le hasard = 20 % (5 familles) ; la fusion des deux voies doit dépasser.
    expect(resultat!.exactitude).toBeGreaterThan(0.3);
    const modeleJson = JSON.stringify(resultat!.modele);
    writeFileSync(join(MODELES, "sons.json"), modeleJson);
    mkdirSync(MODELES, { recursive: true });
    console.log("MÉTRIQUE sons:", (resultat!.exactitude * 100).toFixed(1), "% — sources:", resultat!.sources.join(" + "));
  });

  it("TEXTE : Wikipédia FR (400 articles) → corpus encyclopédique appris + intégration", { timeout: 120_000 }, async () => {
    const { construireCorpusEncyclopedie, genererModuleCorpus } = await import("./entrainement-texte");
    const { paires, stats } = construireCorpusEncyclopedie(join(DATASETS, "texte/wikipedia-fr.jsonl"), 240);
    console.log("MÉTRIQUE texte:", stats.retenus, "paires retenues sur", stats.articles, "articles (doublons:", stats.doublons, "trop courts:", stats.tropCourts, ")");
    expect(paires.length).toBeGreaterThan(100);
    expect(paires[0]!.reponse.length).toBeGreaterThan(100);
    // Lecture des exactitudes réellement entraînées ce jour (journal honnête).
    const liser = (nom: string): number | undefined => {
      try {
        const m = JSON.parse(readFileSync(join(MODELES, `${nom}.json`), "utf8")) as { metriques: { exactitude: number } };
        return m.metriques.exactitude;
      } catch { return undefined; }
    };
    genererModuleCorpus(paires, join(RACINE, "lib/neural/generation/corpus-encyclopedie.ts"), {
      exactitudeScenes: liser("scenes"),
      exactitudeObjets: liser("objets"),
      exactitudeSons: liser("sons"),
    });
    expect(existsSync(join(RACINE, "lib/neural/generation/corpus-encyclopedie.ts"))).toBe(true);
  });
});
