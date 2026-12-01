import "server-only";

/**
 * GEN3 RUNTIME — REGISTRE DES MODÈLES (plan Phase 1 P0, §10).
 *
 * Poids PERSISTANTS et VERSIONNÉS : chaque modèle enregistré porte une
 * empreinte cryptographique SHA-256 de ses poids, sa taille, son nombre
 * de paramètres, sa provenance. La vérification d'intégrité bloque le
 * chargement d'un poids altéré (§8 — vérification des empreintes).
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Modalite } from "./generation-contracts";

export const CHEMIN_REGISTRE = `${process.cwd()}/var/gen3ia-modeles/registre.json`;

export interface ModeleEnregistre {
  readonly id: string;
  readonly modality: Modalite | "latent" | "tokenizer";
  readonly version: string;
  /** Empreinte SHA-256 des poids (hex). */
  readonly empreinte: string;
  readonly tailleOctets: number;
  readonly nombreParametres: number;
  readonly creeLe: string;
  /** Provenance des poids : « gen3-entraine » (in-repo) ou « gen3-initialise ». */
  readonly provenance: string;
  /** Chemin relatif du fichier de poids sous var/gen3ia-modeles/. */
  readonly fichier: string;
  /** Métriques d'évaluation à l'enregistrement (mesurées). */
  readonly metriques?: Record<string, number>;
}

/** Sérialisation des poids d'un modèle (tenseurs → JSON portable). */
export interface PoidsModele {
  readonly format: "gen3-weights-1";
  readonly tenseurs: Record<string, { shape: [number, number]; data: number[] }>;
}

async function ecrireAtomique(chemin: string, donnees: string): Promise<void> {
  await mkdir(dirname(chemin), { recursive: true });
  const tmp = `${chemin}.tmp`;
  await writeFile(tmp, donnees, "utf8");
  await rename(tmp, chemin);
}

export class RegistreModeles {
  constructor(
    private readonly cheminRegistre: string = CHEMIN_REGISTRE,
    private readonly repertoirePoids: string = `${process.cwd()}/var/gen3ia-modeles`,
  ) {}

  async lister(): Promise<readonly ModeleEnregistre[]> {
    try {
      return JSON.parse(await readFile(this.cheminRegistre, "utf8")) as ModeleEnregistre[];
    } catch {
      return [];
    }
  }

  async dernier(id: string): Promise<ModeleEnregistre | null> {
    const tous = (await this.lister()).filter((m) => m.id === id);
    return tous[tous.length - 1] ?? null;
  }

  /** Empreinte déterministe d'un jeu de poids (SHA-256 de la sérialisation). */
  static empreintePoids(poids: PoidsModele): string {
    return createHash("sha256").update(JSON.stringify(poids.tenseurs)).digest("hex");
  }

  static nombreParametres(poids: PoidsModele): number {
    return Object.values(poids.tenseurs).reduce((s, t) => s + t.data.length, 0);
  }

  /** Enregistre un modèle : poids persistés + entrée signée au registre. */
  async enregistrer(params: {
    id: string;
    modality: ModeleEnregistre["modality"];
    version: string;
    poids: PoidsModele;
    provenance: string;
    metriques?: Record<string, number>;
  }): Promise<ModeleEnregistre> {
    const empreinte = RegistreModeles.empreintePoids(params.poids);
    const fichier = `${params.id}@${params.version}.json`;
    const chemin = `${this.repertoirePoids}/${fichier}`;
    await ecrireAtomique(chemin, JSON.stringify(params.poids));
    const entree: ModeleEnregistre = {
      id: params.id,
      modality: params.modality,
      version: params.version,
      empreinte,
      tailleOctets: (await readFile(chemin)).byteLength,
      nombreParametres: RegistreModeles.nombreParametres(params.poids),
      creeLe: new Date().toISOString(),
      provenance: params.provenance,
      fichier,
      metriques: params.metriques,
    };
    const tous = (await this.lister()).filter((m) => !(m.id === params.id && m.version === params.version));
    tous.push(entree);
    await ecrireAtomique(this.cheminRegistre, JSON.stringify(tous, null, 2));
    return entree;
  }

  /** Charge les poids d'une entrée en VÉRIFIANT l'empreinte (§8). */
  async charger<T extends PoidsModele = PoidsModele>(entree: ModeleEnregistre): Promise<T> {
    const brut = await readFile(`${this.repertoirePoids}/${entree.fichier}`, "utf8");
    const poids = JSON.parse(brut) as T;
    const empreinte = RegistreModeles.empreintePoids(poids);
    if (empreinte !== entree.empreinte) {
      throw new Error(`empreinte des poids invalide pour ${entree.id}@${entree.version} (poids altéré ou corrompu)`);
    }
    return poids;
  }

  /** Restaurations utilitaires depuis la sérialisation. */
  static restaurerTenseurs(poids: PoidsModele, vises: Record<string, { data: Float64Array }>): void {
    for (const [nom, t] of Object.entries(poids.tenseurs)) {
      const cible = vises[nom];
      if (!cible) continue;
      cible.data.set(t.data);
    }
  }
}
