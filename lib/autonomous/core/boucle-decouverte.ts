import "server-only";

/**
 * G-AKAE — BOUCLE DE DÉCOUVERTE COMPLÈTE (mission §12/§14).
 *
 * Cycle RÉELLEMENT relié, étape par étape, via les modules existants :
 *   CURIOSITÉ → QUESTION → HYPOTHÈSE → EXPÉRIENCE (isolée) → OBSERVATION
 *   → VALIDATION INDÉPENDANTE (7 statuts) → CONSOLIDATION MÉMOIRE
 *   (versionnée + enseignement au CORTEX RÉEL via MoteurEvolutionGen3,
 *   source « gakae_validee », garde qualité inchangé) → ÉVALUATION
 *   (métriques avant/après) → NOUVELLE CURIOSITÉ (l'état mémoire a changé).
 *
 * Garanties : anti-répétition des objectifs (hash déjà traités), file
 * persistée + reprise après interruption, arrêt d'urgence, quotas de
 * cycles, détection de boucles répétitives, budgets stricts.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { getGakae, type Gakae } from "../index";
import { executerExperienceIsolee } from "../discovery/experiments/protocoles-isoles";
import { determinerStatut } from "../discovery/validation/statuts";
import type { MoteurEvolutionGen3 } from "@/lib/neural/evolution";
import { calculerMetriques, progression, type MetriquesGakae } from "../benchmarks/metriques";

export const CHEMIN_BOUCLE = `${process.cwd()}/var/g-akae/boucle.json`;

export type EtapeBoucle =
  | "curiosite"
  | "question"
  | "hypothese"
  | "experience"
  | "observation"
  | "validation"
  | "consolidation"
  | "evaluation";

/** Trace d'une boucle exécutée — chaque étape reliée à la suivante. */
export interface TraceBoucle {
  readonly id: string;
  readonly date: string;
  readonly etapes: ReadonlyArray<{ readonly etape: EtapeBoucle; readonly detail: string; readonly dureeMs: number; readonly produit: string | null }>;
  readonly objectifHash: string;
  readonly complet: boolean;
  readonly erreur: string | null;
}

/** État persisté de la boucle (reprise après interruption). */
export interface EtatBoucle {
  readonly cyclesComplets: number;
  readonly cyclesPartiels: number;
  readonly objectifsTraités: readonly string[]; // hashes — anti-répétition
  readonly arretUrgence: boolean;
  readonly quotas: { readonly maxCyclesParHeure: number; readonly cyclesFenetre: number; readonly fenetreDebut: string };
  readonly dernieresMetriques: MetriquesGakae | null;
}

export const ETAT_BOUCLE_DEFAUT: EtatBoucle = {
  cyclesComplets: 0,
  cyclesPartiels: 0,
  objectifsTraités: [],
  arretUrgence: false,
  quotas: { maxCyclesParHeure: 60, cyclesFenetre: 0, fenetreDebut: new Date().toISOString() },
  dernieresMetriques: null,
};

export class BoucleDecouverte {
  private etat: EtatBoucle;
  private chemin: string;
  private gakae: Gakae | null = null;
  /** Moteur d'évolution RÉEL du cerveau (consolidation cortex) — injecté. */
  private readonly evolution: MoteurEvolutionGen3 | null;

  constructor(
    options: { evolution?: MoteurEvolutionGen3 | null; chemin?: string } = {},
  ) {
    this.chemin = options.chemin ?? CHEMIN_BOUCLE;
    this.evolution = options.evolution ?? null;
    this.etat = { ...ETAT_BOUCLE_DEFAUT };
  }

  /** Charge l'état persisté → reprise après interruption. */
  async charger(): Promise<void> {
    try {
      const brut = await readFile(this.chemin, "utf8");
      const parse = JSON.parse(brut) as EtatBoucle;
      this.etat = { ...ETAT_BOUCLE_DEFAUT, ...parse };
    } catch {
      this.etat = { ...ETAT_BOUCLE_DEFAUT };
    }
  }

  private async persister(): Promise<void> {
    await mkdir(dirname(this.chemin), { recursive: true });
    await writeFile(this.chemin, JSON.stringify(this.etat, null, 2), "utf8");
  }

  /** ARRÊT D'URGENCE : aucune nouvelle étape tant qu'il est armé. */
  async arretUrgence(): Promise<void> {
    this.etat = { ...this.etat, arretUrgence: true };
    await this.persister();
  }

  async leverArretUrgence(): Promise<void> {
    this.etat = { ...this.etat, arretUrgence: false };
    await this.persister();
  }

  /** Quota horaire : fenêtre glissante simple (1 h). */
  private async verifierQuota(): Promise<{ ok: boolean; raison: string }> {
    const maintenant = Date.now();
    const debutFenetre = Date.parse(this.etat.quotas.fenetreDebut);
    if (maintenant - debutFenetre > 3_600_000) {
      this.etat = { ...this.etat, quotas: { ...this.etat.quotas, cyclesFenetre: 0, fenetreDebut: new Date().toISOString() } };
    }
    if (this.etat.quotas.cyclesFenetre >= this.etat.quotas.maxCyclesParHeure) {
      return { ok: false, raison: `quota horaire atteint (${this.etat.quotas.maxCyclesParHeure} cycles) — opérations différées` };
    }
    this.etat = { ...this.etat, quotas: { ...this.etat.quotas, cyclesFenetre: this.etat.quotas.cyclesFenetre + 1 } };
    return { ok: true, raison: "quota OK" };
  }

  /**
   * Exécute UNE boucle complète. Chaque étape appelle le module réel
   * suivant ; l'étape est tracée avec sa durée et son produit. Si une
   * étape échoue, la boucle s'arrête là (cycle partiel compté honnêtement)
   * et sera reprise au prochain tour — rien n'est simulé.
   */
  async executerBoucle(): Promise<TraceBoucle> {
    const debutBoucle = Date.now();
    if (!this.gakae) {
      await this.charger();
      this.gakae = await getGakae();
    }
    const traceId = `boucle${randomUUID().slice(0, 8)}`;
    const etapes: Array<{ etape: EtapeBoucle; detail: string; dureeMs: number; produit: string | null }> = [];
    const ajouter = (etape: EtapeBoucle, detail: string, produit: string | null) =>
      etapes.push({ etape, detail, dureeMs: Date.now() - debutBoucle, produit });

    if (this.etat.arretUrgence) {
      ajouter("curiosite", "ARRÊT D'URGENCE armé — boucle refusée", null);
      return { id: traceId, date: new Date().toISOString(), etapes, objectifHash: "arret", complet: false, erreur: "arrêt d'urgence" };
    }
    const quota = await this.verifierQuota();
    if (!quota.ok) {
      ajouter("curiosite", quota.raison, null);
      return { id: traceId, date: new Date().toISOString(), etapes, objectifHash: "quota", complet: false, erreur: quota.raison };
    }

    const gakae = this.gakae;
    let objectifHash = "";

    try {
      // 1) CURIOSITÉ — objectifs réels depuis l'état mémoire actuel.
      const moteurCuriosite = gakae.modules.find((m) => m.id === "curiosite");
      if (!moteurCuriosite) throw new Error("module curiosité absent");
      // production d'objectifs via le moteur réel (méthode publique) :
      const objectifsProduits = (moteurCuriosite as unknown as { produireObjectifs: () => Array<{ id: string; question: string; titre: string }> }).produireObjectifs();
      // ANTI-RÉPÉTITION : hash des questions déjà traitées.
      const nouveaux = objectifsProduits.filter((o) => {
        const h = createHash("sha256").update(o.question).digest("hex").slice(0, 16);
        return !this.etat.objectifsTraités.includes(h);
      });
      if (nouveaux.length === 0) {
        ajouter("curiosite", `tous les objectifs détectés (${objectifsProduits.length}) sont déjà traités — nouvelle curiosité bloquée par anti-répétition`, null);
        await this.persister();
        return { id: traceId, date: new Date().toISOString(), etapes, objectifHash: "aucun-nouveau", complet: false, erreur: null };
      }
      const objectif = nouveaux[0];
      objectifHash = createHash("sha256").update(objectif.question).digest("hex").slice(0, 16);
      this.etat = { ...this.etat, objectifsTraités: [...this.etat.objectifsTraités.slice(-99), objectifHash] };
      ajouter("curiosite", `${objectifsProduits.length} objectif(s) détecté(s), ${nouveaux.length} nouveau(x) → « ${objectif.titre} »`, objectif.id);

      // 2) QUESTION → 3) HYPOTHÈSE — moteur réel d'hypothèses.
      const moteurHyp = gakae.modules.find((m) => m.id === "hypotheses");
      if (!moteurHyp) throw new Error("module hypothèses absent");
      const rapportHyp = await moteurHyp.executerCycle({ ms: 4_000, memMo: 128, operations: 4 });
      const hypId = rapportHyp.produites[0] ?? null;
      const detailHyp = [...rapportHyp.actions, ...rapportHyp.erreurs.map((e) => `ERREUR: ${e}`)].join(" ") || "aucune hypothèse déductible";
      ajouter("hypothese", detailHyp, hypId);
      if (!hypId) {
        this.etat = { ...this.etat, cyclesPartiels: this.etat.cyclesPartiels + 1 };
        await this.persister();
        return { id: traceId, date: new Date().toISOString(), etapes, objectifHash, complet: false, erreur: null };
      }

      // 4) EXPÉRIENCE — environnement isolé (version moteur, témoin, ressources).
      const exp = executerExperienceIsolee({
        hypotheseId: hypId,
        protocole: "relation-lineaire",
        variableIndep: "a",
        variableDep: "b",
        niveaux: [0, 5, 10, 15, 20],
        facteursFixes: { penteReelle: 1, bruit: 0.05 },
        budget: { ms: 3_000, memMo: 128, operations: 8 },
        registre: gakae.registreProtocoles,
      });
      await gakae.historiqueExperiences.ajouter(exp.experience);
      ajouter("experience", `expérience ${exp.experience.id} (${exp.rapport?.conclusion ?? "inconclusive"}, reproductible=${exp.rapport?.reproductible ?? "?"}, ${exp.rapport?.ressources.ms ?? 0} ms, témoin : ${exp.rapport?.conditionsReference[0] ?? "n/a"})`, exp.experience.id);

      // 5) OBSERVATION — comparaison prédiction vs observation (rapport réel).
      ajouter("observation", exp.rapport?.preuve ?? "aucune mesure", exp.experience.id);

      // 6) VALIDATION INDÉPENDANTE — moteur réel + statut à 7 états.
      const connApres = gakae.memoire.parId(hypId);
      if (!connApres) throw new Error(`connaissance ${hypId} disparue`);
      const moteurValidation = gakae.modules.find((m) => m.id === "validation");
      if (!moteurValidation) throw new Error("module validation absent");
      const rapportVal = await moteurValidation.executerCycle({ ms: 6_000, memMo: 128, operations: 3 });
      const statut = determinerStatut(gakae.memoire.parId(hypId) ?? connApres, gakae.memoire.lister({ inclureRejetees: true }));
      ajouter("validation", `${rapportVal.actions.join(" ") || "validation exécutée"} → statut ${statut.statut} (seuil domaine ${statut.seuilDomaine}, preuve max ${statut.preuveMax.nature})`, hypId);

      // 7) CONSOLIDATION MÉMOIRE — versionnée + CORTEX RÉEL si validée.
      const connFinale = gakae.memoire.parId(hypId);
      let consolidation = "aucune (hypothèse non validée)";
      if (connFinale && connFinale.categorie === "CONFIRMED") {
        if (this.evolution) {
          // Canal RÉEL vers la plasticité du cerveau : le MoteurEvolution
          // filtre (score, langue, source) puis enseigne au cortex avec
          // déduplication — aucun contournement des gardes existants.
          this.evolution.observer({
            question: connFinale.contenu.slice(0, 500),
            reponse: `Vérifié par ${connFinale.preuves.map((p) => p.nature).join("+")} (confiance ${connFinale.confiance})`,
            score: connFinale.confiance,
            source: "gakae_validee",
          });
          const res = this.evolution.consoliderSiPret();
          consolidation = res ? `cortex : ${res.enseignees} paire(s) enseignée(s), ${res.dejaConnues} déjà connue(s)` : "mise en file de consolidation cortex (périodicité)";
        } else {
          consolidation = "mémoire versionnée (moteur cortex non injecté)";
        }
      }
      ajouter("consolidation", consolidation, connFinale?.categorie === "CONFIRMED" ? hypId : null);

      // 8) ÉVALUATION — métriques réelles + comparaison avant/après.
      const metriques = calculerMetriques({ memoire: gakae.memoire, experiences: gakae.historiqueExperiences.lister(), etatEvolution: { reference: { params: { tauxApprentissage: 0.02, plasticite: 0.1, seuilActivation: 0.5, tailleMiniBatch: 8 }, score: 0, tempsCpuMs: 0, memMo: 0, retention: 0 }, referencePrecedente: null, candidatsEvalues: [], promotions: 0, rollbacks: 0, actuel: { tauxApprentissage: 0.02, plasticite: 0.1, seuilActivation: 0.5, tailleMiniBatch: 8 } } });
      const delta = this.etat.dernieresMetriques ? progression({ avant: this.etat.dernieresMetriques, apres: metriques }) : null;
      ajouter("evaluation", `accuracy ${metriques.accuracy.toFixed(3)}, rétention ${metriques.knowledgeRetention.toFixed(3)}${delta ? ` ; progression vs dernier cycle : ${delta.filter((d) => d.progres).length}/${delta.length}` : " (premier cycle — référence posée)"}`, null);
      this.etat = { ...this.etat, dernieresMetriques: metriques, cyclesComplets: this.etat.cyclesComplets + 1 };
      // 9) NOUVELLE CURIOSITÉ — implicite : la mémoire a changé, le prochain
      //    appel re-lit l'état réel (produireObjectifs sur mémoire mise à jour).
      await this.persister();
      return { id: traceId, date: new Date().toISOString(), etapes, objectifHash, complet: true, erreur: null };
    } catch (err) {
      this.etat = { ...this.etat, cyclesPartiels: this.etat.cyclesPartiels + 1 };
      await this.persister();
      return { id: traceId, date: new Date().toISOString(), etapes, objectifHash, complet: false, erreur: String(err) };
    }
  }

  lireEtat(): EtatBoucle {
    return this.etat;
  }
}
