import "server-only";

/**
 * COLLECTE LOCALE — point d'entrée UNIQUE (réseau supprimé du projet).
 * Les connecteurs Hugging Face / Kaggle ont été RETIRÉS : l'auto-
 * apprentissage s'appuie exclusivement sur la collecte interne
 * (lib/entrainement-auto/collecte-locale.ts) et sur les fichiers fournis
 * localement par l'utilisateur.
 */

export {
  HUB_PROVIDERS,
  HubError,
  hubErrorStatus,
  assertHubFileName,
  HUB_DATASET_FILE_RE,
  hubFileSchema,
  parseCsvLine,
  parseCsvPreview,
  csvPreviewToRows,
  truncatePreviewRows,
  selectFilesForImport,
  type HubProvider,
  type HubErrorKind,
  type HubFile,
  type CsvPreview,
  type HubImportCaps,
  type HubFileSelection,
} from "./common";
import { HUB_PROVIDERS } from "./common";

export { estFichierParquet, lignesDepuisParquet } from "./parquet";

export interface IntegrationStatus {
  provider: string;
  configured: boolean;
  label: string;
}

/** État des intégrations : la COLLECTE LOCALE seule est active. */
export function hubIntegrationStatus(): IntegrationStatus[] {
  return HUB_PROVIDERS.map((provider) => ({
    provider,
    configured: true,
    label: "collecte locale interne (aucun service externe)",
  }));
}
