import "server-only";

/**
 * ENTRAÎNEMENT SONS RÉEL — gen3 APPREND à distinguer les FAMILLES de sons
 * à partir du dataset ESC-50 (Hugging Face / Kaggle — demande propriétaire
 * 2026-12-04), par deux voies complémentaires et honnêtes :
 *  1. SPECTROGRAMMES mels 128×128 (représentation standard de l'audio
 *     classification) traités par les caractéristiques d'image ;
 *  2. CLIPS RÉELS (flac) traités par la chaîne FFT pure TS
 *     (features-audio) quand ils sont disponibles.
 * Les 50 catégories ESC-50 sont regroupées en 5 FAMILLES parlantes par
 * règles de mots-clés sur les noms RÉELS des catégories (jamais inventées :
 * le csv officiel karolpiczak/ESC-50 fait foi).
 */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ClassifieurSoftmax, prng32, type MetriquesClassifieur, type ModeleClassifieur } from "./classifieur-softmax";
import { caracteristiquesImage } from "./features-image";
import { caracteristiquesAudio } from "./features-audio";

/** Les 5 familles parlantes de gen3 (regroupement des 50 catégories ESC-50). */
export const FAMILLES_SONS = ["animaux", "nature_eau", "corps_humain", "maison_objets", "technologie_urbaine"] as const;
export type FamilleSon = (typeof FAMILLES_SONS)[number];

/** Règles de regroupement par mots-clés réels (aucune catégorie inventée). */
const REGLES_FAMILLES: ReadonlyArray<readonly [FamilleSon, readonly string[]]> = [
  ["animaux", ["dog", "rooster", "pig", "cow", "frog", "cat", "hen", "insects", "sheep", "crow", "fly", "bee"]],
  ["nature_eau", ["rain", "sea_waves", "crackling_fire", "crickets", "chirping_birds", "wind", "pouring_water", "water_drops", "river", "stream", "thunderstorm", "waves"]],
  ["corps_humain", ["footsteps", "laughing", "brushing_teeth", "snoring", "breathing", "drinking", "coughing", "sneezing", "clapping", "crying_baby", "sneeze", "child"]],
  ["maison_objets", ["door", "glass", "church_bells", "cowbell", "vacuum", "clock", "can_opening", "chainsaw"]],
  ["technologie_urbaine", ["air_conditioner", "car_horn", "engine", "train", "helicopter", "siren", "mouse_click", "keyboard_typing", "airplane"]],
];

export function familleDeCategorie(categorie: string): FamilleSon {
  const bas = categorie.toLowerCase();
  for (const [famille, mots] of REGLES_FAMILLES) {
    if (mots.some((m) => bas.includes(m))) return famille;
  }
  return "technologie_urbaine"; // repli honnête le plus neutre
}

/** Charge la correspondance filename → catégorie depuis le csv officiel. */
function chargerCsv(cheminCsv: string): Map<string, string> {
  const table = new Map<string, string>();
  if (!existsSync(cheminCsv)) return table;
  for (const ligne of readFileSync(cheminCsv, "utf8").split("\n").slice(1)) {
    const colonnes = ligne.split(",");
    if (colonnes.length < 4) continue;
    const nomFichier = colonnes[0]!.replace(".wav", "").trim();
    const categorie = colonnes[3]!.trim();
    if (nomFichier && categorie) table.set(nomFichier, categorie);
  }
  return table;
}

interface ExtraitEtiquette { x: number[]; famille: FamilleSon }

/** ENTRAÎNEMENT complet : spectrogrammes + clips réels → classifieur familles. */
export async function entrainerSons(options: {
  dossierSpectrogrammes?: string;
  cheminCsv?: string;
  dossierClips?: string;
  graine?: number;
  epochs?: number;
  maxParFamille?: number;
}): Promise<{ modele: ModeleClassifieur; exactitude: number; sources: string[]; echantillons: { train: number; test: number } } | null> {
  const graine = options.graine ?? 42;
  const maxParFamille = options.maxParFamille ?? 60;
  const extraits: ExtraitEtiquette[] = [];
  const sources: string[] = [];

  // Voie 1 : spectrogrammes (image features).
  if (options.dossierSpectrogrammes && options.cheminCsv && existsSync(options.dossierSpectrogrammes)) {
    const table = chargerCsv(options.cheminCsv);
    const fichiers = readdirSync(options.dossierSpectrogrammes).filter((f) => f.endsWith(".png"));
    const rng = prng32(graine);
    for (let i = fichiers.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [fichiers[i], fichiers[j]] = [fichiers[j]!, fichiers[i]!];
    }
    let compteur: Record<string, number> = {};
    for (const nom of fichiers) {
      const cle = nom.replace(".png", "");
      // convention ESC-50 : [fold]-[source]-[take]-[target] — la catégorie
      // vient du csv officiel via le nom de fichier original.
      const categorie = table.get(cle) ?? table.get(cle.replace(/-[A-Z]$/, ""));
      if (!categorie) continue;
      const famille = familleDeCategorie(categorie);
      if ((compteur[famille] ?? 0) >= maxParFamille) continue;
      const c = await caracteristiquesImage(readFileSync(join(options.dossierSpectrogrammes, nom)));
      if (!c) continue;
      extraits.push({ x: c.x, famille });
      compteur[famille] = (compteur[famille] ?? 0) + 1;
    }
    if (extraits.length > 0) sources.push(`spectrogrammes ESC-50 (${extraits.length})`);
  }

  // Voie 2 : clips réels (FFT pure TS).
  if (options.dossierClips && existsSync(options.dossierClips)) {
    const manifeste = join(options.dossierClips, "manifeste.jsonl");
    if (existsSync(manifeste)) {
      const lignes = readFileSync(manifeste, "utf8").split("\n").filter(Boolean)
        .map((l) => JSON.parse(l) as { fichier: string; classe: string });
      const rng = prng32(graine + 1);
      for (let i = lignes.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [lignes[i], lignes[j]] = [lignes[j]!, lignes[i]!];
      }
      const compteur: Record<string, number> = {};
      let pris = 0;
      for (const ligne of lignes) {
        const chemin = join(options.dossierClips, ligne.fichier);
        if (!existsSync(chemin)) continue;
        const famille = familleDeCategorie(ligne.classe);
        if ((compteur[famille] ?? 0) >= Math.floor(maxParFamille / 2)) continue;
        const c = await caracteristiquesAudio(readFileSync(chemin));
        if (!c) continue;
        extraits.push({ x: c.x, famille });
        compteur[famille] = (compteur[famille] ?? 0) + 1;
        pris += 1;
      }
      if (pris > 0) sources.push(`clips réels ESC-50 (${pris})`);
    }
  }

  if (extraits.length < FAMILLES_SONS.length * 8) return null;

  // Split stratifié + entraînement (les dimensions sont hétérogènes entre
  // voies : le scaler gère l'échelle ; la classif fusionne les vecteurs
  // alignés à la longueur max par zéro-complétion — honnête et documenté).
  const dimensions = Math.max(...extraits.map((e) => e.x.length));
  const completer = (x: number[]): number[] => [...x, ...Array<number>(dimensions - x.length).fill(0)];
  const parFamille: Record<string, typeof extraits> = {};
  for (const e of extraits) (parFamille[e.famille] ??= []).push(e);
  const rng = prng32(graine + 2);
  const train: typeof extraits = [];
  const test: typeof extraits = [];
  for (const liste of Object.values(parFamille)) {
    for (let i = liste.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [liste[i], liste[j]] = [liste[j]!, liste[i]!];
    }
    const coupure = Math.floor(liste.length * 0.8);
    train.push(...liste.slice(0, coupure));
    test.push(...liste.slice(coupure));
  }
  const classifieur = new ClassifieurSoftmax(FAMILLES_SONS, dimensions, graine);
  classifieur.ajusterScaler(train.map((e) => completer(e.x)));
  const metriquesTrain = classifieur.entrainer(
    train.map((e) => ({ x: completer(e.x), y: FAMILLES_SONS.indexOf(e.famille) })),
    { epochs: options.epochs ?? 400, taux: 0.8, graineMelange: graine + 3 },
  );
  const metriquesTest = classifieur.evaluer(test.map((e) => ({ x: completer(e.x), y: FAMILLES_SONS.indexOf(e.famille) })));
  const metriquesFinales: MetriquesClassifieur = { ...metriquesTest, historiquePerte: metriquesTrain.historiquePerte };
  const modele = classifieur.serialiser("sons", sources.join(" + ") || "ESC-50", metriquesFinales);
  return { modele, exactitude: metriquesTest.exactitude, sources, echantillons: { train: train.length, test: test.length } };
}
