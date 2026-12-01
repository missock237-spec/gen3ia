import "server-only";

/**
 * G-AKAE — PIPELINE SÉQUENTIEL (Partie IV).
 *
 * Une file d'attente durable avec UN worker séquentiel : les modules ne
 * travaillent JAMAIS simultanément au-delà des budgets (règle mission).
 * La file est persistée sous var/g-akae/queue.json → reprise après
 * redémarrage (les tâches non traitées restent en tête de file).
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export const CHEMIN_QUEUE = `${process.cwd()}/var/g-akae/queue.json`;

export type TypeTacheGakae =
  | "objectif" // exécuter un objectif de curiosité (→ hypothèses)
  | "hypothese" // concevoir + exécuter une expérience (→ validation)
  | "validation" // valider une connaissance candidate
  | "simulation"
  | "self_supervised"
  | "scientifique"
  | "transfert"
  | "evolution";

export interface TacheGakae {
  readonly id: string;
  readonly type: TypeTacheGakae;
  readonly charge: Readonly<Record<string, string | number>>;
  readonly priorite: number; // plus grand = plus prioritaire
  readonly tentatives: number;
  readonly creeLe: string;
}

/** File durable — l'état complet est réécrit à chaque mutation (petit volume). */
export class FileTachesGakae {
  private taches: TacheGakae[] = [];
  private chemin: string;

  constructor(chemin: string = CHEMIN_QUEUE) {
    this.chemin = chemin;
  }

  async charger(): Promise<void> {
    try {
      const brut = await readFile(this.chemin, "utf8");
      const parse = JSON.parse(brut) as { taches?: TacheGakae[] };
      this.taches = Array.isArray(parse.taches) ? parse.taches : [];
    } catch {
      this.taches = []; // fichier absent → file neuve (reprise = rien à reprendre)
    }
  }

  async enregistrer(): Promise<void> {
    await mkdir(dirname(this.chemin), { recursive: true });
    await writeFile(this.chemin, JSON.stringify({ taches: this.taches }, null, 2), "utf8");
  }

  ajouter(tache: Omit<TacheGakae, "id" | "tentatives" | "creeLe"> & { id?: string }): TacheGakae {
    const complete: TacheGakae = {
      id: tache.id ?? `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
      type: tache.type,
      charge: tache.charge,
      priorite: tache.priorite,
      tentatives: 0,
      creeLe: new Date().toISOString(),
    };
    this.taches.push(complete);
    return complete;
  }

  /** Retire et renvoie la tâche la plus prioritaire (FIFO à priorité). */
  prochaine(): TacheGakae | null {
    if (this.taches.length === 0) return null;
    let meilleur = 0;
    for (let i = 1; i < this.taches.length; i++) {
      if (this.taches[i].priorite > this.taches[meilleur].priorite) meilleur = i;
    }
    const [tache] = this.taches.splice(meilleur, 1);
    return tache ?? null;
  }

  /** Une tentative a échoué : remise en file (max 3) ou abandon tracé. */
  remettreOuAbandonner(tache: TacheGakae): { remise: boolean; abandonnee: boolean } {
    if (tache.tentatives >= 2) {
      return { remise: false, abandonnee: true }; // abandonné — tracé dans le rapport du cycle
    }
    this.taches.push({ ...tache, tentatives: tache.tentatives + 1 });
    return { remise: true, abandonnee: false };
  }

  get taille(): number {
    return this.taches.length;
  }

  snapshot(): readonly TacheGakae[] {
    return [...this.taches];
  }
}

/**
 * Worker séquentiel : traite la file tâche par tâche, en respectant un
 * budget global par cycle. Chaque type de tâche est exécuté par un
 * gestionnaire branché par l'orchestrateur.
 */
export type GestionnaireTache = (tache: TacheGakae) => Promise<readonly string[]>;

export class WorkerGakae {
  constructor(
    private readonly gestionnaires: Readonly<Partial<Record<TypeTacheGakae, GestionnaireTache>>>,
  ) {}

  async traiter(
    file: FileTachesGakae,
    maxTaches: number,
  ): Promise<{ traitees: number; echecs: number; restantes: number; traces: string[] }> {
    let traitees = 0;
    let echecs = 0;
    const traces: string[] = [];
    for (let i = 0; i < maxTaches; i++) {
      const tache = file.prochaine();
      if (!tache) break;
      const gestionnaire = this.gestionnaires[tache.type];
      if (!gestionnaire) {
        traces.push(`aucun gestionnaire pour « ${tache.type} » (id ${tache.id})`);
        echecs++;
        continue;
      }
      try {
        const produits = await gestionnaire(tache);
        traitees++;
        traces.push(`${tache.type}/${tache.id} → ${produits.join(", ") || "ok"}`);
      } catch (err) {
        const verdict = file.remettreOuAbandonner({ ...tache, tentatives: tache.tentatives + 1 });
        traces.push(
          `${tache.type}/${tache.id} échec (${String(err)}): ${verdict.remise ? "remise en file" : "abandonnée après 3 tentatives"}`,
        );
        echecs++;
      }
    }
    await file.enregistrer();
    return { traitees, echecs, restantes: file.taille, traces };
  }
}
