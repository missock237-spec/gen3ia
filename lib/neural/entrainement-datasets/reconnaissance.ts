import "server-only";

/**
 * RECONNAISSANCE GEN3 — « faire la distinction entre chaque chose » en
 * production (demande propriétaire 2026-12-04). Les classifieurs entraînés
 * sur datasets réels (Kaggle Intel scènes, CIFAR-10 objets, ESC-50 sons)
 * sont chargés depuis modeles/*.json et consultés par les pipelines
 * multimodaux :
 *   - reconnaitreImage(buffer) → scène + objet reconnus avec confiance ;
 *   - reconnaitreSon(buffer)   → famille sonore reconnue.
 * HONNÊTETÉ : modèles linéaires entraînés sur caractéristiques artisanales —
 * la confiance rapportée est celle du softmax, jamais gonflée. FAIL-SOFT :
 * sans modèle entraîné ou sur entrée illisible → null (jamais d'échec).
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ClassifieurSoftmax, type ModeleClassifieur } from "./classifieur-softmax";

function charger(nom: string, dossierModeles: string): ClassifieurSoftmax | null {
  const chemin = join(dossierModeles, `${nom}.json`);
  if (!existsSync(chemin)) return null;
  try {
    return ClassifieurSoftmax.charger(JSON.parse(readFileSync(chemin, "utf8")) as ModeleClassifieur);
  } catch {
    return null;
  }
}

export interface ReconnaissanceImage {
  scene: { classe: string; confiance: number } | null;
  objet: { classe: string; confiance: number } | null;
}

/** Reconnaissance d'une IMAGE : PRIORITÉ aux modèles GPU Colab (ONNX,
 *  entraînement grande échelle — reconnaissance-onnx.ts) puis repli sur les
 *  classifieurs CPU gen3 ; les deux niveaux sont honnêtes et fail-soft. */
export async function reconnaitreImage(
  buffer: Buffer,
  dossierModeles = join(process.cwd(), "lib/neural/entrainement-datasets/modeles"),
): Promise<ReconnaissanceImage> {
  const resultat: ReconnaissanceImage = { scene: null, objet: null };
  try {
    // Niveau GPU (ONNX) si les modèles Colab sont présents dans le dépôt.
    const onnx = await import("./reconnaissance-onnx");
    for (const [cle, nomModele] of [["scene", "scenes"], ["objet", "objets"]] as const) {
      const p = await onnx.reconnaitreImageOnnx(buffer, nomModele);
      if (p) resultat[cle] = { classe: p.classe, confiance: p.confiance };
    }
    if (resultat.scene && resultat.objet) return resultat;
    // Repli CPU (classifieur softmax gen3 entraîné sur datasets réels).
    const { caracteristiquesImage } = await import("./features-image");
    const c = await caracteristiquesImage(buffer);
    if (!c) return resultat;
    if (!resultat.scene) {
      const scenes = charger("scenes", dossierModeles);
      if (scenes) {
        const p = scenes.predire(c.x);
        resultat.scene = { classe: p.classe, confiance: Math.round(p.confiance * 1000) / 1000 };
      }
    }
    if (!resultat.objet) {
      const objets = charger("objets", dossierModeles);
      if (objets) {
        const p = objets.predire(c.x);
        resultat.objet = { classe: p.classe, confiance: Math.round(p.confiance * 1000) / 1000 };
      }
    }
  } catch { /* fail-soft */ }
  return resultat;
}

export interface ReconnaissanceSon {
  famille: { classe: string; confiance: number } | null;
  /** Langue parlée reconnue (modèle GPU FLEURS 18 langues — bonus voix gen3). */
  langue?: { classe: string; confiance: number } | null;
}

/** Reconnaissance d'un SON : priorité ONNX GPU (familles ESC-50 + langue
 *  FLEURS), repli sur le classifieur CPU gen3 par FFT. */
export async function reconnaitreSon(
  buffer: Buffer,
  dossierModeles = join(process.cwd(), "lib/neural/entrainement-datasets/modeles"),
): Promise<ReconnaissanceSon> {
  const resultat: ReconnaissanceSon = { famille: null, langue: null };
  try {
    // Niveau GPU : familles de sons + langue parlée (modèles Colab si présents).
    const onnx = await import("./reconnaissance-onnx");
    const familleOnnx = await onnx.reconnaitreAudioOnnx(buffer, "sons-familles");
    if (familleOnnx) resultat.famille = { classe: familleOnnx.classe, confiance: familleOnnx.confiance };
    const langueOnnx = await onnx.reconnaitreAudioOnnx(buffer, "langues");
    if (langueOnnx) resultat.langue = { classe: langueOnnx.classe, confiance: langueOnnx.confiance };
    if (resultat.famille) return resultat;
    // Repli CPU (classifieur softmax gen3 par FFT pure TS).
    const sons = charger("sons", dossierModeles);
    if (!sons) return resultat;
    const { caracteristiquesAudio } = await import("./features-audio");
    const c = await caracteristiquesAudio(buffer);
    if (!c) return resultat;
    // Zéro-complétion si le modèle a été entraîné sur vecteurs plus longs
    // (fusion spectrogrammes + clips — même convention que l'entraînement).
    const x = [...c.x, ...Array<number>(Math.max(0, sons.dimensions - c.x.length)).fill(0)];
    const p = sons.predire(x);
    resultat.famille = { classe: p.classe, confiance: Math.round(p.confiance * 1000) / 1000 };
  } catch { /* fail-soft */ }
  return resultat;
}
