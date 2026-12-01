import "server-only";

/**
 * UTILITAIRES LOCAUX DE FICHIERS D'ENTRAÎNEMENT (ex-hub, réseau retiré).
 *
 * Le projet ne se connecte PLUS à aucun service externe : ces helpers ne
 * font que VALIDER et PARSER des fichiers fournis localement (upload
 * utilisateur ou corpus interne généré). Les connecteurs réseau
 * (Hugging Face, Kaggle) ont été SUPPRIMÉS du projet.
 */

import { z } from "zod";

/** Le seul « fournisseur » restant : la collecte locale interne. */
export const HUB_PROVIDERS = ["local"] as const;
export type HubProvider = (typeof HUB_PROVIDERS)[number];

export type HubErrorKind =
  | "ref_invalide"
  | "requete_invalide"
  | "fichier_invalide"
  | "reseau_refuse";

export class HubError extends Error {
  readonly kind: HubErrorKind;
  constructor(kind: HubErrorKind, message: string) {
    super(message);
    this.name = "HubError";
    this.kind = kind;
  }
}

/** Statut HTTP honnête pour une erreur de collecte. */
export function hubErrorStatus(error: unknown): number {
  if (error instanceof HubError) {
    switch (error.kind) {
      case "reseau_refuse": return 410; // service externe retiré du projet
      case "ref_invalide":
      case "requete_invalide":
      case "fichier_invalide": return 400;
    }
  }
  return 400;
}

export function assertHubFileName(name: string): string {
  const nom = name.trim();
  if (!nom || nom.length > 200 || nom.includes("..") || nom.includes("/")) {
    throw new HubError("fichier_invalide", `nom de fichier invalide : ${name}`);
  }
  return nom;
}

export const HUB_DATASET_FILE_RE = /\.(csv|json|jsonl|txt|parquet)(\.gz)?$/i;

export const hubFileSchema = z.object({
  name: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  downloadable: z.boolean(),
});
export type HubFile = z.infer<typeof hubFileSchema>;

/* --------------------------- Parsing CSV local --------------------------- */

export function parseCsvLine(line: string, delimiter: string): string[] {
  const sortie: string[] = [];
  let champ = "";
  let entreGuillemets = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (entreGuillemets) {
      if (c === '"') {
        if (line[i + 1] === '"') { champ += '"'; i += 1; }
        else entreGuillemets = false;
      } else champ += c;
    } else if (c === '"') entreGuillemets = true;
    else if (c === delimiter) { sortie.push(champ); champ = ""; }
    else champ += c;
  }
  sortie.push(champ);
  return sortie;
}

export interface CsvPreview {
  delimiter: string;
  headers: string[];
  rows: string[][];
  totalRows: number;
}

export function parseCsvPreview(text: string, maxRows = 10, maxCols = 20): CsvPreview {
  const lignes = text.split(/\r?\n/).filter((l) => l.length > 0);
  if (lignes.length === 0) throw new HubError("fichier_invalide", "fichier CSV vide");
  const premiere = lignes[0];
  const delimiter = (premiere.match(/;/g)?.length ?? 0) > (premiere.match(/,/g)?.length ?? 0) ? ";" : ",";
  const headers = parseCsvLine(premiere, delimiter).slice(0, maxCols);
  const rows: string[][] = [];
  for (const ligne of lignes.slice(1, 1 + maxRows * 4)) {
    rows.push(parseCsvLine(ligne, delimiter).slice(0, maxCols));
    if (rows.length >= maxRows) break;
  }
  return { delimiter, headers, rows, totalRows: Math.max(0, lignes.length - 1) };
}

export function csvPreviewToRows(preview: CsvPreview): Array<Record<string, unknown>> {
  return preview.rows.map((row) => {
    const objet: Record<string, unknown> = {};
    preview.headers.forEach((h, i) => { objet[h] = row[i]; });
    return objet;
  });
}

export function truncatePreviewRows(
  rows: Array<Record<string, unknown>>,
  maxRows: number,
): Array<Record<string, unknown>> {
  return rows.slice(0, Math.max(0, maxRows));
}

export interface HubImportCaps {
  /** Alias acceptés : maxFileBytes (historique) ou perFileBytes (ingesteur). */
  maxFileBytes?: number;
  perFileBytes?: number;
  maxTotalBytes?: number;
  totalBytes?: number;
  maxFiles: number;
}

export interface HubFileSelection {
  selected: Array<{ name: string; sizeBytes: number; downloadable: boolean }>;
  totalBytes: number;
  skipped: Array<{ name: string; reason: string }>;
}

/** Sélection déterministe des fichiers ingérables (plafonds respectés).
 *  Le 3e argument (filtre de noms explicite) est accepté pour compatibilité. */
type FichierIngestible = { name: string; sizeBytes: number; downloadable: boolean };

export function selectFilesForImport(
  detail: readonly FichierIngestible[] | { files: readonly FichierIngestible[] },
  caps: HubImportCaps,
  filtreNoms?: readonly string[],
): HubFileSelection {
  const liste: readonly FichierIngestible[] = "files" in detail ? detail.files : detail;
  const filtre = filtreNoms ? new Set(filtreNoms.map((n) => n.toLowerCase())) : null;
  const eligibles = liste
    .filter((f: FichierIngestible) => (filtre === null || filtre.has(f.name.toLowerCase())) && HUB_DATASET_FILE_RE.test(f.name) && f.downloadable)
    .sort((a: FichierIngestible, b: FichierIngestible) => a.name.localeCompare(b.name));
  const selected: HubFileSelection["selected"] = [];
  const skipped: HubFileSelection["skipped"] = [];
  let totalBytes = 0;
  const parFichier = caps.perFileBytes ?? caps.maxFileBytes ?? Number.POSITIVE_INFINITY;
  const totalMax = caps.totalBytes ?? caps.maxTotalBytes ?? Number.POSITIVE_INFINITY;
  for (const f of eligibles) {
    if (selected.length >= caps.maxFiles) { skipped.push({ name: f.name, reason: "plafond de fichiers atteint" }); continue; }
    if (f.sizeBytes > parFichier) { skipped.push({ name: f.name, reason: "fichier trop volumineux" }); continue; }
    if (totalBytes + f.sizeBytes > totalMax) { skipped.push({ name: f.name, reason: "plafond d'octets atteint" }); continue; }
    selected.push(f);
    totalBytes += f.sizeBytes;
  }
  return { selected, totalBytes, skipped };
}
