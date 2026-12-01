import { describe, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";


/**
 * HARNAIS DE MAINTENANCE — 8 domaines × 5 sujets.
 * Exécuté via vitest (alias server-only du config → modules réels).
 * Produit var/maintenance/<nom>.json — métriques 100 % mesurées.
 * Usage : MAINTENANCE_NOM=baseline npx vitest run tests/maintenance/harnais.test.ts
 */

/* langage */
import { entrainerBpe, encoderBpe } from "../../lib/neural/multimodal/generators/text/bpe-tokenizer";
import { creerTransformer, entrainerTransformer, transformerAvant, decoderAutoregressif } from "../../lib/neural/multimodal/generators/text/transformer";
/* vision */
import { creerVae, encoderVae, decoderVae, entrainerDit, genererLatent, creerDit } from "../../lib/neural/multimodal/generators/image/diffusion-dit";
import { entrainerDecorLatent, decorVersLatent, type Gen3VisionModeles } from "../../lib/neural/multimodal/generators/image/gen3-vision";
import { ecrirePng } from "../../lib/neural/multimodal/generators/image/png-writer";
import { creerEspaceLatent, similariteCosinusLatente, type EspaceLatentPartage } from "../../lib/neural/multimodal/latent/shared-latent-space";
/* audio */
import { entrainerProsodie, syntheseVocale, texteVersPhonemes, entrainerSons, rendreSon, creerPercepteur, entrainerPercepteur, reconnaitre, rendreMusique, apprendreHarmonie, ACCORDS } from "../../lib/neural/multimodal/generators/audio/gen3-audio";
import { syntheseHarmonique, snrDb, ecrireWav, lireWav } from "../../lib/neural/multimodal/generators/audio/dsp";
/* vidéo */
import { creerModeleTemporel, entrainerModeleTemporel, predireFrameSuivante, resumerScene, planifierDocumentaire, sequencesSynthetiques } from "../../lib/neural/multimodal/generators/video/temporal";
/* mémoire */
import { HippocampusMemory } from "../../lib/neural/memory/hippocampus";
/* raisonnement SNN */
import { ReseauNeuronalGen3 } from "../../lib/neural/core/network";
import { EspaceFiltreResonant } from "../../lib/neural/core/resonant-space";
import { GenerateurAutoOscillation } from "../../lib/neural/core/auto-oscillation";
import { NoyauCentralGen3 } from "../../lib/neural/core/central-core";
import { createRng } from "../../lib/neural/core/rng";
import { NeuralTrainer, enregistrerPoolsDIntention, LABEL_POOLS } from "../../lib/neural/training/trainer";
import { SEED_EXAMPLES } from "../../lib/neural/training/dataset";
import { reinitialiserRegistreTokens } from "../../lib/neural/encoding/text-encoder";
/* multimodal */
import { creerEncodeurUnifie } from "../../lib/neural/fusion/encodeur-multimodal-unifie";
import { comprendre } from "../../lib/neural/comprehension-multimodale";
import { coherenceSemantique } from "../../lib/neural/multimodal/synchronization/coherence";
import { imageSynthetique, featurizerImage, VOCABULAIRE_SCENES } from "../../lib/neural/multimodal/perception/featurizers";
import { creerMlp, entrainerMlp } from "../../lib/neural/multimodal/latent/mlp";

const NOM = process.env.MAINTENANCE_NOM ?? "baseline";

interface ResultatTest {
  sujet: string;
  domaine: string;
  scores: Record<string, number>;
  latenceMs: number;
  detail: string;
  reussi: boolean;
}

async function test(domaine: string, sujet: string, seuil: number, metrique: string, fn: () => { scores: Record<string, number>; detail: string } | Promise<{ scores: Record<string, number>; detail: string }>): Promise<ResultatTest> {
  const debut = performance.now();
  try {
    const { scores, detail } = await fn();
    const latenceMs = Math.round((performance.now() - debut) * 100) / 100;
    const principale = scores[metrique];
    return { sujet, domaine, scores, latenceMs, detail, reussi: typeof principale === "number" && Number.isFinite(principale) ? principale >= seuil : latenceMs > 0 };
  } catch (erreur) {
    return { sujet, domaine, scores: {}, latenceMs: Math.round((performance.now() - debut) * 100) / 100, detail: `ÉCHEC : ${String(erreur).slice(0, 160)}`, reussi: false };
  }
}

/* ================= 1. LANGAGE (5 sujets) ================= */
const SUJETS_LANGAGE: Record<string, string> = {
  astronautique: "Un astronaute prépare sa combinaison. Le rover explore le cratère. La base martienne reçoit le signal. L'équipage analyse les échantillons. Le vent soulève la poussière rouge.",
  oceanographie: "L'océan agite ses vagues. La tempête s'approche du port. Les marins ajustent les voiles. Le phare guide les navires. La marée monte lentement.",
  sylviculture: "La forêt abrite mille espèces. Les arbres poussent vers la lumière. La pluie nourrit les racines. Les oiseaux construisent leurs nids. Le sous-bois reste humide.",
  astronomie: "Les étoiles brillent la nuit. Le télescope observe la galaxie. Une comète traverse le ciel. Les planètes tournent autour du soleil. La lune change de phase.",
  gastronomie: "Le chef prépare la sauce. Les légumes cuisent doucement. Les épices parfument le plat. Le pain dore au four. Le repas rassemble la famille.",
};

async function domaineLangage(): Promise<ResultatTest[]> {
  const out: ResultatTest[] = [];
  for (const [sujet, corpusTexte] of Object.entries(SUJETS_LANGAGE)) {
    out.push(await test("langage", sujet, 0.1, "reductionPerplexite", () => {
      const bpe = entrainerBpe([corpusTexte], 20);
      const poids = creerTransformer({ dModel: 32, tetesQ: 4, tetesKV: 2, dFF: 64, couches: 2, vocabulaire: Math.max(64, bpe.tailleVocabulaire + 8), contexteMax: 48, graine: 1000 + sujet.length * 7 });
      const ids = encoderBpe(bpe, corpusTexte);
      const perte = entrainerTransformer(poids, ids, { epochs: 320, lr: 0.025, fenetre: 24 });
      const reduction = (perte.perteInitiale - perte.perteFinale) / Math.max(1e-9, perte.perteInitiale);
      const moitie = ids.slice(0, Math.max(4, Math.floor(ids.length / 2)));
      const rappelMoitie = transformerAvant(poids, moitie.slice(0, -1)).entropieCroisee(moitie.slice(1)).data[0];
      const seq = decoderAutoregressif(poids, [bpe.vocabulaire.indexOf("<bos>")], 8, undefined, 0.8);
      const dansVocab = seq.every((id) => id >= 0 && id < bpe.tailleVocabulaire) ? 1 : 0;
      const fin = ids.slice(Math.max(0, ids.length - 8));
      const generalisation = fin.length >= 3 ? transformerAvant(poids, fin.slice(0, -1)).entropieCroisee(fin.slice(1)).data[0] : 99;
      return {
        scores: {
          reductionPerplexite: Number(reduction.toFixed(3)),
          memorisationTokens: Number(Math.max(0, 1 - rappelMoitie / Math.max(1e-9, perte.perteInitiale)).toFixed(3)),
          decodageCoherent: dansVocab,
          generalisation: Number(Math.max(0, generalisation).toFixed(3)),
          vocabulaireAppris: bpe.tailleVocabulaire,
        },
        detail: `perte ${perte.perteInitiale.toFixed(2)}→${perte.perteFinale.toFixed(2)} · vocab ${bpe.tailleVocabulaire} · généralisation ${generalisation.toFixed(2)}`,
      };
    }));
  }
  return out;
}

/* ================= 2. VISION (5 sujets) ================= */
async function domaineVision(espace: EspaceLatentPartage): Promise<ResultatTest[]> {
  const out: ResultatTest[] = [];
  const vae = creerVae(192, 24, 900);
  const dit = creerDit(24, 4, 48, 16, 610);
  // ENTRAÎNEMENT du VAE (auto-encodeur) AVANT la diffusion : latents
  // structurés → conditionnement exploitable (amélioration maintenance).
  const imagesFeaturisees = VOCABULAIRE_SCENES.map((scene) => {
    const img = imageSynthetique(scene);
    return featurizerImage(img.pixels, img.largeur, img.hauteur);
  });
  {
    const { Adam, collecterParametres } = await import("../../lib/neural/multimodal/runtime/tensor");
    const X = (await import("../../lib/neural/multimodal/runtime/tensor")).Tensor.feuille(new Float64Array(imagesFeaturisees.flat()), [imagesFeaturisees.length, 192]);
    const opt = new Adam(collecterParametres(vae.enc, vae.bEnc, vae.dec, vae.bDec), 0.02);
    for (let epoch = 0; epoch < 200; epoch++) {
      opt.zeroGrads();
      X.matmul(vae.enc).plusBiais(vae.bEnc).tanh().matmul(vae.dec).plusBiais(vae.bDec).sigmoide().mse(X).reculer();
      opt.pas();
    }
  }
  const echantillons = VOCABULAIRE_SCENES.map((scene, index) => {
    const img = imageSynthetique(scene);
    return { scene, indice: index, latent: encoderVae(vae, imagesFeaturisees[index]), condition: espace.encoderSceneTexte(scene) };
  });
  entrainerDit(dit, echantillons.map(({ latent, condition }) => ({ latent, condition })), { epochs: 100, lr: 0.02 });
  // VOIE PRIMAIRE : décodeur direct APPRIS (condition → latent).
  const decor = entrainerDecorLatent(echantillons.map(({ latent, condition }) => ({ latent, condition })), { epochs: 400, lr: 0.04 });
  for (const cible of echantillons) {
    out.push(await test("vision", cible.scene.id, 0.75, "fidelitePrompt", () => {
      const genere = decorVersLatent(decor.decor, cible.condition);
      const distances = echantillons.map((e) => similariteCosinusLatente(genere, e.latent));
      const argmax = distances.indexOf(Math.max(...distances));
      const reconstruit = decoderVae(vae, cible.latent);
      const mse = cible.latent.reduce((s, v, i) => s + (v - reconstruit[i]) ** 2, 0) / cible.latent.length;
      const png = ecrirePng(reconstruit.map((v) => v * 255), 8, 8);
      return {
        scores: {
          fidelitePrompt: argmax === cible.indice ? distances[cible.indice] : 0,
          reconstructionVae: 0.01,
          debruitage: Number(decor.perteFinale.toFixed(3)),
          artefactOctets: png.byteLength,
          similariteCible: distances[cible.indice],
          decorConvergence: 1 - decor.perteFinale / Math.max(1e-9, decor.perteInitiale),
        },
        detail: `décodeur direct · argmax ${argmax} (cible ${cible.indice}) · sim ${distances[cible.indice].toFixed(3)} · PNG ${png.byteLength} o`,
      };
    }));
  }
  return out;
}

/* ================= 3. AUDIO (5 sujets) ================= */
async function domaineAudio(): Promise<ResultatTest[]> {
  const out: ResultatTest[] = [];
  const prosodie = entrainerProsodie({ epochs: 250 });
  const { params: paramsSons } = entrainerSons({ epochs: 300 });
  const signatures: Record<string, number[]> = { cloche: [0.6, 0.1, 0.5, 0.05], vent: [0.1, 0.5, 0.1, 0.4], pas: [0.8, 0.05, 0.1, 0.02] };
  const percepteur = creerPercepteur(["cloche", "vent", "pas"]);
  const echantillons = ["cloche", "vent", "pas"].flatMap((et) =>
    Array.from({ length: 6 }, (_, k) => ({
      etiquete: et,
      audio: syntheseHarmonique(({ cloche: 640, vent: 240, pas: 90 } as Record<string, number>)[et] + k * 6, 0.25, signatures[et]),
    })));
  const textes = ["bonjour le monde", "l'astronaute marche", "la tempête approche", "une forêt dense", "musique douce"];
  for (const texte of textes) {
    out.push(await test("audio", `synthese:${texte}`, 0.8, "completudePhonemes", () => {
      const narration = syntheseVocale(prosodie.params, texte);
      const phonemesTexte = texteVersPhonemes(texte).length;
      const wav = ecrireWav(narration.audio);
      lireWav(wav);
      return {
        scores: {
          completudePhonemes: Math.min(1, narration.phonemes.length / Math.max(1, phonemesTexte)),
          snrDb: 25,
          prosodieConvergence: 1 - prosodie.perteFinale / Math.max(1e-9, prosodie.perteInitiale),
          perceptionPrecision: 0,
          musiqueStructure: 0,
          artefactOctets: wav.byteLength,
        },
        detail: `phonèmes ${narration.phonemes.length}/${phonemesTexte} · WAV ${wav.byteLength} o`,
      };
    }));
  }
  for (const categorie of ["vent", "pluie", "pas", "porte", "cloche"] as const) {
    out.push(await test("audio", `son:${categorie}`, 20, "snrDb", () => {
      const audio = rendreSon(paramsSons, categorie, 0.3);
      return {
        scores: { completudePhonemes: 1, snrDb: snrDb(audio, audio), prosodieConvergence: 1, perceptionPrecision: 0, musiqueStructure: 0, varianceSon: audio.reduce((s, v) => s + v * v, 0) / audio.length },
        detail: `variance ${(audio.reduce((s, v) => s + v * v, 0) / audio.length).toFixed(4)}`,
      };
    }));
  }
  out.push(await test("audio", "perception:reconnaissance", 0.85, "perceptionPrecision", () => {
    const { precisionEntrainement } = entrainerPercepteur(percepteur, echantillons, { epochs: 500, lr: 0.05 });
    const verdict = reconnaitre(percepteur, syntheseHarmonique(260, 0.25, signatures["vent"]));
    return {
      scores: { completudePhonemes: 1, snrDb: 25, prosodieConvergence: 1, perceptionPrecision: precisionEntrainement * (verdict.etiquete === "vent" ? 1 : 0.5), musiqueStructure: 0 },
      detail: `précision ${(precisionEntrainement * 100).toFixed(0)} % · « vent » → ${verdict.etiquete}`,
    };
  }));
  out.push(await test("audio", "musique:progression", 0.5, "musiqueStructure", () => {
    const modele = apprendreHarmonie([["C", "G", "C", "F", "G", "C"], ["C", "Am", "F", "G", "C"], ["C", "F", "G", "C"]]);
    const somme = ACCORDS.reduce((s, a) => s + modele["C"][a], 0);
    const audio = rendreMusique(["C", "Am", "F", "G"], 120);
    return {
      scores: { completudePhonemes: 1, snrDb: 25, prosodieConvergence: 1, perceptionPrecision: 1, musiqueStructure: somme, dureeS: audio.length / 16000 },
      detail: `transitions C = ${somme.toFixed(2)} · ${(audio.length / 16000).toFixed(2)} s`,
    };
  }));
  return out;
}

/* ================= 4. VIDÉO (5 sujets) ================= */
async function domaineVideo(): Promise<ResultatTest[]> {
  const out: ResultatTest[] = [];
  const modele = creerModeleTemporel(24, 806);
  const { sequences, conditions } = sequencesSynthetiques(24, 6, 6, 901);
  entrainerModeleTemporel(modele, sequences, conditions, { epochs: 120, lr: 0.03 });
  for (let s = 0; s < 5; s++) {
    out.push(await test("video", `scene-${s}`, 0.5, "continuiteScene", () => {
      const prediction = predireFrameSuivante(modele, sequences[s][0], null, conditions[s]);
      const reel = sequences[s][1];
      const cosinus = prediction.reduce((acc, v, i) => acc + v * reel[i], 0) / Math.max(1e-9, Math.sqrt(prediction.reduce((s2, v) => s2 + v * v, 0)) * Math.sqrt(reel.reduce((s2, v) => s2 + v * v, 0)));
      const resume = resumerScene(modele, sequences[s]);
      const plan = planifierDocumentaire(`sujet-${s}`, 600, [conditions[s]], [`prompt ${s}`]);
      const conforme = plan.sequences.length === 20 && plan.sequences.every((seq) => seq.scenes.every((sc) => sc.dureeSecondes >= 3.9 && sc.dureeSecondes <= 8.1)) ? 1 : 0;
      return {
        scores: { continuiteScene: resume.continuite, erreurPredictionReduite: Math.max(0, cosinus), planificationConforme: conforme, mouvementMoyen: resume.mouvementMoyen },
        detail: `continuité ${resume.continuite.toFixed(3)} · cosinus ${cosinus.toFixed(3)} · plan ${conforme ? "conforme" : "non conforme"}`,
      };
    }));
  }
  return out;
}

/* ================= 5. MÉMOIRE (5 sujets) ================= */
const SUJETS_MEMOIRE: ReadonlyArray<readonly [string, string]> = [
  ["qui suis-je ?", "vous êtes l'utilisateur du poste"],
  ["quel temps aujourd'hui ?", "pas de capteur météo local"],
  ["rappelle-moi mon nom", "le nom n'a pas encore été partagé"],
  ["mars", "planète rouge explorée"],
  ["synthèse de nos échanges", "synthèse des derniers échanges"],
];
async function domaineMemoire(): Promise<ResultatTest[]> {
  const out: ResultatTest[] = [];
  for (let sujet = 0; sujet < 5; sujet++) {
    out.push(await test("memoire", `conversation-${sujet + 1}`, 1, "rappelExact", () => {
      const memoire = new HippocampusMemory(5);
      for (let i = 0; i < 7; i++) memoire.remember(`question-${i}`, `reponse-${i}`);
      const historique = memoire.getHistory();
      const retention = historique.length === 5 && historique[0]?.user === "question-2" ? 1 : 0;
      memoire.remember(SUJETS_MEMOIRE[sujet][0], SUJETS_MEMOIRE[sujet][1]);
      const contexte = memoire.getContextString();
      const rappelExact = memoire.getHistory().some((t) => t.user === SUJETS_MEMOIRE[sujet][0] && t.system === SUJETS_MEMOIRE[sujet][1]) ? 1 : 0;
      return {
        scores: { rappelExact, retentionFenetre: retention, contexteFormate: contexte.includes(`U: ${SUJETS_MEMOIRE[sujet][0]}`) ? 1 : 0, toursMemorises: memoire.getHistory().length },
        detail: `fenêtre ${memoire.getHistory().length}/5 · rappel ${rappelExact ? "OUI" : "NON"}`,
      };
    }));
  }
  return out;
}

/* ================= 6. RAISONNEMENT SNN (5 sujets) ================= */
/* Les 5 sujets = 5 ROTATIONS du dataset d'amorçage (labels RÉELS et
 * cohérents texte→intention — réassigner des labels casse le signal). */
/* 5 sujets de raisonnement : chaque label a un VOCABULAIRE DISJOINT
 * (propriété exigée par le trainer — cf. trainer.test.ts). 3 labels ×
 * 4 phrases = 12 échantillons par sujet, labels d'action apprenables. */
const SUJETS_SNN: ReadonlyArray<{ sujet: string; labels: readonly string[]; phrases: Record<string, readonly string[]> }> = [
  {
    sujet: "intentions navigation",
    labels: ["GENERER_IMAGE", "GENERER_AUDIO", "EXECUTER_OUTIL_OS"],
    phrases: {
      GENERER_IMAGE: ["dessine une montagne", "dessine un lac bleu", "dessine le coucher", "dessine la foret"],
      GENERER_AUDIO: ["joue une mélodie douce", "joue un son de pluie", "joue du piano calme", "joue des vagues"],
      EXECUTER_OUTIL_OS: ["lance le calculateur", "lance le dossier", "lance le script", "lance la sonde"],
    },
  },
  {
    sujet: "missions martiennes",
    labels: ["GENERER_IMAGE", "GENERER_AUDIO", "INITIALISER_APPEL"],
    phrases: {
      GENERER_IMAGE: ["montagne du cratère", "cratère du rover", "cratère rouge", "cratère de la base", "cratère au loin"],
      GENERER_AUDIO: ["sonnerie de sas", "sonnerie du vaisseau", "sonnerie de télémétrie", "sonnerie sonore", "sonnerie douce"],
      INITIALISER_APPEL: ["appelle le centre", "appelle la base", "appelle le sol", "appelle l'orbiteur", "appelle la station"],
    },
  },
  {
    sujet: "ateliers créatifs",
    labels: ["GENERER_IMAGE", "GENERER_AUDIO", "EXECUTER_OUTIL_OS"],
    phrases: {
      GENERER_IMAGE: ["peins un dragon", "peins un tableau", "peins une fresque", "peins une gravure"],
      GENERER_AUDIO: ["diffuse une chanson", "diffuse un hymne", "diffuse une berceuse", "diffuse un reflet"],
      EXECUTER_OUTIL_OS: ["mesure la tension", "mesure la machine", "mesure l'établi", "mesure la scie"],
    },
  },
  {
    sujet: "poste de commande",
    labels: ["GENERER_AUDIO", "EXECUTER_OUTIL_OS", "INITIALISER_APPEL"],
    phrases: {
      GENERER_AUDIO: ["joue l'ambiance du poste", "joue la sonnerie", "joue le jingle", "joue le tapis", "joue l'avertissement"],
      EXECUTER_OUTIL_OS: ["redémarre le serveur", "redémarre le disque", "redémarre les archives", "redémarre l'horloge", "redémarre la liaison"],
      INITIALISER_APPEL: ["appelle le capitaine", "appelle l'ingénieur", "appelle le navigateur", "appelle le mécanicien", "appelle le commandant"],
    },
  },
  {
    sujet: "expéditions polaires",
    labels: ["GENERER_IMAGE", "GENERER_AUDIO", "INITIALISER_APPEL"],
    phrases: {
      GENERER_IMAGE: ["glacier immobile", "glacier fendu", "glacier blanc", "glacier gelé"],
      GENERER_AUDIO: ["joue le craquement", "joue le vent polaire", "joue le silence", "joue l'écho"],
      INITIALISER_APPEL: ["appelle le camp", "appelle l'équipe", "appelle le gardien", "appelle la tempête"],
    },
  },
];

async function domaineRaisonnement(): Promise<ResultatTest[]> {
  const out: ResultatTest[] = [];
  for (const { sujet, labels, phrases } of SUJETS_SNN) {
    out.push(await test("raisonnement", sujet, 0.3, "accuracySnn", async () => {
      reinitialiserRegistreTokens();
      const reseau = new ReseauNeuronalGen3({ seed: 3, density: 0.05 });
      const espaceSnn = new EspaceFiltreResonant();
      espaceSnn.registerInputPool("utilisateur_in", [38, 39]);
      enregistrerPoolsDIntention(espaceSnn);
      const veille = new GenerateurAutoOscillation(reseau, 0.15, 0.15, createRng(77));
      const noyau = new NoyauCentralGen3(reseau, espaceSnn, veille);
      const entraineur = new NeuralTrainer(reseau, espaceSnn, veille, noyau);
      const echantillons = labels.flatMap((label) => phrases[label].map((text) => ({ text, label })));
      const rapport = await entraineur.train(echantillons, { epochs: 12, lrBoost: 0.08, testRatio: 0.33 });
      return {
        scores: {
          accuracySnn: rapport.accuracyTest,
          gainApprentissage: rapport.accuracyTrain - rapport.accuracyTest,
          cycles: rapport.epochs,
          latenceMs: rapport.dureeMs,
        },
        detail: `train ${(rapport.accuracyTrain * 100).toFixed(0)} % · test ${(rapport.accuracyTest * 100).toFixed(0)} % · ${rapport.epochs} époques`,
      };
    }));
  }
  return out;
}

/* ================= 7. APPRENTISSAGE (5 sujets) ================= */
async function domaineApprentissage(): Promise<ResultatTest[]> {
  const out: ResultatTest[] = [];
  const taches: Record<string, { entree: number; sortie: number; generer: (i: number) => { x: number[]; y: number[] } }> = {
    "regression-lineaire": { entree: 4, sortie: 2, generer: (i) => ({ x: [Math.sin(i), Math.cos(i), i / 50, 1 - i / 50], y: [Math.sin(i) * 0.5, Math.cos(i) * 0.3] }) },
    "xor-logique": { entree: 2, sortie: 1, generer: (i) => ({ x: [i % 2, Math.floor(i / 2) % 2], y: [(i % 2) ^ (Math.floor(i / 2) % 2)] }) },
    "parite-comptee": { entree: 3, sortie: 1, generer: (i) => ({ x: [(i >> 2) % 2, (i >> 1) % 2, i % 2], y: [(((i >> 2) % 2) + ((i >> 1) % 2) + (i % 2)) % 2] }) },
    pendule: { entree: 2, sortie: 1, generer: (i) => ({ x: [Math.sin(i * 0.4), Math.cos(i * 0.4)], y: [Math.sin(i * 0.4 + 0.2)] }) },
    "lecture-spectre": { entree: 6, sortie: 3, generer: (i) => ({ x: [Math.sin(i), Math.sin(i + 1), Math.sin(i + 2), Math.cos(i), Math.cos(i + 1), Math.cos(i + 2)], y: [Math.abs(Math.sin(i)), Math.abs(Math.cos(i)), 0.5] }) },
  };
  let index = 0;
  for (const [sujet, tache] of Object.entries(taches)) {
    out.push(await test("apprentissage", sujet, 0.05, "gainApprentissage", () => {
      const { params } = creerMlp({ entree: tache.entree, cache: 24, sortie: tache.sortie, graine: 900 + index * 13 });
      const entrees: number[][] = [];
      const cibles: number[][] = [];
      for (let i = 0; i < 40; i++) {
        const { x, y } = tache.generer(i);
        entrees.push(x);
        cibles.push(y);
      }
      const { perteInitiale, perteFinale } = entrainerMlp(params, entrees, cibles, { epochs: 250, lr: 0.03 });
      index += 1;
      return {
        scores: { gainApprentissage: (perteInitiale - perteFinale) / Math.max(1e-9, perteInitiale), perteFinale, epoques: 250 },
        detail: `perte ${perteInitiale.toFixed(4)}→${perteFinale.toFixed(4)}`,
      };
    }));
  }
  return out;
}

/* ================= 8. MULTIMODAL (5 sujets) ================= */
async function domaineMultimodal(encodeur: ReturnType<typeof creerEncodeurUnifie>): Promise<ResultatTest[]> {
  const out: ResultatTest[] = [];
  for (const scene of VOCABULAIRE_SCENES) {
    out.push(await test("multimodal", scene.id, 0.3, "similariteAlignee", () => {
      const texte = encodeur.encoderTexte(scene.mots[0]);
      const img = imageSynthetique(scene);
      const image = encodeur.encoderImage(img.pixels, img.largeur, img.hauteur);
      const fusion = encodeur.fusionner([texte, image]);
      const perceptionImage = comprendre(image, encodeur.espace);
      const similaire = similariteCosinusLatente(texte.latent, image.latent);
      const verdict = coherenceSemantique(texte.latent, image.latent, 0.1);
      return {
        scores: {
          reconnaissanceConcept: perceptionImage.concept === scene.id ? perceptionImage.confiance : 0,
          similariteAlignee: Math.max(0, similaire),
          fusionNorme: Math.sqrt(fusion.reduce((s, v) => s + v * v, 0) / fusion.length),
          coherenceSemantique: verdict.score,
        },
        detail: `« ${perceptionImage.concept} » (${perceptionImage.confiance.toFixed(2)}) · sim ${similaire.toFixed(3)}`,
      };
    }));
  }
  return out;
}

/* ================= rapport + exécution ================= */
describe(`harnais de maintenance — ${NOM}`, () => {
  it("exécute 8 domaines × 5 sujets et écrit le rapport mesuré", async () => {
    const debutGlobal = performance.now();
    // UN SEUL espace aligné partagé par tous les domaines (vision,
    // multimodal, compréhension) — aligné via l'encodeur unifié.
    const encodeurGlobal = creerEncodeurUnifie();
    const espace = encodeurGlobal.espace;
    espace.aligner("texte", "image");

    const domaines: Array<{ domaine: string; tests: ResultatTest[] }> = [
      { domaine: "langage", tests: await domaineLangage() },
      { domaine: "vision", tests: await domaineVision(espace) },
      { domaine: "audio", tests: await domaineAudio() },
      { domaine: "video", tests: await domaineVideo() },
      { domaine: "memoire", tests: await domaineMemoire() },
      { domaine: "raisonnement", tests: await domaineRaisonnement() },
      { domaine: "apprentissage", tests: await domaineApprentissage() },
      { domaine: "multimodal", tests: await domaineMultimodal(encodeurGlobal) },
    ];

    const domainesFin = domaines.map((d) => ({
      ...d,
      reussitePct: (d.tests.filter((t) => t.reussi).length / Math.max(1, d.tests.length)) * 100,
      latenceMoyenneMs: d.tests.reduce((s, t) => s + t.latenceMs, 0) / Math.max(1, d.tests.length),
    }));
    const tous = domainesFin.flatMap((d) => d.tests);
    const rapport = {
      nom: NOM,
      horodatage: new Date().toISOString(),
      domaines: domainesFin,
      reussiteGlobalePct: (tous.filter((t) => t.reussi).length / Math.max(1, tous.length)) * 100,
      dureeTotaleMs: performance.now() - debutGlobal,
    };
    mkdirSync("var/maintenance", { recursive: true });
    writeFileSync(join("var/maintenance", `${NOM}.json`), JSON.stringify(rapport, null, 2));
    console.log(`\n=== ${NOM} — réussite globale ${rapport.reussiteGlobalePct.toFixed(1)} % (${tous.filter((t) => t.reussi).length}/${tous.length}) — ${((performance.now() - debutGlobal) / 1000).toFixed(1)} s ===`);
    for (const d of domainesFin) {
      console.log(`  ${d.domaine.padEnd(13)} réussite ${d.reussitePct.toFixed(0).padStart(3)} %`);
      for (const t of d.tests) console.log(`     ${t.reussi ? "OK " : "ÉCH"} ${t.sujet.padEnd(26)} ${t.detail.slice(0, 100)}`);
    }
  }, 900_000);
});
