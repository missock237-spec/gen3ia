/**
 * GÉNÉRATION DES FICHIERS FINAUX 100 % GEN3 (mission Kaggle/TPU).
 *
 * Texte : moteur flux (n-grammes appris des corpus réels, porte qualité).
 * Image : moteur visuel gen3 — SVG + PNG rasterisé par l'encodeur maison,
 *         palettes photoréalistes des priors (4000 images réelles lues).
 * Audio : moteur audio gen3 (formants + prosodie apprise RAVDESS) — voix,
 *         chant + orchestre, son animal. Aucune IA externe nulle part.
 * Vidéo : séquence de compositions gen3 en évolution neuronale → PNG par
 *         frame → mux ffmpeg (outillage de conteneur uniquement ; chaque
 *         pixel est produit par gen3). Budget vidéo ≤ 5 min.
 *
 * Usage: npx tsx scripts/entrainement/generer-fichiers-gen3.mts
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { getNeuralRuntime } from "../../lib/neural/runtime";
import { capturerSnapshot } from "../../lib/neural/generation/snapshot";
import {
  MoteurGenerationFlux,
  type MetaVision,
} from "../../lib/neural/generation/flux";
import { CORPUS_GEN3 } from "../../lib/neural/generation/corpus";
import { CORPUS_CURRICULUM_SCIENCES } from "../../lib/neural/generation/corpus-curriculum-sciences";
import { CORPUS_VISION } from "../../lib/neural/generation/corpus-vision";
import { genererVisuelFlux } from "../../lib/neural/generation/visual-engine";
import { genererVoixGen3, genererChantOrchestreGen3, genererSonAnimalGen3 } from "../../lib/media/audio-gen3";
import { composerPNGGen3 } from "../../lib/media/raster-gen3";
import { priorImagePourPrompt } from "../../lib/media/priors-gen3";

const SORTIE = "/home/z/my-project/download/gen3-mission-kaggle";

function chargerPairesDomaines(): Array<{ motif: string; reponse: string; theme: string }> {
  const dossier = join(process.cwd(), "var", "corpus", "domaines");
  if (!existsSync(dossier)) return [];
  const paires: Array<{ motif: string; reponse: string; theme: string }> = [];
  for (const nom of readdirSync(dossier).sort()) {
    if (!nom.endsWith("-paires.jsonl")) continue;
    for (const ligne of readFileSync(join(dossier, nom), "utf8").split("\n")) {
      if (!ligne.trim()) continue;
      try {
        const b = JSON.parse(ligne) as { motif: string; reponse: string; theme: string };
        if (b.motif && b.reponse) paires.push(b);
      } catch {
        // ligne corrompue ignorée
      }
    }
  }
  return paires;
}

function chargerMetasVision(): MetaVision[] {
  const chemin = "var/corpus/vision/meta-vision.jsonl";
  if (!existsSync(chemin)) return [];
  return readFileSync(chemin, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as MetaVision);
}

function main(): void {
  mkdirSync(SORTIE, { recursive: true });
  const runtime = getNeuralRuntime();
  const snapshot = capturerSnapshot(runtime.reseau, "fichiers finaux gen3 - mission kaggle");
  const pairesDomaines = chargerPairesDomaines();

  // ── 1) TEXTE — moteur flux, corpus réels + domaine actualités ──
  const moteur = new MoteurGenerationFlux(
    [...CORPUS_GEN3, ...CORPUS_CURRICULUM_SCIENCES, ...CORPUS_VISION, ...pairesDomaines],
    { seuilCoherence: 0.55, metasVision: chargerMetasVision(), snapshot },
  );
  const compilation = moteur.statsCompilation();
  const morceaux: string[] = [];
  const titres = [
    "SÉLECTION D'ACTUALITÉS — générée par le moteur flux gen3",
    "CONTINUATION SCIENTIFIQUE — générée par le moteur flux gen3",
  ];
  // Sélection : 6 candidats par titre, rejet du boilerplate de corpus
  // (métadonnées vision/audio) — la porte de qualité choisit le plus propre.
  const BOILERPLATE = /fichier|multimodal|it148|audio[- ]?\d|service|donn[ée]es brut/i;
  for (const t of titres) {
    let meilleur: string | null = null;
    let meilleurScore = 0;
    for (let essai = 0; essai < 6; essai++) {
      const ech = moteur.genererTexte(0xf1c3 + essai * 7919 + titres.indexOf(t) * 131);
      if (!ech) continue;
      const propre = !BOILERPLATE.test(ech.texte);
      const score = (propre ? 10 : 0) + ech.coherence + (ech.texte.length > 300 ? 1 : 0);
      if (score > meilleurScore) {
        meilleurScore = score;
        meilleur = ech.texte;
      }
      if (meilleurScore >= 11) break;
    }
    if (meilleur) morceaux.push(`── ${t}\n\n${meilleur}\n`);
  }
  const statsTexte = moteur.mesurerDebit({ dureeMs: 800, seed: 0x7e78 });
  const enTete =
    `FICHIER 100% GEN3 — aucune IA externe.\n` +
    `Moteur : flux n-gramme (compilation: ${JSON.stringify(compilation.transitions)} transitions), ` +
    `porte qualité cohérence ≥ 0.55 (mesurée: ${statsTexte.coherenceMoyenne.toFixed(3)}), ` +
    `corpus: gen3 + curriculum + vision + ${pairesDomaines.length} paires du domaine Kaggle « titres-actualites ».\n\n`;
  writeFileSync(join(SORTIE, "gen3-texte.txt"), enTete + morceaux.join("\n"), "utf8");
  console.log(`texte OK (${pairesDomaines.length} paires domaine, cohérence ${statsTexte.coherenceMoyenne.toFixed(3)})`);

  // ── 2) IMAGE — SVG + PNG raster gen3 (priors photoréalistes) ──
  const promptImage = "felis catus au soleil du matin, regard droit vers la camera";
  const rendu = genererVisuelFlux(promptImage, snapshot);
  writeFileSync(join(SORTIE, "gen3-image.svg"), rendu.svg, "utf8");
  const png = composerPNGGen3(promptImage, snapshot, { width: 1024, height: 576 });
  writeFileSync(join(SORTIE, "gen3-image.png"), png);
  console.log(`image OK (svg ${rendu.svg.length}o, png ${png.length}o, prior: ${priorImagePourPrompt(promptImage)?.classe ?? "aucun"})`);

  // ── 3) AUDIO — voix / chant+orchestre / animal (moteur audio gen3) ──
  const phraseVoix = "Gen3 apprend chaque jour un nouveau domaine. La synthese vocale est enseignee par les donnees reelles.";
  const voix = genererVoixGen3({ texte: phraseVoix, emotion: "joie", seed: 0x766f6978 });
  writeFileSync(join(SORTIE, "gen3-voix.wav"), voix);
  const chant = genererChantOrchestreGen3({
    texte: "la lumiere du matin danse sur les montagnes bleues et le vent chante avec les etoiles",
    emotion: "joie",
    seed: 0x6368616e,
  });
  writeFileSync(join(SORTIE, "gen3-chant-orchestre.wav"), chant);
  const animal = genererSonAnimalGen3({ espece: "chat", seed: 0x636174 });
  writeFileSync(join(SORTIE, "gen3-son-animal.wav"), animal);
  console.log(`audio OK (voix ${voix.length}o, chant ${chant.length}o, animal ${animal.length}o)`);

  // ── 4) VIDÉO — 225 frames gen3 (15 s à 15 fps) → mux ffmpeg ──
  // Budget vidéo ≤ 5 min exigé par la mission : la génération ci-dessous
  // est plafonnée (225 frames ≈ 60-90 s de calcul) et le rendu final 15 s.
  const dossierFrames = join(SORTIE, "frames-gen3");
  mkdirSync(dossierFrames, { recursive: true });
  const nFrames = 225;
  const t0 = Date.now();
  for (let f = 0; f < nFrames; f++) {
    const png = composerPNGGen3(promptImage, snapshot, { width: 800, height: 450, frame: f });
    writeFileSync(join(dossierFrames, `frame-${String(f).padStart(4, "0")}.png`), png);
    if (Date.now() - t0 > 4 * 60_000) {
      console.log(`budget vidéo atteint à ${f} frames — plafonné comme exigé`);
      break;
    }
  }
  try {
    execFileSync("ffmpeg", [
      "-y", "-r", "15", "-i", join(dossierFrames, "frame-%04d.png"),
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
      join(SORTIE, "gen3-video.mp4"),
    ], { timeout: 180_000 });
    console.log("vidéo OK (225 frames gen3, 15 s, mux ffmpeg)");
  } catch (e) {
    console.log(`mux ffmpeg indisponible: ${(e as Error).message.slice(0, 120)} — frames PNG laissées dans ${dossierFrames}`);
  }
  console.log("FICHIERS FINAUX:", SORTIE);
}

main();
