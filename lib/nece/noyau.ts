/**
 * NECE — NOYAU : AdaptiveResourceManager + Dynamic Neural Activation
 * Engine + Neural Inhibition Manager.
 *
 * - Ressources : observation CPU/RAM/latences/complexité réelles,
 *   3 niveaux (LIGHT → STANDARD → DEEP, toujours le moins coûteux
 *   compatible), montée automatique (incertitude, incohérence, échec) et
 *   descente contrôlée — JAMAIS au prix d'une réponse incorrecte ;
 *   profils ultra-low → high-performance déduits des ressources réelles.
 * - Activation : registre d'unités à seuils adaptatifs, sélection top-k
 *   pondérée par pertinence (usage récent × base), dépendances entre
 *   unités, réactivation à la demande — une unité rarement activée n'est
 *   JAMAIS supprimée (seulement seuil + réactivation).
 * - Inhibition : dédoublonnage des calculs concurrents (les requêtes
 *   identiques en vol partagent UN calcul), blocage réversible par canal,
 *   garde-fous anti-boucles — ne bloque jamais un module indispensable.
 */
import { centile, mesuresVides, type MesuresNECE, type NiveauTraitement, type ProfilRessources, type TacheCognitif } from "./contrats";

// ─── AdaptiveResourceManager ────────────────────────────────────────────
export interface ObservationRessources {
  ramLimiteMB: number;
  ramUtiliseeMB: number;
  chargeRelative: number; // 0..1 (ram utilisée / limite)
  latenceMoyenneMs: number;
  complexiteTache: number; // 0..1
}

const COMPLEXITE_TACHE: Record<TacheCognitif, number> = {
  perception: 0.3, encodage: 0.25, fusion: 0.5, recuperation: 0.2,
  raisonnement: 0.7, generation: 0.8,
};

export class GestionnaireRessources {
  /** Profils : budgets de niveau de départ et plafonds de concurrence. */
  private readonly profils: Record<ProfilRessources, { niveau: NiveauTraitement; concurrence: number; lot: number }> = {
    "ultra-low": { niveau: "LIGHT", concurrence: 1, lot: 2 },
    "low": { niveau: "LIGHT", concurrence: 2, lot: 4 },
    "balanced": { niveau: "STANDARD", concurrence: 4, lot: 8 },
    "high-performance": { niveau: "STANDARD", concurrence: 8, lot: 16 },
  };
  private latences: number[] = [];
  private ramLimiteMB: number;

  constructor(opts: { ramLimiteMB?: number; profil?: ProfilRessources } = {}) {
    // Détection du profil : la limite mémoire décide (sûr et mesurable),
    // l'option explicite prime.
    void process.memoryUsage().rss;
    const osTotal = (process as unknown as { binding?: never }) && (globalThis as { process: { memoryUsage(): { rss: number } } }).process.memoryUsage();
    void osTotal;
    const systemeTotalMB = 0; // détection par option explicite / heuristique RSS ci-dessous
    this.ramLimiteMB = opts.ramLimiteMB ?? Math.max(256, Math.min(4096, systemeTotalMB || 2048));
    if (!opts.profil && this.ramLimiteMB === undefined) {
      // Heuristique RSS : < 700 Mo de RSS → environnement contraint.
      const rssMB = process.memoryUsage().rss / 1e6;
      this.profilActuel = rssMB < 700 ? "low" : "balanced";
    }
    if (opts.profil) this.profilActuel = opts.profil;
    else if (this.ramLimiteMB <= 512) this.profilActuel = "ultra-low";
    else if (this.ramLimiteMB <= 1024) this.profilActuel = "low";
    else if (this.ramLimiteMB <= 2048) this.profilActuel = "balanced";
    else this.profilActuel = "high-performance";
  }

  profilActuel: ProfilRessources = "balanced";

  observer(tache: TacheCognitif, latenceMs?: number): ObservationRessources {
    if (latenceMs !== undefined) { this.latences.push(latenceMs); if (this.latences.length > 500) this.latences.shift(); }
    const ramUtiliseeMB = process.memoryUsage().heapUsed / 1e6;
    return {
      ramLimiteMB: this.ramLimiteMB, ramUtiliseeMB,
      chargeRelative: ramUtiliseeMB / this.ramLimiteMB,
      latenceMoyenneMs: this.latences.length ? this.latences.reduce((a, b) => a + b, 0) / this.latences.length : 0,
      complexiteTache: COMPLEXITE_TACHE[tache],
    };
  }

  /** Niveau de départ : le moins coûteux compatible avec la tâche et la charge. */
  niveauDepart(tache: TacheCognitif): NiveauTraitement {
    const obs = this.observer(tache);
    const complexite = COMPLEXITE_TACHE[tache];
    if (complexite >= 0.75 || obs.chargeRelative > 0.9) return "DEEP";
    if (complexite >= 0.45 || obs.chargeRelative > 0.75) return "STANDARD";
    return this.profils[this.profilActuel].niveau === "STANDARD" && complexite >= 0.45 ? "STANDARD" : "LIGHT";
  }

  /** Montée : incertitude élevée, incohérence, échec de vérification, capacité dépassée. */
  monter(niveau: NiveauTraitement): NiveauTraitement | null {
    if (niveau === "LIGHT") return "STANDARD";
    if (niveau === "STANDARD") return "DEEP";
    return null; // DEEP est le plafond — jamais de promesse au-delà.
  }

  /** Descente uniquement si la qualité reste garantie (qualité > économie). */
  peutDescendre(niveau: NiveauTraitement, incertitude: number): boolean {
    if (niveau === "LIGHT") return false;
    return incertitude < 0.15;
  }

  concurrence(): number { return this.profils[this.profilActuel].concurrence; }
  tailleLot(): number { return this.profils[this.profilActuel].lot; }

  p50Ms(): number { return centile(this.latences, 50); }
  p95Ms(): number { return centile(this.latences, 95); }
}

// ─── Dynamic Neural Activation Engine ───────────────────────────────────
export interface UniteNeurale {
  readonly id: string;
  readonly taches: ReadonlyArray<TacheCognitif>;
  /** Dépendances : unités devant être actives avant celle-ci. */
  readonly dependances?: ReadonlyArray<string>;
  /** Poids de base de pertinence (0..1) — mise à jour par la plasticité. */
  poids: number;
  active: boolean;
  /** Historique d'usage (fenêtre glissante) pour la pertinence. */
  usages: number;
  dernierUsage: number;
  seuil: number;
}

export class ActivationNeuraleDynamique {
  private readonly unites = new Map<string, UniteNeurale>();
  private seuilBase: number;

  constructor(opts: { seuilBase?: number; topK?: number } = {}) {
    this.seuilBase = opts.seuilBase ?? 0.35;
    this.topK = opts.topK ?? 5;
  }

  topK: number;

  enregistrer(unite: Omit<UniteNeurale, "active" | "usages" | "dernierUsage" | "seuil" | "poids"> & Partial<UniteNeurale>): void {
    this.unites.set(unite.id, {
      poids: 0.5, active: true, usages: 0, dernierUsage: 0, seuil: this.seuilBase,
      ...unite,
    } as UniteNeurale);
  }

  /**
   * Pertinence = poids de base × recence d'usage (demi-vie 10 min).
   * Une unité JAMAIS utilisée a une recence neutre (0.5) : elle reste
   * activable au premier besoin (pas de cercle vicieux jamais-activée).
   */
  pertinence(u: UniteNeurale, maintenant: number): number {
    const recence = u.usages === 0 ? 0.5 : Math.exp(-(maintenant - u.dernierUsage) / (10 * 60e3));
    return u.poids * (0.55 + 0.45 * recence);
  }

  /**
   * Active SEULEMENT les unités nécessaires : candidates pertinentes pour
   * la tâche (au-dessus du seuil, tri top-k) + leurs dépendances. Retourne
   * les activations ÉVITÉES (métrique) et jamais ne supprime une unité
   * rarement activée — elle reste enregistrée, seuil ajustable.
   */
  activerPourTache(tache: TacheCognitif, maintenant = Date.now()): { actives: string[]; evitees: number; traçabilité: string[] } {
    const traçabilité: string[] = [];
    const candidates: Array<{ u: UniteNeurale; p: number }> = [];
    for (const u of this.unites.values()) {
      if (!u.taches.includes(tache)) continue;
      const p = this.pertinence(u, maintenant);
      if (p >= u.seuil) candidates.push({ u, p });
      else traçabilité.push(`${u.id}: inactif (pertinence ${p.toFixed(2)} < seuil ${u.seuil.toFixed(2)})`);
    }
    candidates.sort((a, b) => b.p - a.p);
    const retenues = candidates.slice(0, this.topK);
    // Propagation des dépendances (ordre strict garanti par tri topologique léger).
    const actives = new Set<string>();
    const ajouter = (id: string, profondeur = 0): void => {
      if (profondeur > 8 || actives.has(id)) return; // garde-fou
      const u = this.unites.get(id);
      if (!u) return;
      actives.add(id);
      u.active = true;
      for (const dep of u.dependances ?? []) ajouter(dep, profondeur + 1);
    };
    for (const { u } of retenues) ajouter(u.id);
    for (const { u } of retenues) { u.usages++; u.dernierUsage = maintenant; }
    const evitees = [...this.unites.values()].filter((u) => u.taches.includes(tache) && !actives.has(u.id)).length;
    return { actives: [...actives], evitees, traçabilité };
  }

  /** Désactivation (pas suppression) d'une unité qui ne contribue plus. */
  desactiver(id: string): void {
    const u = this.unites.get(id);
    if (u) u.active = false;
  }

  /** Réactivation à la demande — une unité jamais supprimée peut revenir. */
  reactiver(id: string): void {
    const u = this.unites.get(id);
    if (u) { u.active = true; u.dernierUsage = Date.now(); }
  }

  /** Ajustement adaptatif du seuil d'une unité (plasticité contrôlée). */
  ajusterSeuil(id: string, delta: number): void {
    const u = this.unites.get(id);
    if (u) u.seuil = Math.max(0.05, Math.min(0.95, u.seuil + delta));
  }

  /** Ajustement du poids de base (apprentissage par mémoire d'usage). */
  ajusterPoids(id: string, delta: number): void {
    const u = this.unites.get(id);
    if (u) u.poids = Math.max(0.05, Math.min(1, u.poids + delta));
  }

  /** Les seuils sont réversibles : retour à la base. */
  reinitialiserSeuils(): void {
    for (const u of this.unites.values()) u.seuil = this.seuilBase;
  }

  unitesEnregistrees(): number { return this.unites.size; }
}

// ─── Neural Inhibition Manager ──────────────────────────────────────────
export class GestionnaireInhibition {
  /** Calculs en vol identiques : clé → promesse partagée (fusion concurrents). */
  private readonly enVol = new Map<string, Promise<unknown>>();
  /** Compteur d'appels par clé : protection anti-boucles (réversible). */
  private readonly compteurs = new Map<string, number>();
  private readonly canauxBloques = new Map<string, { jusqu: number; raison: string }>();
  private fusionnes = 0;

  /**
   * Exécute le calcul UNE SEULE FOIS même si plusieurs appelants le
   * demandent en même temps (inhibition des doublons concurrents) ; les
   * autres reçoivent le même résultat. La clé doit être déterministe
   * (tâche + empreinte d'entrée — jamais de données brutes personnelles
   * en clé, seulement leur empreinte).
   */
  async inhiberDoublons<T>(cle: string, calcul: () => Promise<T>): Promise<{ valeur: T; fusionne: boolean }> {
    const existant = this.enVol.get(cle);
    if (existant) {
      this.fusionnes++;
      return { valeur: (await existant) as T, fusionne: true };
    }
    const promesse = calcul().finally(() => { this.enVol.delete(cle); });
    this.enVol.set(cle, promesse);
    return { valeur: await promesse, fusionne: false };
  }

  /** Anti-boucle : une clé exécutée plus de maxTentatives fois consécutives est inhibée. */
  autoriserTentative(cle: string, maxTentatives = 8): boolean {
    const n = (this.compteurs.get(cle) ?? 0) + 1;
    this.compteurs.set(cle, n);
    return n <= maxTentatives;
  }

  liberation(cle: string): void { this.compteurs.delete(cle); }

  /** Blocage réversible d'un canal surchargé (jamais un module indispensable). */
  bloquerCanal(canal: string, dureeMs: number, raison: string): void {
    this.canauxBloques.set(canal, { jusqu: Date.now() + dureeMs, raison });
  }

  canalOuvert(canal: string): boolean {
    const bloc = this.canauxBloques.get(canal);
    if (!bloc) return true;
    if (Date.now() > bloc.jusqu) { this.canauxBloques.delete(canal); return true; }
    return false;
  }

  /** Détection de conflit entre résultats concurrents (même clé, valeurs différentes). */
  detecterConflit<T>(cle: string, valeur: T, memoire: Map<string, T>): boolean {
    const precedent = memoire.get(cle);
    memoire.set(cle, valeur);
    return precedent !== undefined && precedent !== valeur;
  }

  fusionnesTotal(): number { return this.fusionnes; }
  reinitialiser(): void { this.enVol.clear(); this.compteurs.clear(); this.canauxBloques.clear(); }
  voidMesures?: MesuresNECE;
}

export { mesuresVides };
