import "server-only";

/**
 * CONNEXION COGNITIVE — PERSISTANCE (Phases 4-5).
 *
 * Store fichier atomique (motif var/ du dépôt) : comptes (règle CHIFFRÉE,
 * tolérance, compteur C, verrouillage, hash du code de secours), graines
 * de défi (usage unique — anti-rejeu) et enrôlements en cours.
 * Interface prête pour un futur backend (R2/Firestore) sans changer les
 * appelants.
 */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { CompteCognitif, EtatDefi } from "./defi";
import { TTL_DEFI_MS } from "./defi";
import type { RegleChiffree } from "./regle";

export const CHEMIN_COMPTES = `${process.cwd()}/var/connexion-cognitive/comptes.json`;
export const CHEMIN_DEFIS = `${process.cwd()}/var/connexion-cognitive/defis.json`;
export const CHEMIN_ENROLEMENTS = `${process.cwd()}/var/connexion-cognitive/enrolements.json`;

/** TTL d'un enrôlement en cours (10 min). */
export const TTL_ENROLEMENT_MS = 600_000;

/** Enrôlement en cours : règle déjà chiffrée, scènes d'entraînement, calibration. */
export interface EnrolementEnCours {
  readonly id: string;
  readonly etiquete: string;
  readonly regleChiffree: RegleChiffree;
  readonly positionLeurre: CompteCognitif["positionLeurre"];
  readonly codeSecoursHash: string;
  readonly grainesScenes: readonly string[];
  readonly reussies: number;
  readonly dureesAppuiMs: readonly number[];
  readonly creeLe: number;
}

/** Écriture atomique (tmp + rename) — pas d'état corrompu après crash. */
async function ecrireAtomique(chemin: string, donnees: string): Promise<void> {
  await mkdir(dirname(chemin), { recursive: true });
  const tmp = `${chemin}.tmp`;
  await writeFile(tmp, donnees, "utf8");
  await rename(tmp, chemin);
}

async function lireJson<T>(chemin: string, defaut: T): Promise<T> {
  try {
    return JSON.parse(await readFile(chemin, "utf8")) as T;
  } catch {
    return defaut;
  }
}

export interface GrainEnCours {
  readonly seed: string;
  readonly compteId: string;
  readonly defi: EtatDefi;
  readonly creeLe: number;
}

export class StoreConnexionCognitive {
  constructor(
    private readonly cheminComptes: string = CHEMIN_COMPTES,
    private readonly cheminDefis: string = CHEMIN_DEFIS,
    private readonly cheminEnrolements: string = CHEMIN_ENROLEMENTS,
  ) {}

  /* --------------------------- Comptes --------------------------- */

  async listerComptes(): Promise<readonly CompteCognitif[]> {
    return lireJson<CompteCognitif[]>(this.cheminComptes, []);
  }

  async compteParId(id: string): Promise<CompteCognitif | null> {
    return (await this.listerComptes()).find((c) => c.id === id) ?? null;
  }

  async enregistrerCompte(compte: CompteCognitif): Promise<void> {
    const comptes = [...(await this.listerComptes()).filter((c) => c.id !== compte.id), compte];
    await ecrireAtomique(this.cheminComptes, JSON.stringify(comptes, null, 2));
  }

  async creerCompteId(): Promise<string> {
    return `cog-${randomUUID().slice(0, 12)}`;
  }

  /* --------------------------- Défis (graines à usage unique) --------------------------- */

  async enregistrerDefi(defi: EtatDefi): Promise<void> {
    const defis = (await lireJson<GrainEnCours[]>(this.cheminDefis, [])).filter((d) => Date.now() - d.creeLe <= TTL_DEFI_MS);
    defis.push({ seed: defi.seed, compteId: defi.compteId, defi, creeLe: defi.creeLe });
    await ecrireAtomique(this.cheminDefis, JSON.stringify(defis));
  }

  /** Récupère le défi ET LE SUPPRIME (usage unique — anti-rejeu). */
  async consommerDefi(seed: string): Promise<EtatDefi | null> {
    const defis = await lireJson<GrainEnCours[]>(this.cheminDefis, []);
    const trouve = defis.find((d) => d.seed === seed);
    await ecrireAtomique(this.cheminDefis, JSON.stringify(defis.filter((d) => d.seed !== seed)));
    if (!trouve) return null;
    if (Date.now() - trouve.creeLe > TTL_DEFI_MS) return null;
    return trouve.defi;
  }

  /** Purge des graines expirées (hygiène, appelé à chaque création). */
  async purgerExpirees(): Promise<number> {
    const defis = await lireJson<GrainEnCours[]>(this.cheminDefis, []);
    const vivantes = defis.filter((d) => Date.now() - d.creeLe <= TTL_DEFI_MS);
    if (vivantes.length !== defis.length) {
      await ecrireAtomique(this.cheminDefis, JSON.stringify(vivantes));
    }
    return defis.length - vivantes.length;
  }

  /* --------------------------- Enrôlements en cours --------------------------- */

  async enrolementParId(id: string): Promise<EnrolementEnCours | null> {
    const tous = await lireJson<EnrolementEnCours[]>(this.cheminEnrolements, []);
    const trouve = tous.find((e) => e.id === id && Date.now() - e.creeLe <= TTL_ENROLEMENT_MS);
    return trouve ?? null;
  }

  async enregistrerEnrolement(enrolement: EnrolementEnCours): Promise<void> {
    const tous = (await lireJson<EnrolementEnCours[]>(this.cheminEnrolements, [])).filter(
      (e) => e.id !== enrolement.id && Date.now() - e.creeLe <= TTL_ENROLEMENT_MS,
    );
    tous.push(enrolement);
    await ecrireAtomique(this.cheminEnrolements, JSON.stringify(tous));
  }

  async supprimerEnrolement(id: string): Promise<void> {
    const tous = (await lireJson<EnrolementEnCours[]>(this.cheminEnrolements, [])).filter((e) => e.id !== id);
    await ecrireAtomique(this.cheminEnrolements, JSON.stringify(tous));
  }
}

/** Instance de processus (les données vivent dans var/, pas en mémoire). */
let instance: StoreConnexionCognitive | null = null;

export function storeConnexionCognitive(): StoreConnexionCognitive {
  if (!instance) instance = new StoreConnexionCognitive();
  return instance;
}
