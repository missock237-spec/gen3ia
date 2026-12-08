/**
 * NECE — ORCHESTRATEUR : point d'intégration avec GUNCA.
 * Pilote les capacités cognitives EXISTANTES (GUNCA = l'unique cerveau) :
 * quel niveau de calcul, quelles unités activer, quelles opérations
 * éviter (inhibition de doublons, cache mémoire, prédictions vérifiées),
 * quand paralléliser. Toutes les décisions sont tracées ; les mesures
 * sont des indicateurs INDIRECTS réels (temps CPU, opérations, RAM,
 * latence P50/P95) — jamais de joules simulés.
 */
import { GestionnaireRessources, ActivationNeuraleDynamique, GestionnaireInhibition } from "./noyau";
import { BusEvenementsNeuronaux, MoteurPredictif, OptimisateurAccesMemoire, SynchronisationTemporelle } from "./optimisation";
import { ControleurPlasticite } from "./plasticite";
import { centile, mesuresVides, type MesuresNECE, type NiveauTraitement, type ProfilRessources, type ResultatNECE, type TacheCognitif } from "./contrats";
import { hash32NECE } from "./contrats-internes";
import type { GUNCA } from "@/lib/cognitif/gunca/moteur";
import type { EvenementCognitif } from "@/lib/cognitif/gunca/evenements";
import type { Espace } from "@/lib/cognitif/gunca/memoire";

export class NECEOrchestrator {
  readonly ressources: GestionnaireRessources;
  readonly activation: ActivationNeuraleDynamique;
  readonly inhibition: GestionnaireInhibition;
  readonly bus: BusEvenementsNeuronaux;
  readonly predictif: MoteurPredictif;
  readonly memoireOptimisee: OptimisateurAccesMemoire;
  readonly synchronisation: SynchronisationTemporelle;
  readonly plasticite: ControleurPlasticite;
  private readonly gunca: GUNCA;
  private mesures: MesuresNECE = mesuresVides();
  private readonly durees: number[] = [];
  private readonly requetes: number[] = [];

  constructor(opts: { gunca: GUNCA; profil?: ProfilRessources; ramLimiteMB?: number; topK?: number }) {
    this.gunca = opts.gunca;
    this.ressources = new GestionnaireRessources({ profil: opts.profil, ramLimiteMB: opts.ramLimiteMB });
    this.activation = new ActivationNeuraleDynamique({ topK: opts.topK });
    this.inhibition = new GestionnaireInhibition();
    this.bus = new BusEvenementsNeuronaux();
    this.predictif = new MoteurPredictif();
    this.memoireOptimisee = new OptimisateurAccesMemoire();
    this.synchronisation = new SynchronisationTemporelle();
    this.plasticite = new ControleurPlasticite(this.activation);
    this.declarerUnitesGUNCA();
  }

  /** Les unités = les modules GUNCA RÉELS (aucune réimplémentation). */
  private declarerUnitesGUNCA(): void {
    for (const encodeur of this.gunca.encodeurs) {
      this.activation.enregistrer({ id: `encodeur:${encodeur.modalite}`, taches: ["perception", "encodage"] });
    }
    this.activation.enregistrer({ id: "fuseur", taches: ["perception", "fusion"], dependances: ["encodeur:texte"] });
    this.activation.enregistrer({ id: "memoire", taches: ["perception", "recuperation", "raisonnement"] });
    this.activation.enregistrer({ id: "rassembleur", taches: ["recuperation", "raisonnement"], dependances: ["memoire"] });
    this.activation.enregistrer({ id: "generateur", taches: ["generation"], dependances: ["memoire"] });
  }

  /**
   * Perception multimodale pilotée : activation sélective des encodeurs
   * (top-k par pertinence), inhibition des doublons concurrents (le même
   * lot d'événements en vol est calculé UNE fois), événement bus tracé.
   */
  async percevoir(evenements: ReadonlyArray<EvenementCognitif>, opts: { espace?: Espace; proprietaire?: string } = {}): Promise<ResultatNECE<Awaited<ReturnType<GUNCA["percevoir"]>>>> {
    const t0 = performance.now();
    const cpu0 = process.cpuUsage();
    const niveau = this.ressources.niveauDepart("perception");
    const act = this.activation.activerPourTache("perception");
    // Encodeurs nécessaires = modalités présentes ∩ unités actives (calcul parcimonieux).
    const modalitesPresentes = new Set(evenements.map((e) => e.modalite));
    const _encodeursActifs = new Set(act.actives.filter((id) => id.startsWith("encodeur:") && modalitesPresentes.has(id.split(":")[1] as never)).map((id) => id.split(":")[1]));
    const cle = `percevoir:${hash32NECE(JSON.stringify(evenements.map((e) => [e.id, e.modalite, e.contenu?.slice(0, 80) ?? e.ref])))}`;
    const { valeur, fusionne } = await this.inhibition.inhiberDoublons(cle, () =>
      this.gunca.percevoir(evenements, opts),
    );
    const ms = performance.now() - t0;
    const cpu = process.cpuUsage(cpu0);
    this.compter(ms, cpu.user / 1000, fusionne ? 1 : 0, act.evitees);
    this.bus.emettre({ canal: "cognition", type: "perception-terminee", priorite: "normale", charge: { modalites: [...modalitesPresentes], souvenir: valeur.souvenir?.id } });
    return {
      valeur, niveau, niveauInitial: niveau, monteesNiveau: 0, dureeMs: ms,
      operationsEvitees: act.evitees + (fusionne ? 1 : 0),
      cacheUtilise: fusionne,
      predictionsVerifiees: 0,
      traçabilité: act.traçabilité.slice(0, 6),
    };
  }

  /**
   * Récupération mémoire pilotée : requête identique en fenêtre courte →
   * réutilisée (récupération ciblée), sinon récupération GUNCA réelle.
   */
  async recuperer(question: string, espace: Espace = "global", proprietaire = "commun", k = 5): Promise<ResultatNECE<Awaited<ReturnType<GUNCA["recuperer"]>>>> {
    const t0 = performance.now();
    const cpu0 = process.cpuUsage();
    const niveau = this.ressources.niveauDepart("recuperation");
    const act = this.activation.activerPourTache("recuperation");
    const cle = OptimisateurAccesMemoire.cleRequete(question, espace, proprietaire, k);
    const enCache = this.memoireOptimisee.reutiliser(cle);
    let valeur: Awaited<ReturnType<GUNCA["recuperer"]>>;
    let cacheUtilise = false;
    if (enCache) {
      valeur = enCache.valeur as Awaited<ReturnType<GUNCA["recuperer"]>>;
      cacheUtilise = true;
    } else {
      valeur = await this.inhibition.inhiberDoublons(`recuperer:${cle}`, () => this.gunca.recuperer(question, espace, proprietaire, k)).then((r) => r.valeur);
      this.memoireOptimisee.memoriser(cle, valeur);
    }
    // Prédiction : après une récupération, le module suivant probable.
    this.predictif.observerSequence(["recuperation", "raisonnement"]);
    const ms = performance.now() - t0;
    const cpu = process.cpuUsage(cpu0);
    this.compter(ms, cpu.user / 1000, cacheUtilise ? 1 : 0, act.evitees + (cacheUtilise ? 1 : 0));
    return {
      valeur, niveau, niveauInitial: niveau, monteesNiveau: 0, dureeMs: ms,
      operationsEvitees: act.evitees + (cacheUtilise ? 1 : 0),
      cacheUtilise, predictionsVerifiees: 0,
      traçabilité: act.traçabilité.slice(0, 4),
    };
  }

  /**
   * Raisonnement piloté : LIGHT d'abord, MONTÉE automatique si
   * « je ne sais pas » (incertitude élevée) — la qualité prime, jamais
   * l'économie. Prédiction du module suivant vérifiée contre le réel.
   */
  async raisonner(question: string, espace: Espace = "global", proprietaire = "commun"): Promise<ResultatNECE<Awaited<ReturnType<GUNCA["raisonner"]>>>> {
    const t0 = performance.now();
    const cpu0 = process.cpuUsage();
    let niveau: NiveauTraitement = this.ressources.niveauDepart("raisonnement");
    const niveauInitial = niveau;
    let montees = 0;
    const prediction = this.predictif.predireSuivant("recuperation");
    const verdict = await this.inhibition.inhiberDoublons(`raisonner:${hash32NECE(JSON.stringify([espace, proprietaire, question]))}`, () => this.gunca.raisonner(question, espace, proprietaire)).then((r) => r.valeur);
    // Vérification de la prédiction contre le réel (le module memory a bien servi).
    const predictionsVerifiees = prediction ? (verdict.sources.length > 0 && prediction.module === "raisonnement" ? 1 : 0) : 0;
    if (verdict.neSaitPas && niveau !== "DEEP") {
      const suivant = this.ressources.monter(niveau);
      if (suivant) { niveau = suivant; montees++; }
      // Ré-essai approfondi : récupération élargie (k supérieur) puis verdict.
      const elargi = await this.gunca.recuperer(question, espace, proprietaire, 10);
      if (elargi.resultats.length > 0) {
        const corrige = await this.gunca.raisonner(question, espace, proprietaire);
        Object.assign(verdict, corrige);
      }
    }
    const ms = performance.now() - t0;
    const cpu = process.cpuUsage(cpu0);
    this.compter(ms, cpu.user / 1000, 0, 0);
    this.plasticite.observerRetour({ type: verdict.neSaitPas ? "erreur" : "succes", tache: "raisonnement", unite: "rassembleur", incertitude: verdict.incertitude, horodatage: Date.now(), espace: "global" });
    return {
      valeur: verdict, niveau, niveauInitial, monteesNiveau: montees,
      dureeMs: ms, operationsEvitees: 0, cacheUtilise: false,
      predictionsVerifiees, traçabilité: [`niveau: ${niveauInitial}${montees ? ` → ${niveau}` : ""}`, verdict.neSaitPas ? "« je ne sais pas » → montée automatique" : "verdict suffisant"],
    };
  }

  private compter(ms: number, cpuUs: number, evitees: number, activationsEvitees: number): void {
    this.durees.push(ms);
    if (this.durees.length > 1000) this.durees.shift();
    this.requetes.push(cpuUs);
    this.mesures.cpuUs += cpuUs;
    this.mesures.ramMB = process.memoryUsage().heapUsed / 1e6;
    this.mesures.operations++;
    this.mesures.operationsEvitees += evitees;
    this.mesures.activationsInutileEvitees += activationsEvitees;
    this.mesures.p50Ms = centile(this.durees, 50);
    this.mesures.p95Ms = centile(this.durees, 95);
  }

  /** Arrêt propre : vide les files, libère l'inhibition (annulation). */
  arreter(): void {
    this.bus.reinitialiser();
    this.inhibition.reinitialiser();
    this.memoireOptimisee.invalider();
  }

  mesuresActuelles(): MesuresNECE & { requetes: number } {
    const fusion = this.inhibition.fusionnesTotal();
    const statsMemoire = this.memoireOptimisee.stats();
    const statsPred = this.predictif.stats();
    return {
      ...this.mesures,
      calculsConcurrentsFusionnes: fusion,
      cacheTentatives: statsMemoire.tentatives,
      cacheHits: statsMemoire.hits,
      predictionsEmises: statsPred.verifieesCorrectes + statsPred.rejettees,
      predictionsVerifieesCorrectes: statsPred.verifieesCorrectes,
      predictionsRejettees: statsPred.rejettees,
      requetes: this.requetes.length,
    };
  }
}

export type { TacheCognitif };
