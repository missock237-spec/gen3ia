import { open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * VERROU DU CERVEAU PARTAGÉ — coordination entre process (serveur Next PM2,
 * worker neuronal PM2, GitHub Actions ponctuel) : un seul détenteur peut
 * entraîner/sauvegarder le cerveau var/neural/brain-v1.json à la fois.
 *
 * Mécanisme (réel, sans dépendance externe) :
 *  - PRISE ATOMIQUE : open(chemin, "wx") échoue si le verrou existe déjà
 *    (O_EXCL = garantie kernel, pas de course TOCTOU) ;
 *  - HEARTBEAT : le détenteur rafraîchit son heartbeat ; un verrou dont le
 *    heartbeat dépasse le TTL est STALE (process tué / OOM-kill / crash) ;
 *  - VOL CONTRÔLÉ : un verrou stale est renommé .stale (trace gardée) puis
 *    repris atomiquement — reprise automatique après interruption (TEST 7) ;
 *  - LIBÉRATION SÉCURISÉE : seul le propriétaire (pid + jeton) supprime.
 *
 * Le verrou est un filet de coordination au niveau PROCESS. À l'intérieur
 * d'un process, la sérialisation reste assurée par les mutex internes
 * existants (fileDeSauvegarde de persistence.ts, fileDIngestion d'ingest.ts,
 * job verrouillé 409 de job.ts).
 */

export const CHEMIN_VERROU = join(process.cwd(), "var/neural/brain-v1.lock.json");

/** TTL du heartbeat (ms) au-delà duquel un verrou est considéré stale. */
export const TTL_VERROU_MS = Number(process.env.GEN3_VERROU_TTL_MS ?? "120000");

interface EtatVerrou {
  pid: number;
  hote: string;
  jeton: string;
  tache: string;
  prisLe: number;
  heartbeatLe: number;
}

function genererJeton(): string {
  return `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function lireVerrou(): Promise<EtatVerrou | null> {
  try {
    const brut = await readFile(CHEMIN_VERROU, "utf8");
    const etat = JSON.parse(brut) as Partial<EtatVerrou>;
    if (typeof etat.pid !== "number" || typeof etat.jeton !== "string") return null;
    return etat as EtatVerrou;
  } catch {
    return null;
  }
}

async function estStale(): Promise<boolean> {
  const etat = await lireVerrou();
  if (!etat) return false; // verrou illisible → tentative d'écrémage par unlink
  return Date.now() - etat.heartbeatLe > TTL_VERROU_MS;
}

export interface GardeVerrou {
  jeton: string;
  rafraichir(): Promise<void>;
  liberer(): Promise<void>;
}

/** Prend le verrou (attente avec backoff jusqu'à timeoutMs). */
export async function prendreVerrouCerveau(
  tache: string,
  options: { timeoutMs?: number; repriseMs?: number } = {},
): Promise<GardeVerrou> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const repriseMs = options.repriseMs ?? 500;
  const debut = Date.now();
  let dernierAvertissement = 0;

  for (;;) {
    // 1. Verrou stale détecté → vol contrôlé (trace .stale gardée).
    if (existsSync(CHEMIN_VERROU) && (await estStale())) {
      try {
        await rename(CHEMIN_VERROU, `${CHEMIN_VERROU}.stale`);
        console.warn("[VERROU] verrou stale (heartbeat dépassé) — vol contrôlé après interruption");
      } catch {
        // un autre process vient de le voler — reprise normale
      }
    }
    // 2. Verrou illisible (corrompu) → écrémage défensif.
    if (existsSync(CHEMIN_VERROU) && !(await lireVerrou())) {
      try { await unlink(CHEMIN_VERROU); } catch { /* pris entre-temps */ }
    }
    // 3. Prise atomique O_EXCL.
    const jeton = genererJeton();
    try {
      const handle = await open(CHEMIN_VERROU, "wx");
      const etat: EtatVerrou = {
        pid: process.pid,
        hote: process.env.HOSTNAME ?? "local",
        jeton,
        tache,
        prisLe: Date.now(),
        heartbeatLe: Date.now(),
      };
      await handle.writeFile(JSON.stringify(etat, null, 2), "utf8");
      await handle.close();
      return {
        jeton,
        rafraichir: async () => {
          const courant = await lireVerrou();
          if (courant?.jeton !== jeton) return; // perdu le verrou : ne pas écraser
          await writeFile(CHEMIN_VERROU, JSON.stringify({ ...courant, heartbeatLe: Date.now() }, null, 2), "utf8");
        },
        liberer: async () => {
          const courant = await lireVerrou();
          if (courant?.jeton !== jeton) return; // jamais écraser le verrou d'un autre
          try { await unlink(CHEMIN_VERROU); } catch { /* déjà parti */ }
        },
      };
    } catch {
      // Verrou pris par un autre process — attente avec backoff.
      if (Date.now() - debut > timeoutMs) {
        throw new Error(`verrou cerveau non obtenu après ${Date.now() - debut} ms (tâche « ${tache} » — détenteur actif en cours)`);
      }
      if (Date.now() - dernierAvertissement > 5_000) {
        console.warn(`[VERROU] cerveau occupé (tâche en cours ailleurs) — attente…`);
        dernierAvertissement = Date.now();
      }
      await new Promise((r) => setTimeout(r, repriseMs));
    }
  }
}
