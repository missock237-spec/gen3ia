/**
 * NECE — OPTIMISATION : NeuralEventBus + PredictiveEngine +
 * MemoryAccessOptimizer + TemporalSynchronizationEngine.
 *
 * - Événements : file à priorités, déduplication par empreinte,
 *   propagation contrôlée (profondeur + anti-boucle par empreinte déjà
 *   vue), regroupement par canal, traçabilité complète.
 * - Prédiction : séquences récurrentes (transitions observées), cache de
 *   résultats avec SCORE DE CONFIANCE + DURÉE DE VALIDITÉ + CONDITION
 *   D'INVALIDATION + vérification (empreinte d'entrée) ; sous confiance
 *   insuffisante → CALCUL RÉEL. Une prédiction n'est jamais une vérité.
 * - Mémoire : récupération CIBLÉE (dédup des requêtes identiques en
 *   fenêtre courte, réutilisation des représentations) au-dessus de la
 *   mémoire GUNCA existante — aucun nouveau magasin.
 * - Synchronisation : séparation indépendantes / parallélisables /
 *   dépendantes / ordre strict (flux AV), timeout par étape (détection de
 *   blocage), annulation propre par signal.
 */
import { hash32NECE } from "./contrats-internes";

// ─── NeuralEventBus ─────────────────────────────────────────────────────
export type PrioriteEvenement = "haute" | "normale" | "basse";

export interface EvenementNeuronal {
  readonly id: string;
  readonly canal: string;
  readonly type: string;
  readonly priorite: PrioriteEvenement;
  readonly charge: Readonly<Record<string, unknown>>;
  readonly empreinte: string;
  readonly empreinteChaine: string; // empreinte des émetteurs (anti-boucle)
  readonly horodatage: number;
}

interface Abonnement {
  canal: string;
  rappel: (e: EvenementNeuronal) => Promise<void> | void;
}

export class BusEvenementsNeuronaux {
  private readonly abonnements: Abonnement[] = [];
  private readonly file: Array<EvenementNeuronal & { seq: number }> = [];
  private readonly vus = new Set<string>();
  private readonly historique: Array<{ id: string; canal: string; type: string; ms: number }> = [];
  private seq = 0;
  /** Garde-fous : jamais de boucle infinie. */
  readonly profondeurChaineMax = 3;
  readonly tailleFileMax = 2000;

  abonner(canal: string, rappel: Abonnement["rappel"]): () => void {
    const a: Abonnement = { canal, rappel };
    this.abonnements.push(a);
    return () => { const i = this.abonnements.indexOf(a); if (i >= 0) this.abonnements.splice(i, 1); };
  }

  /**
   * Émet un événement : déduplication (empreinte déjà vue → ignoré),
   * anti-boucle (chaîne d'émetteurs > profondeur max → ignoré), file à
   * priorités, regroupement par canal au traitement.
   */
  emettre(e: Omit<EvenementNeuronal, "id" | "empreinte" | "horodatage" | "empreinteChaine"> & { empreinteChaine?: string }): EvenementNeuronal | null {
    const empreinte = hash32NECE(JSON.stringify([e.canal, e.type, e.charge]));
    if (this.vus.has(empreinte)) return null; // déjà diffusé → rien à faire
    const chaine = e.empreinteChaine ?? "";
    if (chaine.split(">").length > this.profondeurChaineMax) return null; // boucle potentielle
    if (this.file.length >= this.tailleFileMax) this.file.shift(); // saturation : éviction FIFO
    const evenement: EvenementNeuronal & { seq: number } = {
      id: `ev-${++this.seq}`,
      empreinte,
      empreinteChaine: chaine ? `${chaine}>${empreinte}` : empreinte,
      horodatage: Date.now(),
      seq: ++this.seq,
      ...e,
    };
    this.vus.add(empreinte);
    if (this.vus.size > 50000) this.vus.clear(); // bornage mémoire
    const priorites: Record<PrioriteEvenement, number> = { haute: 0, normale: 1, basse: 2 };
    this.file.push(evenement);
    this.file.sort((a, b) => priorites[a.priorite] - priorites[b.priorite] || a.seq - b.seq);
    return evenement;
  }

  /** Traite la file (regroupée par canal) — mesuré, jamais bloquant indéfiniment. */
  async traiter(maxEvenements = 100): Promise<{ traites: number; deduplies: number; abonnes: number }> {
    let traites = 0;
    const fileInitiale = this.file.length;
    const lot = this.file.splice(0, maxEvenements);
    // Regroupement par canal : un abonné voit au plus tous ses événements d'un coup.
    const parCanal = new Map<string, Array<EvenementNeuronal>>();
    for (const e of lot) {
      const l = parCanal.get(e.canal) ?? [];
      l.push(e);
      parCanal.set(e.canal, l);
    }
    for (const [canal, evenements] of parCanal) {
      for (const a of this.abonnements.filter((x) => x.canal === canal)) {
        for (const e of evenements) {
          const t0 = performance.now();
          try { await a.rappel(e); } catch { /* fail-soft : un abonné en erreur n'arrête pas le bus */ }
          this.historique.push({ id: e.id, canal, type: e.type, ms: performance.now() - t0 });
          traites++;
          if (this.historique.length > 1000) this.historique.shift();
        }
      }
    }
    return { traites, deduplies: fileInitiale - lot.length + (fileInitiale === 0 ? 0 : 0), abonnes: this.abonnements.length };
  }

  tailleFile(): number { return this.file.length; }
  historiqueRecent(): ReadonlyArray<{ id: string; canal: string; type: string; ms: number }> { return this.historique; }
  reinitialiser(): void { this.vus.clear(); this.file.length = 0; this.historique.length = 0; }
}

// ─── PredictiveEngine ───────────────────────────────────────────────────
export interface PredictionCache<T> {
  readonly cle: string;
  readonly valeur: T;
  readonly confiance: number; // 0..1
  readonly expireLe: number;
  /** Condition d'invalidation : empreinte des entrées dépendantes. */
  readonly empreinteEntree: string;
  readonly module: string;
}

export class MoteurPredictif {
  private readonly cache = new Map<string, PredictionCache<unknown>>();
  /** Transitions observées module A → module B (fréquences). */
  private readonly transitions = new Map<string, number>();
  private verifieesCorrectes = 0;
  private rejettees = 0;
  /** Seuil : sous cette confiance, le calcul RÉEL est fait. */
  seuilConfiance = 0.7;

  /** Apprend les séquences récurrentes (observations réelles de routage). */
  observerSequence(modules: ReadonlyArray<string>): void {
    for (let i = 0; i + 1 < modules.length; i++) {
      const cle = `${modules[i]}→${modules[i + 1]}`;
      this.transitions.set(cle, (this.transitions.get(cle) ?? 0) + 1);
    }
  }

  /** Module suivant probable (score normalisé 0..1 = fréquence relative). */
  predireSuivant(module: string): { module: string; confiance: number } | null {
    let meilleur: { cle: string; n: number } | null = null;
    let total = 0;
    for (const [cle, n] of this.transitions) {
      if (!cle.startsWith(`${module}→`)) continue;
      total += n;
      if (!meilleur || n > meilleur.n) meilleur = { cle, n };
    }
    if (!meilleur || total === 0) return null;
    const confiance = meilleur.n / total;
    if (confiance < this.seuilConfiance) { this.rejettees++; return null; } // insuffisant → calcul réel
    return { module: meilleur.cle.split("→")[1], confiance };
  }

  /**
   * Réutilise un résultat si valide (TTL + empreinte d'entrée identique).
   * La validité est GARANTIE par : empreinte identique + non-expiré. Le
   * score de confiance informe le log, pas la vérité.
   */
  reutiliser<T>(cle: string, empreinteEntree: string): { valeur: T; confiance: number } | null {
    const p = this.cache.get(cle) as PredictionCache<T> | undefined;
    if (!p) return null;
    if (Date.now() > p.expireLe || p.empreinteEntree !== empreinteEntree) {
      this.cache.delete(cle); // invalidation (TTL ou entrée changée)
      this.rejettees++;
      return null;
    }
    this.verifieesCorrectes++;
    return { valeur: p.valeur, confiance: p.confiance };
  }

  /** Mémorise un résultat calculé (confiance mesurée par l'appelant). */
  memoriser<T>(cle: string, valeur: T, opts: { confiance: number; ttlMs: number; empreinteEntree: string; module: string }): void {
    if (this.cache.size > 5000) {
      // Éviction des plus anciens.
      const plusAnciens = [...this.cache.entries()].sort((a, b) => a[1].expireLe - b[1].expireLe).slice(0, 500);
      for (const [k] of plusAnciens) this.cache.delete(k);
    }
    this.cache.set(cle, { cle, valeur, confiance: opts.confiance, expireLe: Date.now() + opts.ttlMs, empreinteEntree: opts.empreinteEntree, module: opts.module });
  }

  reinitialiser(): void { this.cache.clear(); this.transitions.clear(); this.verifieesCorrectes = 0; this.rejettees = 0; }
  stats(): { cacheTaille: number; transitions: number; verifieesCorrectes: number; rejettees: number } {
    return { cacheTaille: this.cache.size, transitions: this.transitions.size, verifieesCorrectes: this.verifieesCorrectes, rejettees: this.rejettees };
  }
}

// ─── MemoryAccessOptimizer ──────────────────────────────────────────────
interface EntreeAccesMemoire {
  valeur: unknown;
  expireLe: number;
}

export class OptimisateurAccesMemoire {
  /** Cache de récupération : identique en fenêtre courte → réutilisé. */
  private readonly recents = new Map<string, EntreeAccesMemoire>();
  private tentatives = 0;
  private hits = 0;
  readonly fenetreMs: number;

  constructor(opts: { fenetreMs?: number; tailleMax?: number } = {}) {
    this.fenetreMs = opts.fenetreMs ?? 2000;
    this.tailleMax = opts.tailleMax ?? 500;
  }

  tailleMax: number;

  /** Empreinte de requête (jamais la question brute — confidentialité). */
  static cleRequete(question: string, espace: string, proprietaire: string, k: number): string {
    return hash32NECE(JSON.stringify([espace, proprietaire, k, question])) + "";
  }

  /** Retourne le résultat en cache si frais, sinon null (récupération réelle). */
  reutiliser(cle: string): { valeur: unknown } | null {
    this.tentatives++;
    const e = this.recents.get(cle);
    if (!e) return null;
    if (Date.now() > e.expireLe) { this.recents.delete(cle); return null; }
    this.hits++;
    return { valeur: e.valeur };
  }

  memoriser(cle: string, valeur: unknown): void {
    if (this.recents.size >= this.tailleMax) {
      const premiere = this.recents.keys().next().value;
      if (premiere !== undefined) this.recents.delete(premiere);
    }
    this.recents.set(cle, { valeur, expireLe: Date.now() + this.fenetreMs });
  }

  /** Invalidation explicite (mémoire consolidée modifiée). */
  invalider(): void { this.recents.clear(); }

  stats(): { tentatives: number; hits: number; taux: number } {
    return { tentatives: this.tentatives, hits: this.hits, taux: this.tentatives ? this.hits / this.tentatives : 0 };
  }
}

// ─── TemporalSynchronizationEngine ──────────────────────────────────────
export interface EtapeSync<T = unknown> {
  readonly id: string;
  readonly dependances: ReadonlyArray<string>;
  /** Ordre strict requis (flux AV : l'audio d'une fenêtre suit sa vidéo). */
  readonly ordreStrict?: boolean;
  readonly executer: (signal: AbortSignal, resultats: ReadonlyMap<string, unknown>) => Promise<T>;
  readonly timeoutMs?: number;
}

export class SynchronisationTemporelle {
  /**
   * Exécute les étapes : indépendantes EN PARALLÈLE (limité), dépendantes
   * APRÈS leurs prérequis, ordre strict respecté (séquence), timeout par
   * étape = détection de blocage, annulation propre par signal.
   */
  async executer<T = unknown>(etapes: ReadonlyArray<EtapeSync<T>>, opts: { signal?: AbortSignal; concurrence?: number } = {}): Promise<Map<string, T>> {
    const resultats = new Map<string, T>();
    const restantes = new Set(etapes.map((e) => e.id));
    const etapesParId = new Map(etapes.map((e) => [e.id, e]));
    const annule = (): boolean => opts.signal?.aborted ?? false;
    // Ordre strict : les étapes AV triées par ordre de déclaration dans leur groupe.
    while (restantes.size > 0) {
      if (annule()) throw new Error("synchronisation annulée");
      const pretes = etapes.filter((e) => restantes.has(e.id) && e.dependances.every((d) => resultats.has(d)));
      if (pretes.length === 0) throw new Error(`dépendances cycliques ou blocage : ${[...restantes].join(", ")}`);
      // Indépendantes → parallèles (limitées par concurrence), ordre strict → séquence.
      const strictes = pretes.filter((e) => e.ordreStrict);
      const libres = pretes.filter((e) => !e.ordreStrict);
      if (libres.length > 0) {
        const lot = libres.slice(0, Math.max(1, opts.concurrence ?? 4));
        await Promise.all(lot.map(async (e) => {
          resultats.set(e.id, await this.executerEtape(e, opts.signal, resultats));
          restantes.delete(e.id);
        }));
      } else {
        // Séquence stricte : la première étape stricte uniquement.
        const e = strictes[0]!;
        resultats.set(e.id, await this.executerEtape(e, opts.signal, resultats));
        restantes.delete(e.id);
      }
      void etapesParId;
    }
    return resultats;
  }

  private async executerEtape<T>(e: EtapeSync<T>, signal: AbortSignal | undefined, resultats: ReadonlyMap<string, unknown>): Promise<T> {
    const timeoutMs = e.timeoutMs ?? 10000;
    return await Promise.race([
      e.executer(signal ?? new AbortController().signal, resultats),
      new Promise<never>((_, rejeter) => setTimeout(() => rejeter(new Error(`étape ${e.id} bloquée (timeout ${timeoutMs}ms)`)), timeoutMs)),
    ]);
  }
}
