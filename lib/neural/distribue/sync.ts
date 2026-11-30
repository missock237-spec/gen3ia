/**
 * SYNCHRONISATION PARTIELLE DISTRIBUÉE — Tâche 4 du plan d'intégration.
 *
 * Les devices n'échangent QUE ce qui a changé (delta sync par version de
 * colonne), détectent les divergences par ARBRE DE MERKLE (hash SHA-256
 * des feuilles colonne:version:traceId → racine), résolvent les conflits
 * par traceId le plus récent (majoritaire si quorum disponible) — chaque
 * décision est TRACÉE.
 *
 * Cycle : périodique (5 min) ou après un replay hippocampique.
 * Module PUR : les transports réels (noeud-agents P2P fiable) délivrent
 * les delta ; ici on modélise l'échange par appels directs.
 */
import { createHash } from "node:crypto";
import type { ColonnePersistee, StockageLocal } from "@/lib/persistence/schema";
import { STORES } from "@/lib/persistence/schema";

/** Hash SHA-256 hexadécimal (Merkle). */
export function sha256(texte: string): string {
  return createHash("sha256").update(texte, "utf8").digest("hex");
}

/** Feuille de Merkle d'une colonne : hash(version, traceId, codes). */
function feuilleColonne(c: ColonnePersistee): string {
  return sha256(`${c.id}|${c.version}|${c.traceId}|${Buffer.from(c.codes).toString("base64")}`);
}

/** RACINE DE MERKLE des colonnes du device (stockage trié par clé —
 *  déterministe). Divergence de devices ⇔ racines différentes. */
export async function racineMerkle(stockage: StockageLocal): Promise<string> {
  const colonnes = (await stockage.listerValeurs<ColonnePersistee>(STORES.colonnes)).sort((a, b) => a.id - b.id);
  let niveau = colonnes.map(feuilleColonne);
  if (niveau.length === 0) return sha256("vide");
  while (niveau.length > 1) {
    const suivant: string[] = [];
    for (let i = 0; i < niveau.length; i += 2) {
      suivant.push(sha256(niveau[i] + (niveau[i + 1] ?? niveau[i])));
    }
    niveau = suivant;
  }
  return niveau[0];
}

/** TraceId « plus récent » : traceId de la forme `t<epoch>-<sel>` — la
 *  comparaison est lexicographique sur l'epoch puis le sel. */
function traceIdPlusRecent(a: string, b: string): boolean {
  const epoch = (t: string): number => Number(t.slice(1).split("-")[0]) || 0;
  if (epoch(a) !== epoch(b)) return epoch(a) > epoch(b);
  return a > b; // départage lexicographique — ORDRE TOTAL → convergence déterministe
}

export interface DecisionConflit {
  readonly colonneId: number;
  readonly traceIdRetenu: string;
  readonly traceIdsPerdus: readonly string[];
  readonly mode: "traceId-recent" | "quorum";
}

export interface DeltaSync {
  /** Colonnes dont la version > la version connue par le récepteur. */
  readonly colonnes: readonly ColonnePersistee[];
}

/** Delta d'un device : les colonnes modifiées depuis les versions connues. */
export async function deltaDepuis(stockage: StockageLocal, versionsConnues: ReadonlyMap<number, number>): Promise<DeltaSync> {
  const toutes = await stockage.listerValeurs<ColonnePersistee>(STORES.colonnes);
  const colonnes = toutes.filter((c) => (versionsConnues.get(c.id) ?? 0) < c.version);
  return { colonnes };
}

/** Applique un delta entrant : n'écrit QUE si la version entrante est
 *  STRICTEMENT plus grande (anti-retour-arrière) ou si conflit résolu.
 *  Retourne les décisions de conflit tracées. */
export async function appliquerDelta(stockage: StockageLocal, delta: DeltaSync, maintenantTraceId: string): Promise<DecisionConflit[]> {
  const decisions: DecisionConflit[] = [];
  for (const entrante of delta.colonnes) {
    const locale = (await stockage.get(STORES.colonnes, `col-${entrante.id}`)) as ColonnePersistee | null;
    if (!locale) {
      await stockage.put(STORES.colonnes, `col-${entrante.id}`, entrante);
      continue;
    }
    if (entrante.version > locale.version) {
      await stockage.put(STORES.colonnes, `col-${entrante.id}`, entrante);
      continue;
    }
    if (entrante.version === locale.version && entrante.traceId !== locale.traceId) {
      // CONFLIT : même version, contenus divergents → traceId le plus récent.
      const retenu = traceIdPlusRecent(entrante.traceId, locale.traceId) ? entrante : locale;
      const perdus = [locale.traceId, entrante.traceId].filter((t) => t !== retenu.traceId);
      await stockage.put(STORES.colonnes, `col-${entrante.id}`, retenu);
      decisions.push({ colonneId: entrante.id, traceIdRetenu: retenu.traceId, traceIdsPerdus: perdus, mode: "traceId-recent" });
      void maintenantTraceId;
      continue;
    }
    // Version locale plus récente : rien à faire (le delta est périmé).
  }
  return decisions;
}

/** RÉSOLUTION PAR QUORUM (conflit majeur) : parmi N vues de la même colonne
 *  (même version), retient le traceId le plus récent MAJORITAIRE ; s'il
 *  n'y a pas de majorité, le plus récent tout court (décision tracée). */
export function resoudreParQuorum(vues: ReadonlyArray<{ colonne: ColonnePersistee; source: string }>): DecisionConflit {
  const parTrace = new Map<string, number>();
  for (const v of vues) parTrace.set(v.colonne.traceId, (parTrace.get(v.colonne.traceId) ?? 0) + 1);
  const max = Math.max(...parTrace.values());
  // Candidats majoritaires (si quorum) sinon tous — puis le plus récent parmi eux.
  let retenu = vues[0].colonne;
  for (const v of vues) {
    const majoritaire = max >= 2 ? parTrace.get(v.colonne.traceId) === max : true;
    if (majoritaire && traceIdPlusRecent(v.colonne.traceId, retenu.traceId)) retenu = v.colonne;
  }
  const mode = max >= 2 ? "quorum" : "traceId-recent";
  const traceIdsPerdus = [...parTrace.keys()].filter((t) => t !== retenu.traceId);
  return { colonneId: retenu.id, traceIdRetenu: retenu.traceId, traceIdsPerdus, mode };
}

/** Cycle complet d'un device : delta sortant → appliqué chez les pairs,
 *  deltas entrants appliqués localement → racine de Merkle recalculée. */
export interface ResultatCycle {
  readonly device: string;
  readonly racineApres: string;
  readonly conflits: readonly DecisionConflit[];
}

export async function cycleSync(
  device: { nom: string; stockage: StockageLocal },
  pairs: ReadonlyArray<{ nom: string; stockage: StockageLocal }>,
): Promise<ResultatCycle> {
  // 1. Les versions connues des pairs (pour le delta sortant).
  const conflits: DecisionConflit[] = [];
  for (const pair of pairs) {
    const versionsPair = new Map<number, number>();
    for (const c of await pair.stockage.listerValeurs<ColonnePersistee>(STORES.colonnes)) versionsPair.set(c.id, c.version);
    const delta = await deltaDepuis(device.stockage, versionsPair);
    const d = await appliquerDelta(pair.stockage, delta, device.nom);
    conflits.push(...d);
    // 2. Delta entrant du pair → device (bidirectionnel, même règles).
    const versionsDevice = new Map<number, number>();
    for (const c of await device.stockage.listerValeurs<ColonnePersistee>(STORES.colonnes)) versionsDevice.set(c.id, c.version);
    const deltaRetour = await deltaDepuis(pair.stockage, versionsDevice);
    const dRetour = await appliquerDelta(device.stockage, deltaRetour, pair.nom);
    conflits.push(...dRetour);
    // 3. ANTI-DIVERGENCE (le rôle de l'arbre de Merkle) : deux écritures
    // CONCURRENTES de la même version ne se voient PAS dans le delta par
    // version — si les racines diffèrent, on échange les colonnes entières
    // (appliquerDelta résout les conflits version-égale par l'ordre total).
    const racineLocale = await racineMerkle(device.stockage);
    const racinePair = await racineMerkle(pair.stockage);
    if (racineLocale !== racinePair) {
      const toutesLocales = await device.stockage.listerValeurs<ColonnePersistee>(STORES.colonnes);
      conflits.push(...(await appliquerDelta(pair.stockage, { colonnes: toutesLocales }, device.nom)));
      const toutesPair = await pair.stockage.listerValeurs<ColonnePersistee>(STORES.colonnes);
      conflits.push(...(await appliquerDelta(device.stockage, { colonnes: toutesPair }, pair.nom)));
    }
  }
  return { device: device.nom, racineApres: await racineMerkle(device.stockage), conflits };
}
