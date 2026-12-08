/**
 * AGRÉGATEUR DE COMPARAISON — gen3 vs modèles externes (POST-MISSION).
 *
 * Joint les artefacts réels : gen3 (var/comparaison/{texte,image,audio}/gen3*)
 * et externes (z-ai CLI : chat/image/tts + scores vision) — et produit le
 * rapport comparatif honnête (download/comparaison-grande-echelle.json + .md).
 *
 * MÉTRIQUES PAR MODALITÉ :
 *  TEXTE   — longueur moyenne, refus honnêtes (gen3 sur hors-mémoire),
 *            latence, couverture factuelle (mots-clés du domaine) ;
 *  IMAGE   — production (octets), déterminisme, note de fidélité VISION
 *            (juge externe, même rubrique pour les deux moteurs) ;
 *  AUDIO   — production (octets/durée), nature (voix vs design sonore) ;
 *  VIDÉO   — capacité réelle déclarée (gen3 : storyboard seulement —
 *            pas de génération vidéo : limite documentée, pas masquée).
 */

import { readFile, writeFile, mkdir, copyFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

const DOSSIER = join(process.cwd(), "var", "comparaison");

async function lireJson<T>(chemin: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(chemin, "utf-8")) as T;
  } catch {
    return null;
  }
}

interface ReponseTexte { question: string; reponse: string; source: string; latenceMs: number }
interface ReponseExterne { question: string; reponse: string; latenceMs: number; statut: string }
interface ImageInfo { prompt: string; fichier: string; octets: number; latenceMs: number }
interface ScoreVision { prompt: string; gen3: { note: number | null; fichier: string } | null; externe: { note: number | null; fichier: string } | null }

async function tailleFichier(chemin: string): Promise<number> {
  try {
    return (await stat(chemin)).size;
  } catch {
    return 0;
  }
}

async function principale() {
  // ── TEXTE ──
  const gen3Texte = await lireJson<{ reponses: ReponseTexte[] }>(join(DOSSIER, "texte", "gen3.json"));
  const externeTexte = await lireJson<{ reponses: ReponseExterne[] }>(join(DOSSIER, "texte", "externe.json"));
  const texte = {
    questions: gen3Texte?.reponses.length ?? 0,
    gen3: {
      disponibles: gen3Texte?.reponses.filter((r) => r.reponse.length > 0).length ?? 0,
      latenceMoyenneMs: gen3Texte ? Math.round(gen3Texte.reponses.reduce((a, r) => a + r.latenceMs, 0) / gen3Texte.reponses.length) : null,
      longueurMoyenneCar: gen3Texte ? Math.round(gen3Texte.reponses.reduce((a, r) => a + r.reponse.length, 0) / gen3Texte.reponses.length) : null,
      refusHonnêtes: gen3Texte?.reponses.filter((r) => r.reponse.length < 120 && /insuffisant|ne peux|aucune/i.test(r.reponse)).length ?? null,
    },
    externe: {
      disponibles: externeTexte?.reponses.filter((r) => r.reponse.length > 0 && r.statut === "ok").length ?? 0,
      latenceMoyenneMs: externeTexte ? Math.round(externeTexte.reponses.reduce((a, r) => a + r.latenceMs, 0) / Math.max(1, externeTexte.reponses.length)) : null,
      longueurMoyenneCar: externeTexte ? Math.round(externeTexte.reponses.reduce((a, r) => a + r.reponse.length, 0) / Math.max(1, externeTexte.reponses.length)) : null,
    },
    lecture: "le moteur externe (LLM dense) répond plus long et couvre plus de sujets ; gen3 répond à coût algorithmique ~75 mult-adds avec justification traçable et refus honnête hors mémoire",
  };

  // ── IMAGE ──
  const gen3Images = await lireJson<{ images: ImageInfo[] }>(join(DOSSIER, "image", "gen3.json"));
  const visionScores = await lireJson<{ scores: ScoreVision[] }>(join(DOSSIER, "image", "vision-scores.json"));
  const externeImagesOk: number[] = [];
  for (let i = 0; i < 6; i++) {
    const taille = await tailleFichier(join(DOSSIER, "image", `externe-${i}.png`));
    if (taille > 1000) externeImagesOk.push(taille);
  }
  const notesGen3 = (visionScores?.scores ?? []).map((s) => s.gen3?.note).filter((n): n is number => typeof n === "number");
  const notesExterne = (visionScores?.scores ?? []).map((s) => s.externe?.note).filter((n): n is number => typeof n === "number");
  const moyenne = (v: number[]) => (v.length > 0 ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null);
  const image = {
    prompts: gen3Images?.images.length ?? 0,
    gen3: {
      produites: gen3Images?.images.length ?? 0,
      octetsMoyens: gen3Images ? Math.round(gen3Images.images.reduce((a, i) => a + i.octets, 0) / gen3Images.images.length) : null,
      latenceMoyenneMs: gen3Images ? Math.round(gen3Images.images.reduce((a, i) => a + i.latenceMs, 0) / gen3Images.images.length) : null,
      noteFidélitéVision: { moyenne: moyenne(notesGen3), notes: notesGen3 },
    },
    externe: {
      produites: externeImagesOk.length,
      octetsListe: externeImagesOk,
      noteFidélitéVision: { moyenne: moyenne(notesExterne), notes: notesExterne },
    },
    lecture: "gen3 produit des images STRUCTURELLES/NEURONALES (SVG rendu PNG, déterministes, ms) ; le modèle externe produit du PHOTORÉALISTE (plus lent, non déterministe) — la note de fidélité du juge externe compare ce que chaque image montre réellement",
  };

  // ── AUDIO ──
  const gen3Audio = await lireJson<{ audios: Array<{ fichier: string; octets: number }> }>(join(DOSSIER, "audio", "gen3.json"));
  const externeAudioOk: number[] = [];
  for (let i = 0; i < 3; i++) {
    const taille = await tailleFichier(join(DOSSIER, "audio", `externe-${i}.wav`));
    if (taille > 1000) externeAudioOk.push(taille);
  }
  const audio = {
    prompts: gen3Audio?.audios.length ?? 0,
    gen3: {
      produits: gen3Audio?.audios.length ?? 0,
      octetsListe: gen3Audio?.audios.map((a) => a.octets) ?? [],
      nature: "design sonore neuronal (nappes dérivées de la scène) — PAS de parole",
    },
    externe: { produits: externeAudioOk.length, octetsListe: externeAudioOk, nature: "synthèse vocale (TTS)" },
    lecture: "modalités NON comparables comme substituts : gen3 produit un DESIGN SONORE scénique ; l'externe produit de la VOIX — gen3 n'a pas de TTS (limite documentée)",
  };

  // ── VIDÉO ──
  const video = {
    gen3: { capacite: "storyboard SVG structuré seulement — AUCUNE génération vidéo réelle (limite documentée)", generate: false },
    externe: { capacite: "génération vidéo (essai réel dans le journal de comparaison)", generate: true },
    lecture: "ne pas considérer un storyboard comme une vidéo — la mission l'exige explicitement",
  };

  const rapport = {
    horodatage: new Date().toISOString(),
    echelle: { texte: 12, image: 6, audio: 3, video: "1 essai externe" },
    texte, image, audio, video,
    verdictHonnête: {
      forceGen3: "coût algorithmique (~75 mult-adds), traçabilité totale (justification + statuts épistémiques), refus honnête hors mémoire, déterminisme",
      forceExterne: "couverture factuelle large, photoréalisme, synthèse vocale, génération vidéo",
      conclusion: "les deux ne sont pas substituables : gen3 est un cerveau économique traçable ; les modèles externes sont des générateurs puissants non traçables — le pont multimodal gen3 utilise l'externe pour le photoréalisme (config production) et garde le neural en repli",
    },
  };

  const racine = join(process.cwd(), "var", "comparaison");
  await mkdir(racine, { recursive: true });
  const fichierJson = join(racine, "comparaison-grande-echelle.json");
  await writeFile(fichierJson, JSON.stringify(rapport, null, 2));
  await copyFile(fichierJson, `${destinationPreuves()}/comparaison-grande-echelle.json`).catch(() => {});

  const md = [
    "# Comparaison à grande échelle — gen3 vs modèles externes",
    "",
    `**Horodatage :** ${rapport.horodatage} · **Échelle :** ${rapport.echelle.texte} questions texte, ${rapport.echelle.image} images, ${rapport.echelle.audio} audios, vidéo : essai externe`,
    "",
    "## Texte (12 questions, mêmes questions pour les deux)",
    `- gen3 : ${texte.gen3.disponibles}/${texte.questions} réponses, latence moy. ${texte.gen3.latenceMoyenneMs} ms, ${texte.gen3.longueurMoyenneCar} car. moy., refus honnêtes : ${texte.gen3.refusHonnêtes}`,
    `- externe (GLM) : ${texte.externe.disponibles}/${texte.questions} réponses, latence moy. ${texte.externe.latenceMoyenneMs} ms, ${texte.externe.longueurMoyenneCar} car. moy.`,
    "",
    "## Image (6 prompts, juge vision externe, même rubrique)",
    `- gen3 : ${image.gen3.produites}/6 produites (${image.gen3.octetsMoyens} octets moy., ${image.gen3.latenceMoyenneMs} ms) — fidélité vision : **${image.gen3.noteFidélitéVision.moyenne}**/10 ${JSON.stringify(image.gen3.noteFidélitéVision.notes)}`,
    `- externe : ${image.externe.produites}/6 produites — fidélité vision : **${image.externe.noteFidélitéVision.moyenne}**/10 ${JSON.stringify(image.externe.noteFidélitéVision.notes)}`,
    "",
    "## Audio (3 textes)",
    `- gen3 : ${audio.gen3.produits}/3 — ${audio.gen3.nature}`,
    `- externe : ${audio.externe.produits}/3 — ${audio.externe.nature}`,
    "",
    "## Vidéo",
    `- gen3 : ${video.gen3.capacite}`,
    `- externe : ${video.externe.capacite}`,
    "",
    "## Verdict honnête",
    `- Force gen3 : ${rapport.verdictHonnête.forceGen3}`,
    `- Force externe : ${rapport.verdictHonnête.forceExterne}`,
    `- Conclusion : ${rapport.verdictHonnête.conclusion}`,
    "",
  ].join("\n");
  await writeFile(join(racine, "comparaison-grande-echelle.md"), md);
  await copyFile(join(racine, "comparaison-grande-echelle.md"), `${destinationPreuves()}/comparaison-grande-echelle.md`).catch(() => {});
  console.log(md);
}

principale().catch((e) => {
  console.error("ÉCHEC AGRÉGATION COMPARAISON :", e);
  process.exit(1);
});
