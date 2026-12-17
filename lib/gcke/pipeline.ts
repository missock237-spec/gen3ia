import { idAleatoire } from "./ids";
import type { GckeStore } from "./store";
import { analyserTexteAcquis } from "./security";
import type { Tache } from "./types";

/**
 * MOTEUR 9 — CONTINUOUS LEARNING (pipeline événementiel).
 *
 * File de tâches PERSISTÉES (r2fs, collection gcke_jobs) traitées par un
 * worker asynchrone INDEPENDANT du backend principal :
 *  - idempotence par clé (cleIdempotence) — ré-exécution sans duplication ;
 *  - retries avec backoff exponentiel (essais/maxEssais) ;
 *  - dead-letter queue après épuisement des essais (etat=dead_letter) ;
 *  - reprise après interruption : les tâches `en_attente`/`en_cours` au
 *     verrou expiré sont re-ramassées au démarrage ;
 *  - verrous distribués à durée bornée (verrouJusquA) ;
 *  - priorités (0 = urgente … 9 = basse) ;
 *  - budget de coût : plafond de tâches d'acquisition par heure
 *     (GCKE_BUDGET_ACQUISITIONS_HEURE, défaut 30) — jamais de surcharge VPS ;
 *  - historique complet via gcke_events.
 *
 * DISTINCTION D'APPRENTISSAGE (règle finale) : ce pipeline apprend des
 * CONNAISSANCES (faits vérifiés) et des PROCÉDURES (métadonnées) — il ne
 * touche JAMAIS aux poids d'un modèle. Toute adaptation de modèle passe
 * par lib/training (hors GCKE), avec évaluation et rollback propres.
 */

export type TypeTache = Tache["type"];

export interface HandlersPipeline {
  [type: string]: (entree: Record<string, unknown>) => Promise<{ nouvelleTâches?: Array<{ type: TypeTache; entree: Record<string, unknown>; priorite?: number }>; note?: string }>;
}

const VERROU_MS = 5 * 60 * 1000;

export class Pipeline {
  private enCours = false;
  private minuteur: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly store: GckeStore,
    private readonly handlers: HandlersPipeline,
    private readonly budgetHeure = Number(process.env.GCKE_BUDGET_ACQUISITIONS_HEURE ?? 30),
    /** Base du backoff exponentiel (ms) — paramétrable pour les tests. */
    private readonly baseBackoffMs = 30_000,
  ) {}

  /** Enfile une tâche — idempotent sur cleIdempotence. */
  async enfiler(type: TypeTache, cleIdempotence: string, entree: Record<string, unknown> = {}, priorite = 5): Promise<Tache> {
    const id = `ta_${type}_${Buffer.from(cleIdempotence).toString("base64url").slice(0, 30)}`;
    const existante = await this.store.tache(id);
    if (existante && existante.etat !== "dead_letter" && existante.etat !== "echec") return existante;
    const maintenant = new Date().toISOString();
    const tache: Tache = existante
      ? { ...existante, etat: "en_attente", essais: 0, erreur: null, retenterApres: 0, majLe: maintenant }
      : {
          id,
          type,
          cleIdempotence,
          entree,
          priorite,
          essais: 0,
          maxEssais: 4,
          etat: "en_attente",
          retenterApres: 0,
          verrou: null,
          verrouJusquA: 0,
          erreur: null,
          creeLe: maintenant,
          majLe: maintenant,
        };
    await this.store.enregistrerTache(tache);
    return tache;
  }

  /** Ramasse la prochaine tâche exécutable (priorité puis ancienneté). */
  private async prochaine(): Promise<Tache | null> {
    const enAttente = await this.store.tachesParEtat("en_attente", 40);
    const maintenant = Date.now();
    const exécutables = enAttente
      .filter((t) => t.retenterApres <= maintenant)
      .sort((a, b) => a.priorite - b.priorite || a.creeLe.localeCompare(b.creeLe));
    return exécutables[0] ?? null;
  }

  /** Reprise : les tâches en_cours avec verrou expiré retournent en attente. */
  async reprendreOrphelines(): Promise<number> {
    const enCours = await this.store.tachesParEtat("en_cours", 50);
    const maintenant = Date.now();
    let reprises = 0;
    for (const t of enCours) {
      if (t.verrouJusquA < maintenant) {
        await this.store.enregistrerTache({ ...t, etat: "en_attente", verrou: null, verrouJusquA: 0, majLe: new Date().toISOString() });
        reprises += 1;
      }
    }
    return reprises;
  }

  /** Budget : comptage des tâches d'acquisition de la dernière heure. */
  private async budgetAcquisitionÉpuisé(): Promise<boolean> {
    const term = await this.store.tachesParEtat("terminee", 200);
    const ilYAUneHeure = Date.now() - 3600_000;
    const acquisitions = term.filter((t) => t.type === "acquisition" && Date.parse(t.majLe) > ilYAUneHeure);
    return acquisitions.length >= this.budgetHeure;
  }

  /** Exécute UN cycle de travail (une tâche au plus). Renvoie ce qui a été fait. */
  async cycle(): Promise<"tache_traitee" | "aucune_tache" | "budget_atteint"> {
    const orphelines = await this.reprendreOrphelines();
    void orphelines;
    const tache = await this.prochaine();
    if (!tache) return "aucune_tache";
    if ((tache.type === "acquisition" || tache.type === "decouverte_source") && (await this.budgetAcquisitionÉpuisé())) {
      return "budget_atteint";
    }

    const verrou = idAleatoire("lk");
    await this.store.enregistrerTache({
      ...tache,
      etat: "en_cours",
      verrou,
      verrouJusquA: Date.now() + VERROU_MS,
      essais: tache.essais + 1,
      majLe: new Date().toISOString(),
    });

    const handler = this.handlers[tache.type];
    try {
      if (!handler) throw new Error(`pas de handler pour ${tache.type}`);
      const résultat = await handler(tache.entree);
      const maintenant = new Date().toISOString();
      await this.store.enregistrerTache({ ...tache, etat: "terminee", verrou: null, erreur: null, majLe: maintenant });
      await this.store.enregistrerEvenement({
        id: idAleatoire("ev"),
        type: `pipeline.${tache.type}.terminee`,
        cible: tache.id,
        detail: { note: résultat.note ?? "" },
        horodatage: maintenant,
      });
      for (const nouvelle of résultat.nouvelleTâches ?? []) {
        await this.enfiler(nouvelle.type, `${tache.cleIdempotence}>${nouvelle.type}:${JSON.stringify(nouvelle.entree).slice(0, 60)}`, nouvelle.entree, nouvelle.priorite ?? tache.priorite);
      }
      return "tache_traitee";
    } catch (e) {
      const erreur = (e as Error).message.slice(0, 300);
      const essais = tache.essais + 1;
      const mort = essais >= tache.maxEssais;
      const backoff = Math.min(30 * 60_000, 2 ** essais * this.baseBackoffMs);
      const maintenant = new Date().toISOString();
      await this.store.enregistrerTache({
        ...tache,
        etat: mort ? "dead_letter" : "en_attente",
        essais,
        erreur,
        retenterApres: Date.now() + backoff,
        verrou: null,
        verrouJusquA: 0,
        majLe: maintenant,
      });
      await this.store.enregistrerEvenement({
        id: idAleatoire("ev"),
        type: mort ? `pipeline.${tache.type}.dead_letter` : `pipeline.${tache.type}.echec`,
        cible: tache.id,
        detail: { erreur },
        horodatage: maintenant,
      });
      return "tache_traitee";
    }
  }

  /** Boucle du worker — intervalle configurable, jamais concurrent au backend. */
  démarrer(intervalleMs = 30_000): void {
    if (this.minuteur) return;
    this.minuteur = setInterval(() => {
      if (this.enCours) return;
      this.enCours = true;
      void (async () => {
        try {
          for (let i = 0; i < 5; i += 1) {
            const résultat = await this.cycle();
            if (résultat !== "tache_traitee") break;
          }
        } finally {
          this.enCours = false;
        }
      })();
    }, intervalleMs);
    if (typeof this.minuteur === "object" && "unref" in this.minuteur) (this.minuteur as { unref(): void }).unref();
  }

  arrêter(): void {
    if (this.minuteur) clearInterval(this.minuteur);
    this.minuteur = null;
  }

  /** Re-soumet les tâches en dead_letter (action admin). */
  async retenterMortes(): Promise<number> {
    const mortes = await this.store.tachesParEtat("dead_letter", 100);
    for (const t of mortes) {
      await this.store.enregistrerTache({ ...t, etat: "en_attente", essais: 0, erreur: null, retenterApres: 0, majLe: new Date().toISOString() });
    }
    return mortes.length;
  }
}

/** Utilitaire partagé : analyse de sécurité d'un contenu d'entrée de tâche. */
export function sécuriserEntrée(entree: Record<string, unknown>): Record<string, unknown> {
  const texte = typeof entree.texte === "string" ? entree.texte : null;
  if (!texte) return entree;
  const rapport = analyserTexteAcquis(texte);
  return { ...entree, texte: rapport.texte };
}
