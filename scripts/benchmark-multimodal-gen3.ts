/**
 * BENCHMARK MULTIMODAL GEN3 — EXÉCUTION RÉELLE DES MOTEURS.
 *
 * Génère des livrables RÉELS via les fournisseurs réseau de Gen3
 * (diffusion image, TTS neuronal + conversion clonée, vidéo 1080p audio)
 * et des lignes de base comparatives : prompt brut du même moteur (sans
 * l'orchestration Gen3), voix paramétrique locale, et transcription ASR
 * comme mesure objective d'intelligibilité.
 *
 * Modes : `tsx scripts/benchmark-multimodal-gen3.ts [video|images|voix|tout]`
 * Sorties : var/benchmark-multimodal/<horodatage>/ + copie dans download/.
 * Chaque étape enregistre ses fichiers et ses échecs honnêtement (JSON).
 */

import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { planifierScene, planifierVideo } from "../lib/neural/multimodal/encodeur-prompt-scene";
import { enrichirPromptImage } from "../lib/neural/multimodal/enrichissement-prompt";
import { creerFournisseursReseau, vitessePourProfil } from "../lib/neural/multimodal/fournisseurs-reseau";
import { capturerProfilVoix, ecrireWAV, synthetiserVoix, type ProfilVoix } from "../lib/neural/multimodal/generateur-voix";
import { rendreStructurel } from "../lib/neural/multimodal/generateur-images";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

const execAsync = promisify(execFile);

/** Reprise honnête : réessaie avec délai progressif (limites de débit réelles). */
async function avecRetry<T>(operation: () => Promise<T>, etape: string, tentatives = 4): Promise<T> {
  let derniere: unknown;
  for (let k = 0; k < tentatives; k++) {
    try {
      return await operation();
    } catch (erreur) {
      derniere = erreur;
      const message = String(erreur);
      if (!message.includes("429") || k === tentatives - 1) throw erreur;
      const delai = 60_000 * (k + 1);
      console.log(`[${etape}] limite de débit (429), attente ${delai / 1000}s…`);
      await new Promise((r) => setTimeout(r, delai));
    }
  }
  throw derniere;
}

const SCENES_IMAGES = [
  "un renard roux traverse une forêt à l'heure dorée, plan large",
  "portrait d'une femme dans une ruelle néon la nuit, gros plan",
];
const TEXTE_VOIX = "Bienvenue dans la nouvelle génération Gen3. Je crée des images photoréalistes, des voix réalistes et des vidéos complètes.";
const TEXTE_VOIX_EN = "Welcome to the new generation Gen3. I create photorealistic images, realistic voices and complete videos.";
const PROMPT_VIDEO = "une ville futuriste la nuit avec néons et pluie, caméra panoramique qui traverse la scène";

/** Voix de référence de démonstration — signal harmonique grave réel (profil capturé AVEC consentement déclaré). */
function referenceDemo(fs = 22050, duree = 2): { echantillons: Float32Array; frequenceEchantillonnage: number } {
  const n = Math.floor(fs * duree);
  const sortie = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    let v = 0;
    for (let h = 1; h <= 10; h++) v += (1 / h) * Math.sin(2 * Math.PI * 110 * h * t);
    sortie[i] = (v / 10) * 0.9;
  }
  return { echantillons: sortie, frequenceEchantillonnage: fs };
}

/** ASR réel : transcription d'un fichier audio via z-ai. */
async function transcrire(fichier: string): Promise<string> {
  const sortie = `${fichier}.asr.json`;
  await execAsync("z-ai", ["asr", "-f", fichier, "-o", sortie], { timeout: 120_000 });
  const { readFile } = await import("node:fs/promises");
  const brut = await readFile(sortie, "utf8");
  try {
    const json = JSON.parse(brut) as Record<string, unknown>;
    return String(json.text ?? json.transcription ?? brut);
  } catch {
    return brut;
  }
}

/** Précision mot à mot (mots communs / mots de référence, normalisés). */
function precisionMots(reference: string, transcription: string): number {
  const normaliser = (s: string) =>
    s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  const motsRef = normaliser(reference);
  const motsSortie = normaliser(transcription);
  if (motsRef.length === 0) return 0;
  let communs = 0;
  const restants = [...motsSortie];
  for (const mot of motsRef) {
    const k = restants.indexOf(mot);
    if (k >= 0) {
      communs++;
      restants.splice(k, 1);
    }
  }
  return Math.round((communs / motsRef.length) * 1000) / 10;
}

/** Écriture honnête : l'extension suit la SIGNATURE réelle du fichier (JPEG → .jpg). */
async function ecrireImageHonnete(cheminSansExt: string, image: Buffer): Promise<string> {
  const entete = image.subarray(0, 4);
  const estPNG = entete[0] === 0x89 && entete[1] === 0x50;
  const estJPEG = entete[0] === 0xff && entete[1] === 0xd8;
  const extension = estPNG ? ".png" : estJPEG ? ".jpg" : ".bin";
  const fichier = cheminSansExt + extension;
  await writeFile(fichier, image);
  return fichier;
}

async function principale() {
  const mode = process.argv[2] ?? "tout";
  const racine = join(process.cwd(), "var", "benchmark-multimodal", new Date().toISOString().replace(/[:.]/g, "-"));
  const dirImages = join(racine, "images");
  const dirVoix = join(racine, "voix");
  const dirVideo = join(racine, "video");
  await mkdir(dirImages, { recursive: true });
  await mkdir(dirVoix, { recursive: true });
  await mkdir(dirVideo, { recursive: true });
  const journal: Record<string, unknown> = { horodatage: new Date().toISOString(), mode, livrables: [], incidents: [] };
  const { images: fournImages, voix: fournVoix, video: fournVideo } = creerFournisseursReseau();

  /* ============ IMAGES : orchestration Gen3 vs moteur brut ============ */
  if (mode === "tout" || mode === "images") {
    for (let s = 0; s < SCENES_IMAGES.length; s++) {
      const prompt = SCENES_IMAGES[s];
      const plan = planifierScene(prompt);
      // Ligne de base : moteur brut, prompt utilisateur verbatim.
      try {
        const brut = await avecRetry(() => fournImages.generer({ ...plan, prompt, elements: [], cadrage: plan.cadrage }), `image-brut-scene${s}`);
        const fichier = await ecrireImageHonnete(join(dirImages, `scene${s}-brut`), brut);
        (journal.livrables as unknown[]).push({ type: "image", role: "brut", scene: s, fichier, octets: brut.length, prompt });
      } catch (erreur) {
        (journal.incidents as unknown[]).push({ etape: `image-brut-scene${s}`, erreur: String(erreur) });
      }
      // Orchestration Gen3 : plan → prompt enrichi → K candidats (sélection par métriques plus loin).
      const K = 5;
      for (let k = 0; k < K; k++) {
        try {
          const png = await avecRetry(() => fournImages.generer(plan), `image-gen3-scene${s}-c${k}`);
          const fichier = await ecrireImageHonnete(join(dirImages, `scene${s}-gen3-c${k}`), png);
          (journal.livrables as unknown[]).push({ type: "image", role: "gen3", scene: s, candidat: k, fichier, octets: png.length, promptEnrichi: enrichirPromptImage(plan) });
        } catch (erreur) {
          (journal.incidents as unknown[]).push({ etape: `image-gen3-scene${s}-c${k}`, erreur: String(erreur) });
        }
      }
      // Repli structurel local (étiqueté honnête) pour comparer la hiérarchie.
      const structurel = rendreStructurel(plan, 1024, 1024);
      const fichierLocal = join(dirImages, `scene${s}-local-structurel.png`);
      await writeFile(fichierLocal, structurel.png);
      (journal.livrables as unknown[]).push({ type: "image", role: "structurel-local", scene: s, fichier: fichierLocal, octets: structurel.png.length });
    }
  }

  /* ============ VOIX : paramétrique vs TTS réseau vs clonée ============ */
  if (mode === "tout" || mode === "voix") {
    const reference = referenceDemo();
    const profilDemo: ProfilVoix = capturerProfilVoix(reference, { accordee: true, source: "profil-demonstration-consentement-actif" });
    await writeFile(join(dirVoix, "reference-demo.wav"), ecrireWAV(reference.echantillons, reference.frequenceEchantillonnage));

    // 1) Voix paramétrique locale (repli structurel, étiqueté honnête).
    const param = synthetiserVoix(TEXTE_VOIX, profilDemo);
    const fichierParam = join(dirVoix, "voix-parametrique-local.wav");
    await writeFile(fichierParam, param.wav);
    (journal.livrables as unknown[]).push({ type: "voix", role: "structurel-local", fichier: fichierParam, octets: param.wav.length });

    // 2) Voix TTS réseau brute (voix complète réelle).
    try {
      const brut = await avecRetry(() => fournVoix.synthetiserAvecMesures(TEXTE_VOIX, { ...profilDemo, consentement: { accordee: false, source: "aucun" } }), "voix-tts");
      const fichierBrut = join(dirVoix, "voix-tts-reseau.wav");
      await writeFile(fichierBrut, brut.wav);
      (journal.livrables as unknown[]).push({ type: "voix", role: "tts-reseau", fichier: fichierBrut, octets: brut.wav.length, fournisseur: brut.fournisseur });
      // Version anglaise : preuve d'intelligibilité objective de la chaîne.
      const brutEn = await avecRetry(() => fournVoix.synthetiserAvecMesures(TEXTE_VOIX_EN, { ...profilDemo, consentement: { accordee: false, source: "aucun" } }), "voix-tts-en");
      const fichierBrutEn = join(dirVoix, "voix-tts-reseau-en.wav");
      await writeFile(fichierBrutEn, brutEn.wav);
      (journal.livrables as unknown[]).push({ type: "voix", role: "tts-reseau-en", fichier: fichierBrutEn, octets: brutEn.wav.length, fournisseur: brutEn.fournisseur });
    } catch (erreur) {
      (journal.incidents as unknown[]).push({ etape: "voix-tts-reseau", erreur: String(erreur) });
    }

    // 3) Voix CONVERTIE vers le profil (clonage acoustique, consentement actif).
    try {
      const clonée = await avecRetry(() => fournVoix.synthetiserAvecMesures(TEXTE_VOIX, profilDemo), "voix-clonee");
      const fichierClone = join(dirVoix, "voix-clonee-profil.wav");
      await writeFile(fichierClone, clonée.wav);
      (journal.livrables as unknown[]).push({ type: "voix", role: "clonee", fichier: fichierClone, octets: clonée.wav.length, fournisseur: clonée.fournisseur, ressemblance: clonée.ressemblance, facteurHauteur: clonée.facteurHauteur });
      // Clone de la version anglaise : intelligibilité du clonage MESURÉE.
      const clonéeEn = await avecRetry(() => fournVoix.synthetiserAvecMesures(TEXTE_VOIX_EN, profilDemo), "voix-clonee-en");
      const fichierCloneEn = join(dirVoix, "voix-clonee-profil-en.wav");
      await writeFile(fichierCloneEn, clonéeEn.wav);
      (journal.livrables as unknown[]).push({ type: "voix", role: "clonee-en", fichier: fichierCloneEn, octets: clonéeEn.wav.length, fournisseur: clonéeEn.fournisseur, ressemblance: clonéeEn.ressemblance, facteurHauteur: clonéeEn.facteurHauteur });
    } catch (erreur) {
      (journal.incidents as unknown[]).push({ etape: "voix-clonee", erreur: String(erreur) });
    }

    // 4) Intelligibilité objective : ASR réel sur les voix FR et EN.
    for (const [nom, reference] of [
      ["voix-parametrique-local.wav", TEXTE_VOIX],
      ["voix-tts-reseau.wav", TEXTE_VOIX],
      ["voix-clonee-profil.wav", TEXTE_VOIX],
      ["voix-tts-reseau-en.wav", TEXTE_VOIX_EN],
      ["voix-clonee-profil-en.wav", TEXTE_VOIX_EN],
    ] as const) {
      try {
        const transcription = await avecRetry(() => transcrire(join(dirVoix, nom)), `asr-${nom}`);
        const precision = precisionMots(reference, transcription);
        (journal.livrables as unknown[]).push({ type: "asr", fichier: nom, transcription, precisionMots: precision });
      } catch (erreur) {
        (journal.incidents as unknown[]).push({ etape: `asr-${nom}`, erreur: String(erreur) });
      }
    }
  }

  /* ============ VIDÉO réelle 1080p avec audio ============ */
  if (mode === "tout" || mode === "video") {
    try {
      const plan = planifierVideo(PROMPT_VIDEO, 5, 30);
      const mp4 = await avecRetry(() => fournVideo.generer(plan), "video-reseau");
      const fichier = join(dirVideo, "video-gen3-1080p.mp4");
      await writeFile(fichier, mp4);
      (journal.livrables as unknown[]).push({ type: "video", fichier, octets: mp4.length, prompt: PROMPT_VIDEO, resolution: "1920x1080", audio: true });
    } catch (erreur) {
      (journal.incidents as unknown[]).push({ etape: "video-reseau", erreur: String(erreur) });
    }
  }

  const resume = join(racine, "journal.json");
  await writeFile(resume, JSON.stringify(journal, null, 2));
  // Copie vers download/ pour l'utilisateur.
  const cible = `${destinationPreuves()}/gen3-multimodal-reel`;
  await mkdir(cible, { recursive: true });
  for (const livrable of journal.livrables as Array<{ fichier?: string }>) {
    if (livrable.fichier) {
      const dest = join(cible, livrable.fichier.split("/").pop()!);
      await copyFile(livrable.fichier, dest).catch(() => {});
    }
  }
  await copyFile(resume, join(cible, "journal.json")).catch(() => {});
  console.log(JSON.stringify({ racine, livrables: (journal.livrables as unknown[]).length, incidents: (journal.incidents as unknown[]).length }, null, 2));
}

principale().catch((e) => {
  console.error("ÉCHEC BENCHMARK :", e);
  process.exit(1);
});
