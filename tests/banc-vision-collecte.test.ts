import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * BANC VISION-COLLECTE — images RÉELLES collectées (Wikimedia Commons,
 * licence CC) traitées par le moteur vision RÉEL de gen3
 * (scene-analyzer + OCR local tesseract).
 *
 * Mission 2026-12-22 : « récolter des données de manière constante pour
 * entraîner gen3 dans la vision ». CHAÎNE HONNÊTE :
 *   image réelle → perception réelle (mesure) → corpus vision mesuré
 *   → paires d'entraînement (motif question → réponse = mesure réelle).
 * AUCUNE description inventée : la réponse de paire = la composition
 * honnête du pont (contexteDepuisDescription) appliquée à la mesure.
 *
 * SORTIES :
 *   var/corpus/vision/vision-corpus.jsonl — mesures réelles par image
 *   var/corpus/collecte/paires-vision.jsonl — paires pour le cortex
 *
 * GATED : skip honnête si aucune image collectée (CI sans données).
 * CLEANUP : le fichier cerveau persistant est restauré après le banc —
 * l'entraînement de collecte ne contamine pas les autres bancs.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { contexteDepuisDescription } from "@/lib/live/vocal/pont-vocal-vision";
import { creerVisionEngine } from "@/lib/live/vision/vision-engine";

const DOSSIER_IMAGES = path.join(process.cwd(), "var", "corpus", "vision", "brutes");
// Données OCR locales provisionnées dans le dépôt (var/ocr) — le texte
// des images est réellement lu quand elles sont présentes ; en CI sans
// données, les mesures restent structurelles et honnêtes.
const REPERTOIRE_OCR = path.join(process.cwd(), "var", "ocr");
mkdirSync(REPERTOIRE_OCR, { recursive: true });
process.env.GEN3IA_OCR_LANG_PATH = REPERTOIRE_OCR;
const DOSSIER_COLLECTE = path.join(process.cwd(), "var", "corpus", "collecte");
const FICHIER_CORPUS = path.join(process.cwd(), "var", "corpus", "vision", "vision-corpus.jsonl");
const FICHIER_PAIRES = path.join(DOSSIER_COLLECTE, "paires-vision.jsonl");
const CERVEAU = path.join(process.cwd(), "var", "neural", "brain-v1.json");
const CERVEAU_BAK = CERVEAU + ".banc-collecte";

const imagesDisponibles = existsSync(DOSSIER_IMAGES)
  ? readdirSync(DOSSIER_IMAGES).filter((f) => /\.(jpe?g|png)$/i.test(f))
  : [];

const conditionnelle = imagesDisponibles.length > 0 ? it : it.skip;

beforeAll(() => {
  mkdirSync(DOSSIER_COLLECTE, { recursive: true });
  // isolation : l'état cerveau courant est mis de côté puis restauré
  rmSync(CERVEAU_BAK, { force: true });
  if (existsSync(CERVEAU) && statSync(CERVEAU).isFile()) renameSync(CERVEAU, CERVEAU_BAK);
});

afterAll(() => {
  // restauration : le banc ne laisse AUCUN état cerveau derrière lui
  rmSync(CERVEAU, { force: true });
  if (existsSync(CERVEAU_BAK)) renameSync(CERVEAU_BAK, CERVEAU);
});

describe("banc vision-collecte — images réelles → mesures réelles → paires", () => {
  conditionnelle(`traite ${imagesDisponibles.length} image(s) collectée(s) par le moteur vision réel`, async () => {
    const { getNeuralRuntime } = await import("@/lib/neural/runtime");
    getNeuralRuntime(); // boot canonique (le cerveau d'entraînement complet)

    const moteur = creerVisionEngine(`banc-collecte-${Date.now()}`);
    const metaLignes = existsSync(path.join(process.cwd(), "var", "corpus", "vision", "meta-vision.jsonl"))
      ? readFileSync(path.join(process.cwd(), "var", "corpus", "vision", "meta-vision.jsonl"), "utf8").split("\n").filter(Boolean)
      : [];
    const metaParFichier = new Map<string, { sujet: string; url: string; licence: string }>();
    for (const ligne of metaLignes) {
      try {
        const m = JSON.parse(ligne) as { fichier: string; sujet: string; url: string; licence: string };
        metaParFichier.set(m.fichier, { sujet: m.sujet, url: m.url, licence: m.licence });
      } catch { /* ligne ignorée */ }
    }

    const mesures: unknown[] = [];
    const paires: string[] = [];
    let traitées = 0;
    for (const fichier of imagesDisponibles) {
      const meta = metaParFichier.get(fichier) ?? { sujet: "inconnu", url: "", licence: "voir page source" };
      try {
        const desc = await moteur.traiter(readFileSync(path.join(DOSSIER_IMAGES, fichier)));
        if (!desc) continue;
        mesures.push({
          fichier,
          sujet: meta.sujet,
          source: meta.url,
          licence: meta.licence,
          moteur: "scene-analyzer+tesseract-local",
          structure: desc.interpretation,
          ocr: { disponible: desc.ocr.disponible, textes: desc.ocr.textes?.slice(0, 5).map((t) => t.contenu) ?? [] },
          confiance: desc.confiance.score,
          date: new Date().toISOString().slice(0, 10),
        });
        // paire d'entraînement : réponse = mesure honnête réelle
        const contexte = contexteDepuisDescription(desc);
        if (contexte) {
          paires.push(JSON.stringify({
            motif: `Que vois-tu sur l'image ${meta.sujet} ? Décris cette image du sujet ${meta.sujet.toLowerCase()}.`,
            reponse: contexte,
            theme: `collecte:vision:${meta.sujet.replace(/\s+/g, "-")}`,
            source: meta.url,
            date: new Date().toISOString().slice(0, 10),
          }));
        }
        traitées++;
      } catch {
        // image illisible : ignorée honnêtement (comptée comme échec de
        // perception, jamais substituée par une invention)
      }
    }
    moteur.reinitialiser();

    writeFileSync(FICHIER_CORPUS, mesures.map((m) => JSON.stringify(m)).join("\n") + (mesures.length ? "\n" : ""), "utf8");
    writeFileSync(FICHIER_PAIRES, paires.join("\n") + (paires.length ? "\n" : ""), "utf8");
    console.log("VISION-COLLECTE:", JSON.stringify({
      images_collectées: imagesDisponibles.length,
      images_mesurées: traitées,
      paires_vision: paires.length,
    }));

    // Garde honnête : au moins 60 % des images produisent une mesure réelle
    // (le reste peut être illisible — déclaré, jamais substitué).
    expect(traitées).toBeGreaterThanOrEqual(Math.floor(imagesDisponibles.length * 0.6));
    expect(paires.length).toBeGreaterThan(0);
  }, 600_000);
});
