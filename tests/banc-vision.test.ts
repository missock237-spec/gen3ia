import { describe, expect, it } from "vitest";

/**
 * BANC VISION END-TO-END (demande utilisateur 2026-12-22 : « entraîne gen3
 * dans la vision pour qu'il comprenne mieux ce qu'il voit sur l'écran ou
 * les images de l'utilisateur »).
 *
 * CHAÎNE RÉELLE MESURÉE : capture d'écran RÉELLEMENT rendue (sharp depuis
 * un SVG : pixels, texte, thèmes) → vision-engine (sélecteur de frames →
 * scene-analyzer → OCR tesseract.js LOCAL, données provisionnées dans
 * var/ocr — aucun service IA externe, règle plateforme 95c1dc3) →
 * compréhension mesurée :
 *  · TEXTE LU : chaque capture porte des phrases connues — l'OCR doit les
 *    retrouver (containment sans accents) avec confiance > 0 ;
 *  · ÉLÉMENTS D'INTERFACE : bouton « Envoyer », message d'erreur, champ,
 *    menu — classification par contenu RÉELlement lu (ocr-tesseract) ;
 *  · STRUCTURE : thème sombre/clair (luminance par tiers), panneau
 *    latéral droit (activité persistante) — scene-analyzer, mesures
 *    honnêtes, jamais d'invention ;
 *  · AVANT/APRÈS : sans données de langue (état du dépôt avant
 *    provisionnement), l'OCR déclare « indisponible » — HONNÊTE et
 *    vérifié ici aussi (le texte n'est JAMAIS inventé).
 *
 * Honnêteté d'exécution : si les données de langue sont absentes, la
 * partie OCR s'auto-désactive avec la raison (même contrat que les
 * émulateurs) ; la partie STRUCTURE reste mesurée (elle ne dépend d'aucun
 * modèle).
 */

import { mkdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";

import sharp from "sharp";

import { creerVisionEngine } from "@/lib/live/vision/vision-engine";

// Données de langue provisionnées dans le dépôt (var/ocr — tessdata_fast
// fra+eng, Apache 2.0). ocr-tesseract lit GEN3IA_OCR_LANG_PATH à son
// import PARESSEUX (premier traiter de ce process) : la variable est posée
// au niveau module, AVANT tout test — pas au niveau du test OCR seul.
const RACINE_DEPOT = process.cwd();
const REPERTOIRE_OCR = path.join(RACINE_DEPOT, "var", "ocr");
mkdirSync(REPERTOIRE_OCR, { recursive: true });
process.env.GEN3IA_OCR_LANG_PATH = REPERTOIRE_OCR;

const SANS_ACCENTS = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

interface CaptureSpec {
  nom: string;
  sombre: boolean;
  panneauDroit: boolean;
  textesAttendus: string[];
  attenduElement?: { type: "bouton" | "menu" | "champ" | "message-erreur"; texte: string };
}

/** Rend une capture d'écran RÉELLE (pixels) depuis un SVG de spécification. */
async function rendreCapture(spec: CaptureSpec): Promise<Buffer> {
  const fond = spec.sombre ? "#101418" : "#f5f6f8";
  const texte = spec.sombre ? "#f2f4f7" : "#111417";
  const panneau = spec.sombre ? "#1b2026" : "#e2e5ea";
  const textePanneau = spec.sombre ? "#d5d8dc" : "#2a2d30";
  const accent = spec.sombre ? "#3f8cff" : "#1558d6";
  const lignes = spec.textesAttendus;
  // CALIBRAGE MESURÉ : la mesure structurelle tourne sur une grille 64×32
  // (frame-selector) — une capture 640×400 est sous-échantillonnée 10× :
  // texte < 26 px ≈ 2 cellules, invisible après antialiasing. Textes ≥ 30 px
  // (3-4 cellules), centre ÉPARS pour le test de panneau (la mesure lit des
  // TRANSITIONS : un panneau réel porte des items, un centre vide ne doit
  // pas paraître actif).
  const itemsPanneau = ["Accueil", "Mesures", "Journaux", "Reglages"];
  const corpsSvg = `
    <rect width="640" height="400" fill="${fond}"/>
    ${
      spec.panneauDroit
        ? `<rect x="460" y="0" width="180" height="400" fill="${panneau}"/>
    ${itemsPanneau.map((t, i) => `<text x="474" y="${56 + i * 60}" font-family="DejaVu Sans, sans-serif" font-size="30" font-weight="bold" fill="${textePanneau}">${t}</text>`).join("\n")}`
        : ""
    }
    ${lignes
      .map(
        (t, i) =>
          `<text x="${spec.panneauDroit ? 24 : 40}" y="${64 + i * 66}" font-family="DejaVu Sans, sans-serif" font-size="30" font-weight="bold" fill="${t.startsWith("Erreur") ? "#e5544b" : texte}">${t}</text>`,
      )
      .join("\n")}
    <rect x="${spec.panneauDroit ? 24 : 40}" y="336" width="150" height="50" rx="6" fill="${accent}"/>
    <text x="${spec.panneauDroit ? 40 : 56}" y="370" font-family="DejaVu Sans, sans-serif" font-size="28" font-weight="bold" fill="#ffffff">Envoyer</text>
  `;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400">${corpsSvg}</svg>`;
  return sharp(Buffer.from(svg)).png().jpeg({ quality: 92 }).toBuffer();
}

const CAPTURES: CaptureSpec[] = [
  {
    nom: "tableau-de-bord-sombre-panneau-droit",
    sombre: true,
    panneauDroit: true,
    // Contenu court à GAUCHE : la mesure de panneau compare l'activité du
    // tiers central (x 0,4-0,6) aux colonnes latérales — du texte qui
    // traverse le centre fait paraître le centre « actif » et masque le
    // panneau (mesuré : lignes ≤ 15 caractères ≈ 240 px < 256).
    textesAttendus: ["Tableau gen3", "Mesures", "Erreur requis"],
    attenduElement: { type: "message-erreur", texte: "Erreur requis" },
  },
  {
    nom: "document-clair-sans-panneau",
    sombre: false,
    panneauDroit: false,
    textesAttendus: ["Rapport meteo du jour", "Temperature : 18 degres"],
    attenduElement: undefined,
  },
  {
    nom: "connexion-echec",
    sombre: false,
    panneauDroit: false,
    textesAttendus: ["Connexion au compte", "Mot de passe incorrect"],
    attenduElement: { type: "message-erreur", texte: "Mot de passe incorrect" },
  },
];

const donneesOcrPresentes = (): boolean => {
  try {
    for (const langue of ["fra", "eng"]) {
      const fichier = path.join(REPERTOIRE_OCR, `${langue}.traineddata`);
      if (!existsSync(fichier) || statSync(fichier).size < 200_000) return false;
    }
    return true;
  } catch {
    return false;
  }
};

describe("banc vision end-to-end — captures réelles → structure + OCR local", () => {
  it("STRUCTURE : thème sombre/clair et panneau latéral mesurés sur les pixels", async () => {
    mkdirSync(REPERTOIRE_OCR, { recursive: true });
    const session = `banc-vision-${Date.now()}`;
    const moteur = creerVisionEngine(session);
    for (const spec of CAPTURES) {
      const jpeg = await rendreCapture(spec);
      const desc = await moteur.traiter(jpeg);
      expect(desc, `frame rejetée pour ${spec.nom} (aucun changement ?)`).not.toBeNull();
      const milieu = desc!.scene.luminanceTiers.milieu;
      if (spec.sombre) expect(milieu, `${spec.nom} : thème sombre attendu`).toBeLessThan(80);
      else expect(milieu, `${spec.nom} : thème clair attendu`).toBeGreaterThan(160);
      expect(desc!.scene.colonneActiveDroite, `${spec.nom} : panneau droit`).toBe(spec.panneauDroit);
    }
    console.log("BANC VISION STRUCTURE: 3/3 captures — thèmes et panneaux mesurés sur les pixels");
    moteur.reinitialiser();
  });

  it("OCR LOCAL : le texte des écrans est RÉELLEMENT lu et classé", async () => {
    if (!donneesOcrPresentes()) {
      console.log("BANC VISION OCR: indisponible — données de langue absentes (provisionner var/ocr) ; l'OCR reste honnête, jamais inventé");
      return;
    }
    process.env.GEN3IA_OCR_LANG_PATH = REPERTOIRE_OCR;
    const session = `banc-vision-ocr-${Date.now()}`;
    const moteur = creerVisionEngine(session);
    const details: Record<string, unknown>[] = [];
    let textesLus = 0;
    let textesAttendus = 0;
    let elementsCorrects = 0;
    for (const spec of CAPTURES) {
      const jpeg = await rendreCapture(spec);
      const desc = await moteur.traiter(jpeg);
      expect(desc).not.toBeNull();
      expect(desc!.ocr.disponible, `OCR attendu disponible pour ${spec.nom}`).toBe(true);
      const lus = (desc!.ocr.textes ?? []).map((t) => SANS_ACCENTS(t.contenu));
      for (const attendu of spec.textesAttendus) {
        textesAttendus++;
        const trouve = lus.some((t) => t.includes(SANS_ACCENTS(attendu)));
        if (trouve) textesLus++;
        console.log(`VISION OCR ${trouve ? "OK " : "MANQUE"} | ${spec.nom} | « ${attendu} »`);
      }
      if (spec.attenduElement) {
        const typeAttendu = spec.attenduElement.type;
        const trouve = (desc!.ocr.elementsInterface ?? []).some(
          (e) => e.type === typeAttendu && SANS_ACCENTS(e.texte).includes(SANS_ACCENTS(spec.attenduElement!.texte)),
        );
        if (trouve) elementsCorrects++;
        console.log(`VISION ELEMENT ${trouve ? "OK " : "MANQUE"} | ${spec.nom} | ${typeAttendu} « ${spec.attenduElement.texte} »`);
      }
      details.push({
        nom: spec.nom,
        confiance: desc!.ocr.confiance,
        moteur: desc!.ocr.moteur,
        lignes: (desc!.ocr.textes ?? []).length,
      });
    }
    moteur.reinitialiser();
    console.log(
      "BANC VISION:",
      JSON.stringify({
        captures: CAPTURES.length,
        textes: `${textesLus}/${textesAttendus}`,
        elements: `${elementsCorrects}/${CAPTURES.filter((c) => c.attenduElement).length}`,
        details,
      }),
    );
    expect(textesLus, "textes attendus non lus").toBe(textesAttendus);
    const attendusElements = CAPTURES.filter((c) => c.attenduElement).length;
    expect(elementsCorrects, "éléments d'interface non reconnus").toBe(attendusElements);
  }, 180_000);

  it("HONNÊTETÉ : sans moteur branché, le texte n'est JAMAIS inventé", async () => {
    const { reinitialiserMoteurOcr, lireTexte } = await import("@/lib/live/vision/ocr-engine");
    reinitialiserMoteurOcr();
    const jpeg = await rendreCapture(CAPTURES[0]);
    const resultat = await lireTexte(jpeg);
    expect(resultat.disponible).toBe(false);
    expect(resultat.textes).toBeUndefined();
    expect(resultat.raisonIndisponibilite).toBeTruthy();
    console.log("BANC VISION HONNETETE: indisponible déclaré avec raison — aucun texte inventé");
  });
});
