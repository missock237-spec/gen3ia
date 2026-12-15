/**
 * CACHE MÉMOIRE UNIFIÉ GEN3 (it.169 — amélioration performance des modules
 * et outils).
 *
 * Principe : UNE seule primitive LRU+TTL, isomorphe (client et serveur),
 * sans dépendance, avec statistiques de frappe mesurables. Les outils gen3
 * l'utilisent pour éviter les recalculs coûteux (résolutions de gabarits,
 * réponses d'outils idempotentes, fixtures d'entraînement).
 *
 * CSP-safe : aucune évaluation, aucune global mutable hors le registre
 * nommé ci-dessous (lui-même borné — MAX_CACHES).
 */

export interface OptionsCache {
  /** Nom optionnel : enregistre le cache dans le registre global (monitoring). */
  nom?: string;
  /** Nombre max d'entrées (LRU). Défaut 128. */
  max?: number;
  /** Durée de vie en ms. Défaut 60 000. */
  ttlMs?: number;
  /** Horloge injectable (tests déterministes). Défaut Date.now. */
  maintenant?: () => number;
}

export interface StatsCache {
  nom: string;
  coups: number;
  rates: number;
  evictions: number;
  taille: number;
  /** coups / (coups + rates) en % — 0 si aucun accès. */
  tauxReussite: number;
}

interface EntreeInterne<T> {
  valeur: T;
  expire: number;
}

const MAX_CACHES = 64;

const REGISTRE: Map<string, CacheMemoire<unknown>> = new Map();

export class CacheMemoire<T> {
  private readonly entrees: Map<string, EntreeInterne<T>> = new Map();
  private coups = 0;
  private rates = 0;
  private evictions = 0;

  constructor(private readonly options: OptionsCache = {}) {
    const nom = options.nom;
    if (nom) {
      if (REGISTRE.has(nom)) {
        throw new Error(`cache déjà enregistré : ${nom}`);
      }
      if (REGISTRE.size >= MAX_CACHES) {
        // le registre est un outil de monitoring : borné, repli anonyme
        return;
      }
      REGISTRE.set(nom, this as unknown as CacheMemoire<unknown>);
    }
  }

  private estValide(entree: EntreeInterne<T>, maintenant: number): boolean {
    return entree.expire > maintenant;
  }

  /** Lit la valeur si fraîche — rafraîchit sa position LRU. */
  get(cle: string, empreinte?: string): T | undefined {
    const cleComplete = empreinte ? `${cle}|${empreinte}` : cle;
    const maintenant = (this.options.maintenant ?? Date.now)();
    const entree = this.entrees.get(cleComplete);
    if (!entree || !this.estValide(entree, maintenant)) {
      this.rates += 1;
      if (entree) this.entrees.delete(cleComplete); // expirée : purgée au passage
      return undefined;
    }
    this.coups += 1;
    // LRU : réinsertion en fin de Map (ordre d'utilisation)
    this.entrees.delete(cleComplete);
    this.entrees.set(cleComplete, entree);
    return entree.valeur;
  }

  /** Écrit avec une empreinte optionnelle : les valeurs Changées sont invalidées. */
  set(cle: string, valeur: T, empreinte?: string): void {
    const maintenant = (this.options.maintenant ?? Date.now)();
    const ttl = this.options.ttlMs ?? 60_000;
    const max = this.options.max ?? 128;
    if (max <= 0) return;
    const cleComplete = empreinte ? `${cle}|${empreinte}` : cle;
    while (this.entrees.size >= max) {
      const plusAncienne = this.entrees.keys().next();
      if (plusAncienne.done) break;
      this.entrees.delete(plusAncienne.value);
      this.evictions += 1;
    }
    this.entrees.set(cleComplete, { valeur, expire: maintenant + ttl });
  }

  supprimer(cle: string): boolean {
    return this.entrees.delete(cle);
  }

  vider(): void {
    this.entrees.clear();
  }

  get taille(): number {
    return this.entrees.size;
  }

  stats(): StatsCache {
    const acces = this.coups + this.rates;
    return {
      nom: this.options.nom ?? "(anonyme)",
      coups: this.coups,
      rates: this.rates,
      evictions: this.evictions,
      taille: this.entrees.size,
      tauxReussite: acces === 0 ? 0 : Math.round((this.coups / acces) * 100),
    };
  }
}

/** Statistiques de tous les caches nommés (pour /api/perf ou le monitoring). */
export function cachesActifs(): StatsCache[] {
  return Array.from(REGISTRE.values()).map((c) => c.stats());
}

/** Fabrique pratique avec types inférés. */
export function cacheMemoire<T>(options: OptionsCache = {}): CacheMemoire<T> {
  return new CacheMemoire<T>(options);
}
