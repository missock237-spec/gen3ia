/**
 * CONTRÔLE DE PLUGINS GEN3 — audit d'activation mesurable des extensions
 * (demande propriétaire 2026-12-04 : « renforce le contrôle de plugins »).
 *
 * S'appuie sur le schéma OFFICIEL de lib/extensions/manifest.ts (ident,
 * semver, permissions `http.fetch:<domaine>` | storage.read | storage.write |
 * memory.read | memory.write | agent.invoke) et ajoute trois vérifications
 * que le schéma ne couvre pas :
 *  1. INTÉGRITÉ du code : SHA-256 du code source comparé au hash déclaré à
 *     l'activation — un plugin modifié depuis est REFUSÉ ;
 *  2. DÉRIVE DE PERMISSIONS : les permissions Effectivement présentes au
 *     runtime doivent être un sous-ensemble des permissions déclarées ;
 *  3. EXCÈS : doublons, au-delà de MAX_PERMISSIONS, http.fetch: sans domaine,
 *     wildcard *.* — chaque constat est listé, le verdict est sans appel.
 */

import { createHash } from "node:crypto";
import { EXTENSION_ID_REGEX, SEMVER_REGEX, MAX_PERMISSIONS } from "./manifest";

export const PERMISSIONS_CONNUES = [
  "storage.read", "storage.write", "memory.read", "memory.write", "agent.invoke",
] as const;

export interface ManifestePlugin {
  readonly id: string;
  readonly version: string;
  readonly permissions: readonly string[];
  readonly nom?: string;
}

export interface OptionsAuditPlugin {
  /** Code effectivement chargé (pour vérifier l'intégrité). */
  readonly codeSource?: string;
  /** Hash SHA-256 déclaré au moment de l'activation précédente. */
  readonly hashDeclare?: string;
  /** Permissions effectivement utilisées au runtime (surveillance). */
  readonly permissionsActuelles?: readonly string[];
}

export type VerdictPlugin = "ACTIVER" | "SUSPENDRE" | "REFUSER";

export interface RapportPlugin {
  readonly verdict: VerdictPlugin;
  readonly constats: readonly string[];
  readonly hashCalculé?: string;
}

/** Hash SHA-256 d'un code de plugin (intégrité vérifiable à tout moment). */
export function hashPlugin(codeSource: string): string {
  return createHash("sha256").update(codeSource, "utf8").digest("hex");
}

function permissionConforme(p: string): boolean {
  if ((PERMISSIONS_CONNUES as readonly string[]).includes(p)) return true;
  if (p.startsWith("http.fetch:")) {
    const domaine = p.slice("http.fetch:".length);
    return domaine.length > 0 && !domaine.startsWith("*") && /^[a-z0-9.-]+(:\d+)?$/.test(domaine);
  }
  return false;
}

/** Audit complet d'un plugin : verdict ACTIVER / SUSPENDRE / REFUSER + constats. */
export function auditerPlugin(manifeste: ManifestePlugin, options: OptionsAuditPlugin = {}): RapportPlugin {
  const constats: string[] = [];
  let bloquant = false;   // → REFUSER
  let suspension = false; // → SUSPENDRE

  if (!EXTENSION_ID_REGEX.test(manifeste.id)) {
    bloquant = true;
    constats.push(`✗ identifiant d'extension invalide (« ${manifeste.id} ») : minuscules/chiffres/tirets, 3-64 caractères`);
  }
  if (!SEMVER_REGEX.test(manifeste.version)) {
    bloquant = true;
    constats.push(`✗ version non sémantique (« ${manifeste.version} ») : format attendu M.majeure.mineure.patch`);
  }
  if (manifeste.permissions.length > MAX_PERMISSIONS) {
    bloquant = true;
    constats.push(`✗ ${manifeste.permissions.length} permissions déclarées > maximum ${MAX_PERMISSIONS}`);
  }
  const vues = new Set<string>();
  for (const p of manifeste.permissions) {
    if (vues.has(p)) {
      constats.push(`✗ permission dupliquée « ${p} »`);
      bloquant = true;
    }
    vues.add(p);
    if (!permissionConforme(p)) {
      bloquant = true;
      constats.push(`✗ permission inconnue ou malformée « ${p} » — registre officiel : ${PERMISSIONS_CONNUES.join(", ")} ou http.fetch:<domaine>`);
    }
  }

  // INTÉGRITÉ — le code chargé doit être EXACTEMENT celui qui a été audité.
  let hashCalculé: string | undefined;
  if (options.codeSource !== undefined) {
    hashCalculé = hashPlugin(options.codeSource);
    if (options.hashDeclare !== undefined && hashCalculé !== options.hashDeclare) {
      bloquant = true;
      constats.push(`✗ INTÉGRITÉ ROMPUE : le code chargé (sha256 ${hashCalculé.slice(0, 12)}…) diffère du hash audité (${options.hashDeclare.slice(0, 12)}…) — mise à jour non auditée`);
    } else if (options.hashDeclare === undefined) {
      constats.push(`ℹ️ premier audit : hash d'intégrité enregistré (${hashCalculé.slice(0, 12)}…)`);
    } else {
      constats.push(`✓ intégrité confirmée (sha256 ${hashCalculé.slice(0, 12)}…)`);
    }
  }

  // DÉRIVE — les permissions utilisées au runtime ⊆ permissions déclarées.
  if (options.permissionsActuelles !== undefined) {
    for (const p of options.permissionsActuelles) {
      if (!manifeste.permissions.includes(p)) {
        suspension = true;
        constats.push(`✗ DÉRIVE de permissions : « ${p} » utilisée au runtime sans être déclarée`);
      }
    }
    if (suspension === false && options.permissionsActuelles.length > 0) {
      constats.push(`✓ aucune dérive : ${options.permissionsActuelles.length} permission(s) runtime conformes aux déclarations`);
    }
  }

  if (constats.length === 0) constats.push("✓ manifeste conforme (ident, version, permissions) — aucun constat négatif");
  const verdict: VerdictPlugin = bloquant ? "REFUSER" : suspension ? "SUSPENDRE" : "ACTIVER";
  return { verdict, constats, hashCalculé };
}
