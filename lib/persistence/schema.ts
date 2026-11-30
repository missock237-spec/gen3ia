/**
 * SCHÉMA DE PERSISTANCE DISTRIBUÉE — Tâche 4 du plan d'intégration.
 *
 * Chaque device héberge une PARTIE du cerveau (colonnes corticales) :
 *   · store `colonnes` : les poids synaptiques COMPRESSÉS (2-bit) des
 *     colonnes hébergées localement (versionnés — la version porte le
 *     delta sync) ;
 *   · store `episodes` : mémoire épisodique locale (replay hippocampique) ;
 *   · store `metadata` : version du schéma, horodatage, hash de
 *     synchronisation (racine de Merkle — voir sync.ts).
 *
 * Le stockage réel est IndexedDB dans le navigateur ; ici on définit les
 * TYPES et l'INTERFACE abstraite (implémentations : IndexedDB navigateur,
 * Map en mémoire pour les tests/devices virtuels).
 */

/** Noms des object stores IndexedDB (v1 du schéma). */
export const STORES = { colonnes: "colonnes", episodes: "episodes", metadata: "metadata" } as const;
export const VERSION_SCHEMA = 1;

/** Poids d'une colonne, quantifiés 2-bit (persistance) — le CALCUL reste
 *  float32 exact : la décompression (client.ts) rend des Float32Array. */
export interface ColonnePersistee {
  /** Identifiant de colonne (id du thalamus). */
  readonly id: number;
  /** Empreinte du partitionnement (traçabilité). */
  readonly empreinte: string;
  /** Version monotone de la colonne (incrémentée à chaque écriture locale). */
  readonly version: number;
  /** traceId du plan SNN qui a produit cette version. */
  readonly traceId: string;
  /** Horodatage (ms epoch) de la version. */
  readonly horodatage: number;
  /** Codes 2-bit packed (4 poids/octet) + échelle — schéma quantifier(). */
  readonly codes: Uint8Array;
  readonly echelle: number;
  readonly nbPoids: number;
}

/** Épisode de mémoire hippocampique locale (replay). */
export interface EpisodePersiste {
  readonly id: string;
  readonly traceId: string;
  readonly horodatage: number;
  /** Contenu sérialisé de l'épisode (JSON compact du contexte). */
  readonly contenu: string;
}

/** Métadonnées de synchronisation du device. */
export interface MetadataDevice {
  readonly versionSchema: number;
  readonly dernierSync: number;
  /** Racine de l'arbre de Merkle des colonnes hébergées. */
  readonly racineMerkle: string;
}

/** Interface abstraite de stockage local clé→valeur. */
export interface StockageLocal {
  put(store: string, cle: string, valeur: unknown): Promise<void>;
  get(store: string, cle: string): Promise<unknown | null>;
  delete(store: string, cle: string): Promise<void>;
  /** Toutes les clés du store (triées — déterminisme). */
  listerCles(store: string): Promise<string[]>;
  /** Toutes les valeurs du store (par clé triée). */
  listerValeurs<T>(store: string): Promise<T[]>;
}
