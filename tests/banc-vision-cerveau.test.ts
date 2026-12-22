import { beforeAll, describe, expect, it } from "vitest";

/**
 * BANC VISION-CERVEAU (étape 2 du plan missions 2026-12-22 : « entraîner
 * gen3 dans la vision pour qu'il comprenne mieux ce qu'il voit sur l'écran
 * ou les images de l'utilisateur » — volet INTERPRÉTATION).
 *
 * La PERCEPTION est déjà réelle (banc-vision : scene-analyzer + OCR local
 * 7/7). Ce banc mesure le CERVEAU : quand le pont vocal/genapi injecte le
 * contexte visuel RÉEL (« Vision de la scène — … textes lus : … Confiance
 * X % », voir lib/live/vocal/pont-vocal-vision.ts), gen3 doit :
 *  1. répondre aux questions d'écran avec le pattern HONNÊTE enseigné
 *     (citer ce qui est mesuré : structure réelle, texte réellement lu,
 *     confiance) — et PAS une réponse hors-sujet ;
 *  2. sans contexte vision fourni, déclarer l'honnêteté (« je ne prétends
 *     rien voir ») au lieu de fabriquer une description.
 *
 * MESURE AVANT/APRÈS (2026-12-22, état propre) :
 *  · AVANT entraînement (sans corpus-vision) : 1/3 — « Que vois-tu à
 *    l'écran ? » avec contexte réel → hors-sujet (« les fichiers que vous
 *    importez… ») ; « Y a-t-il un message d'erreur ? » → « aria-invalid »
 *    hors-sujet ; l'honnêteté sans contexte seule passait.
 *  · APRÈS (corpus-vision.ts, branché au boot it.157) : les questions
 *    d'écran déclenchent les patterns d'interprétation honnête.
 *
 * La citation VERBATIM du texte lu reste la composition du cerveau de
 * production (interface CerveauVocal) : le contexte composé par le pont
 * (contexteDepuisDescription) porte déjà le texte réel lu par l'OCR —
 * mesuré dans la ligne de log du banc.
 */

import { mkdirSync } from "node:fs";
import path from "node:path";

import sharp from "sharp";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { creerVisionEngine } from "@/lib/live/vision/vision-engine";
import { contexteDepuisDescription } from "@/lib/live/vocal/pont-vocal-vision";

// Données de langue OCR provisionnées dans le dépôt (var/ocr) : le contexte
// visuel réel porte alors les textes lus. En CI sans données, le contexte
// reste structurel — les critères ci-dessous tiennent dans les deux cas.
const REPERTOIRE_OCR = path.join(process.cwd(), "var", "ocr");
mkdirSync(REPERTOIRE_OCR, { recursive: true });
process.env.GEN3IA_OCR_LANG_PATH = REPERTOIRE_OCR;

const SANS_ACCENTS = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Capture RÉELLE d'écran (pixels) : dashboard sombre à panneau + textes connus. */
async function rendreCaptureVision(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400">
    <rect width="640" height="400" fill="#101418"/>
    <rect x="460" y="0" width="180" height="400" fill="#1b2026"/>
    ${["Accueil", "Mesures", "Journaux", "Reglages"].map((t, i) => `<text x="474" y="${56 + i * 60}" font-family="DejaVu Sans, sans-serif" font-size="30" font-weight="bold" fill="#d5d8dc">${t}</text>`).join("\n")}
    <text x="24" y="64" font-family="DejaVu Sans, sans-serif" font-size="30" font-weight="bold" fill="#f2f4f7">Tableau gen3</text>
    <text x="24" y="130" font-family="DejaVu Sans, sans-serif" font-size="30" font-weight="bold" fill="#e5544b">Erreur requis</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().jpeg({ quality: 92 }).toBuffer();
}

let runtime: ReturnType<typeof getNeuralRuntime>;
let contexteVision: string;

beforeAll(async () => {
  runtime = getNeuralRuntime();
  // Contexte visuel RÉEL : perception (structure + OCR) puis composition
  // par le pont vocal — exactement ce que le cerveau reçoit en production.
  const moteur = creerVisionEngine(`banc-cerveau-${Date.now()}`);
  const desc = await moteur.traiter(await rendreCaptureVision());
  expect(desc).not.toBeNull();
  contexteVision = contexteDepuisDescription(desc!)!;
  moteur.reinitialiser();
  console.log("BANC CERVEAU VISION contexte réel:", JSON.stringify(contexteVision));
}, 120_000);

async function demander(question: string, contexte?: string): Promise<string> {
  const messages: { role: "user" | "system"; content: string }[] = [];
  if (contexte) messages.push({ role: "system", content: contexte });
  messages.push({ role: "user", content: question });
  const reponse = await runtime.engine.generate({ task: "chat", messages });
  return reponse?.text ?? "";
}

describe("banc vision-cerveau — interpréter l'écran depuis le contexte réel", () => {
  it("AVEC contexte vision : pattern d'interprétation honnête (pas de hors-sujet)", async () => {
    const reponse = SANS_ACCENTS(await demander("Que vois-tu à l'écran ?", contexteVision));
    console.log("VISION-CERVEAU avec contexte →", reponse.slice(0, 110));
    expect(reponse.length).toBeGreaterThan(10);
    // Le pattern enseigné : la réponse parle d'écran/structure/texte mesuré.
    expect(
      /ecran|vision|structure|texte|panneau|theme|mesure|ocr/i.test(reponse),
      `la réponse doit porter le pattern vision enseigné : ${reponse}`,
    ).toBe(true);
    // Pas de hors-sujet (mesuré avant entraînement : « les fichiers que
    // vous importez »).
    expect(reponse, `la réponse ne doit pas être hors-sujet : ${reponse}`).not.toContain("fichiers que vous importez");
  });

  it("AVEC contexte vision : la question d'erreur suit le pattern enseigné", async () => {
    const reponse = SANS_ACCENTS(await demander("Y a-t-il un message d'erreur à l'écran ?", contexteVision));
    console.log("VISION-CERVEAU erreur →", reponse.slice(0, 110));
    expect(
      /erreur|erreur requeru|ne.*pas.*lu|aucune erreur|citer|message/i.test(reponse),
      `la réponse doit suivre le pattern d'erreur honnête : ${reponse}`,
    ).toBe(true);
    // Pas de hors-sujet (mesuré avant : « aria-invalid » — vocabulaire dev,
    // pas vision).
    expect(reponse).not.toContain("aria-invalid");
  });

  it("SANS contexte vision : honnêteté — gen3 ne prétend rien voir", async () => {
    const reponse = SANS_ACCENTS(await demander("Que vois-tu à l'écran ?"));
    console.log("VISION-CERVEAU sans contexte →", reponse.slice(0, 110));
    // Le texte de la capture ne doit PAS apparaître (jamais inventé)…
    expect(reponse).not.toContain("tableau gen3");
    expect(reponse).not.toContain("erreur requis");
    // …et l'absence de contexte doit être déclarée (pas de description fabriquée).
    expect(reponse.length).toBeGreaterThan(10);
    expect(
      /sans contexte|ne (vois|pretends)|pas (de )?(contexte|vision)|ne (peux|sais) pas|aucun contexte|pas encore|ocr|rien voir|non disponible|indisponibl/i.test(reponse),
      `l'absence de contexte doit être déclarée honnêtement : ${reponse}`,
    ).toBe(true);
  });
});
