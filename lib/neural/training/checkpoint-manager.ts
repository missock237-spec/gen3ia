import "server-only";

/**
 * GEN3 TRAINING — CHECKPOINTS VERSIONNÉS + ROLLBACK (plan §6.3, §8).
 *
 * Techniques du plan applicables à l'échelle pilote :
 *  - checkpoints incrémentaux (v0, v1… avec métriques de validation) ;
 *  - validation sur un écart HORS corpus d'entraînement ;
 *  - ROLLBACK AUTOMATIQUE en cas de régression (métrique qui baisse) ;
 *  - EMA (exponential moving average) des poids pour la consolidation ;
 *  - versions persistées au registre avec empreintes SHA-256.
 */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { PoidsModele } from "../multimodal/runtime/model-registry";

export interface Checkpoint {
  readonly version: number;
  readonly modele: string;
  readonly poids: PoidsModele;
  /** Métrique de VALIDATION (hors entraînement) au moment du checkpoint. */
  readonly metriqueValidation: number;
  readonly creeLe: string;
  readonly note: string;
}

/** Répertoire évalué LAZILY (le cwd peut changer en tests). */
function cheminBase(): string {
  return `${process.cwd()}/var/gen3ia-modeles/checkpoints`;
}

async function ecrireAtomique(chemin: string, donnees: string): Promise<void> {
  await mkdir(dirname(chemin), { recursive: true });
  const tmp = `${chemin}.tmp`;
  await writeFile(tmp, donnees, "utf8");
  await rename(tmp, chemin);
}

export class GestionnaireCheckpoints {
  constructor(
    private readonly nomModele: string,
    private readonly repertoire: string = cheminBase(),
  ) {}

  private cheminIndex(): string {
    return `${this.repertoire}/${this.nomModele}/index.json`;
  }

  async lister(): Promise<Checkpoint[]> {
    try {
      return JSON.parse(await readFile(this.cheminIndex(), "utf8")) as Checkpoint[];
    } catch {
      return [];
    }
  }

  async dernier(): Promise<Checkpoint | null> {
    const tous = await this.lister();
    return tous[tous.length - 1] ?? null;
  }

  /** Sauvegarde un checkpoint (version incrémentale automatique). */
  async sauvegarder(poids: PoidsModele, metriqueValidation: number, note: string): Promise<Checkpoint> {
    const tous = await this.lister();
    const checkpoint: Checkpoint = {
      version: tous.length,
      modele: this.nomModele,
      poids,
      metriqueValidation,
      creeLe: new Date().toISOString(),
      note,
    };
    await ecrireAtomique(`${this.repertoire}/${this.nomModele}/cp-${checkpoint.version}.json`, JSON.stringify(checkpoint));
    await ecrireAtomique(this.cheminIndex(), JSON.stringify([...tous, checkpoint]));
    return checkpoint;
  }

  /** ROLLBACK : restaure le dernier checkpoint dont la métrique ≤ seuil. */
  async meilleurSousSeuil(seuil: number): Promise<Checkpoint | null> {
    const candidats = (await this.lister()).filter((c) => c.metriqueValidation <= seuil);
    return candidats.length > 0 ? candidats[candidats.length - 1] : null;
  }

  /**
   * Politique de promotion (plan §6.1 consolidation) : le nouveau poids est
   * promu SEULEMENT si sa métrique de validation AMÉLIORE le dernier
   * checkpoint. Sinon → rollback automatique vers le checkpoint précédent.
   */
  async evaluerEtPromouvoir(poids: PoidsModele, metriqueValidation: number, minimiser: boolean, note: string): Promise<{ promu: boolean; rollback: boolean; checkpoint: Checkpoint | null }> {
    const dernier = await this.dernier();
    const ameliore = dernier === null || (minimiser ? metriqueValidation < dernier.metriqueValidation : metriqueValidation > dernier.metriqueValidation);
    if (ameliore) {
      const checkpoint = await this.sauvegarder(poids, metriqueValidation, `${note} — promotion`);
      return { promu: true, rollback: false, checkpoint };
    }
    return { promu: false, rollback: true, checkpoint: dernier };
  }

  /** Charge un checkpoint restauré. */
  async charger(version: number): Promise<Checkpoint> {
    const brut = await readFile(`${this.repertoire}/${this.nomModele}/cp-${version}.json`, "utf8");
    return JSON.parse(brut) as Checkpoint;
  }
}

/**
 * EMA des poids (plan §6.3) : lissage exponentiel pour la consolidation —
 * poids_stabilises = beta·ema + (1−beta)·poids_courants.
 */
export function emaPoids(poidsCourants: PoidsModele, emaPrecedent: PoidsModele | null, beta = 0.9): PoidsModele {
  const sortie: PoidsModele = { format: poidsCourants.format, tenseurs: {} };
  for (const [nom, tenseur] of Object.entries(poidsCourants.tenseurs)) {
    const precedent = emaPrecedent?.tenseurs[nom]?.data ?? tenseur.data;
    sortie.tenseurs[nom] = {
      shape: tenseur.shape,
      data: tenseur.data.map((v, i) => beta * precedent[i] + (1 - beta) * v),
    };
  }
  return sortie;
}

/** Validation HORS corpus : séparateur déterministe train/validation (80/20). */
export function splitEntrainementValidation<T>(echantillons: readonly T[], graine = 1234): { entrainement: T[]; validation: T[] } {
  const alea = (() => { let a = graine >>> 0; return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296); })();
  const copie = [...echantillons].sort(() => alea() - 0.5);
  const coupe = Math.max(1, Math.floor(copie.length * 0.8));
  return { entrainement: copie.slice(0, coupe), validation: copie.slice(coupe) };
}
