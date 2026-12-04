import "server-only";

/**
 * ENTRAÎNEMENT IMAGE RÉEL — gen3 APPREND à distinguer des scènes et des
 * objets à partir de datasets photographiques de qualité (Kaggle Intel
 * Image Classification pour les scènes, CIFAR-10 pour les objets —
 * demande propriétaire 2026-12-04).
 *
 * Chaîne honnête et déterministe :
 *  1. lecture du dataset (dossiers = classes) ;
 *  2. extraction de caractéristiques sharp (30 dims + palette photo) ;
 *  3. split stratifié 80/20 SEMÉ ;
 *  4. entraînement softmax (descente de gradient réelle) ;
 *  5. évaluation honnête (exactitude, rappel par classe) ;
 *  6. palettes APPRISES par classe (tons réels des photographies) →
 *     calibrage du moteur de rendu scénique ;
 *  7. persistance : modeles/<nom>.json + palettes TS générées.
 */

import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClassifieurSoftmax, prng32, type MetriquesClassifieur, type ModeleClassifieur } from "./classifieur-softmax";
import { caracteristiquesImage } from "./features-image";

export interface ResultatEntrainementImage {
  modele: ModeleClassifieur;
  /** Palette photo apprise par classe : [clair, sombre, chaud, froid] hex. */
  palettes: Record<string, string[]>;
  exactitude: number;
  echantillons: { train: number; test: number };
}

const EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

function lireImages(dossier: string, classes: readonly string[], maxParClasse: number, graine: number): Array<{ classe: string; buffer: Buffer }> {
  const rng = prng32(graine);
  const sortis: Array<{ classe: string; buffer: Buffer }> = [];
  for (const classe of classes) {
    const dir = join(dossier, classe);
    let fichiers: string[] = [];
    try {
      fichiers = readdirSync(dir).filter((f) => EXTENSIONS.has(f.slice(f.lastIndexOf(".")).toLowerCase()));
    } catch {
      continue; // classe absente : le trainer la saute honnêtement
    }
    // Mélange semé puis borne par classe (temps CPU maîtrisé).
    for (let i = fichiers.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [fichiers[i], fichiers[j]] = [fichiers[j]!, fichiers[i]!];
    }
    for (const f of fichiers.slice(0, maxParClasse)) {
      try {
        sortis.push({ classe, buffer: readFileSync(join(dir, f)) });
      } catch { /* fichier illisible : sauté */ }
    }
  }
  return sortis;
}

function hexVersRgb(hexa: string): [number, number, number] {
  const v = hexa.replace("#", "");
  return [
    parseInt(v.slice(0, 2), 16) || 0,
    parseInt(v.slice(2, 4), 16) || 0,
    parseInt(v.slice(4, 6), 16) || 0,
  ];
}

function rgbVersHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** ENTRAÎNEMENT complet d'un classifieur d'images + palettes apprises. */
export async function entrainerImages(options: {
  nom: string;
  dossier: string;
  classes: readonly string[];
  source: string;
  epochs?: number;
  maxParClasse?: number;
  graine?: number;
}): Promise<ResultatEntrainementImage | null> {
  const graine = options.graine ?? 42;
  const donnees = lireImages(options.dossier, options.classes, options.maxParClasse ?? 250, graine);
  const extraits: Array<{ classe: string; x: number[]; palette: string[] }> = [];
  for (const { classe, buffer } of donnees) {
    const c = await caracteristiquesImage(buffer);
    if (c) extraits.push({ classe, x: c.x, palette: c.palette });
  }
  if (extraits.length < options.classes.length * 8) return null; // trop peu de données : refus honnête

  // Split stratifié semé 80/20.
  const rng = prng32(graine + 1);
  const parClasse: Record<string, typeof extraits> = {};
  for (const e of extraits) (parClasse[e.classe] ??= []).push(e);
  const train: typeof extraits = [];
  const test: typeof extraits = [];
  for (const liste of Object.values(parClasse)) {
    for (let i = liste.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [liste[i], liste[j]] = [liste[j]!, liste[i]!];
    }
    const coupure = Math.floor(liste.length * 0.8);
    train.push(...liste.slice(0, coupure));
    test.push(...liste.slice(coupure));
  }

  const classesActives = [...new Set(extraits.map((e) => e.classe))].sort();
  const classifieur = new ClassifieurSoftmax(classesActives, 30, graine);
  classifieur.ajusterScaler(train.map((e) => e.x));
  const metriquesTrain = classifieur.entrainer(
    train.map((e) => ({ x: e.x, y: classesActives.indexOf(e.classe) })),
    { epochs: options.epochs ?? 400, taux: 0.8, graineMelange: graine + 2 },
  );
  const metriquesTest = classifieur.evaluer(test.map((e) => ({ x: e.x, y: classesActives.indexOf(e.classe) })));

  // PALETTES APPRISES : moyenne des 4 tons de palette des images d'entraînement.
  const palettes: Record<string, string[]> = {};
  for (const classe of classesActives) {
    const palettesClasse = train.filter((e) => e.classe === classe).map((e) => e.palette);
    if (palettesClasse.length === 0) continue;
    palettes[classe] = [0, 1, 2, 3].map((i) => {
      const rgbs = palettesClasse.map((p) => hexVersRgb(p[i]!));
      const r = rgbs.reduce((a, v) => a + v[0], 0) / rgbs.length;
      const g = rgbs.reduce((a, v) => a + v[1], 0) / rgbs.length;
      const b = rgbs.reduce((a, v) => a + v[2], 0) / rgbs.length;
      return rgbVersHex(r, g, b);
    });
  }

  const metriquesFinales: MetriquesClassifieur = { ...metriquesTest, historiquePerte: metriquesTrain.historiquePerte };
  const modele = classifieur.serialiser(options.nom, options.source, metriquesFinales);
  return {
    modele,
    palettes,
    exactitude: metriquesTest.exactitude,
    echantillons: { train: train.length, test: test.length },
  };
}

/** Persiste le modèle JSON (modeles/<nom>.json) + le fichier TS de palettes. */
export function persisterModeleImage(
  resultat: ResultatEntrainementImage,
  dossierModeles: string,
): { cheminModele: string; cheminPalettes: string | null } {
  mkdirSync(dossierModeles, { recursive: true });
  const cheminModele = join(dossierModeles, `${resultat.modele.nom}.json`);
  writeFileSync(cheminModele, JSON.stringify(resultat.modele, null, 1));
  let cheminPalettes: string | null = null;
  if (Object.keys(resultat.palettes).length > 0) {
    cheminPalettes = join(dossierModeles, `palettes-${resultat.modele.nom}.gen.ts`);
    const corps = Object.entries(resultat.palettes)
      .map(([classe, tons]) => `  "${classe}": ${JSON.stringify(tons)}`)
      .join(",\n");
    writeFileSync(
      cheminPalettes,
      `/** GÉNÉRÉ par l'entraînement gen3 (${resultat.modele.entraineLe}) depuis ${resultat.modele.source} —\n`
      + ` *  palettes photo RÉELLES par classe (tons moyens des photographies).\n`
      + ` *  Exactitude du classifieur associé : ${(resultat.exactitude * 100).toFixed(1)} % sur ${resultat.echantillons.test} images test.\n`
      + ` *  Fichier généré — ne pas éditer à la main ; régénérer par l'entraînement. */\n`
      + `export const PALETTES_${resultat.modele.nom.toUpperCase().replace(/[^A-Z0-9]/g, "_")}: Record<string, readonly [string, string, string, string]> = {\n${corps}\n} as const;\n`
      + `export const EXACTITUDE_${resultat.modele.nom.toUpperCase().replace(/[^A-Z0-9]/g, "_")} = ${resultat.exactitude.toFixed(4)};\n`,
    );
  }
  return { cheminModele, cheminPalettes };
}
