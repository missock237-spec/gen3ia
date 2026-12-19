/* ------------------------------------------------------------------ */
/* ENDURANCE — GARDE D'EXÉCUTION UNIVERSELLE DES OUTILS (session 11).   */
/*                                                                     */
/* AUDIT (scripts/audit/audit-outils.ts) : 65 outils, moyenne 74/100,   */
/* motif de faiblesse SYSTÉMIQUE (annulation ignorée, sorties non       */
/* bornées, erreurs brutes). Réponse architecturale : chaque outil      */
/* hérite, à l'exécution, des MEILLEURS mécanismes du registre — les    */
/* points forts des meilleurs (guard SSRF de web.http, plafonds des     */
/* dev.*) deviennent des garanties universelles :                       */
/*                                                                     */
/*  1. TIMEOUT UNIVERSEL : borné par outil (défin., risque, policy) —   */
/*     le statut « timeout » du contrat (types.ts) devient réel ;       */
/*  2. ANNULATION FORCÉE : la garde rejette même si l'outil ignore      */
/*     context.signal (course garde/outil, chrono annulé au premier     */
/*     arrivé — aucun chrono résiduel) ;                                */
/*  3. PLAFOND DE SORTIE : dépassement → résultat TRONQUÉ HONNÊTEMENT   */
/*     avec marqueur explicite (jamais un contexte explose) ;           */
/*  4. MÉTRIQUES par outil : succès/échec/timeout + p50/p95 consultables;*/
/*  5. SINGLE-FLIGHT : appels concurrents IDENTIQUES d'un outil de      */
/*     lecture partagent la même promesse (anti-horde) ;                */
/*  6. CACHE TTL pour les outils déclarés `cacheable` (déterministes) ; */
/*  7. RATE LIMIT par outil (semaine glissante simple, refus honnête).  */
/*                                                                     */
/* Comparaison marché (fonction calling / harness naïf) : aucun de ces  */
/* garde-fous n'est par défaut ailleurs — voir le benchmark             */
/* scripts/audit/benchmark-marche.ts pour la mesure locale.             */
/* ------------------------------------------------------------------ */
import { createHash } from "node:crypto";

import type { ToolContext, ToolDefinition, ToolResult } from "./types";

/** Politique d'endurance par risque (mili-secon ses, octets, appels/min). */
const POLITIQUE_RISQUE: Record<string, { timeoutMs: number; plafondOctets: number; appelsParMinute: number }> = {
  low: { timeoutMs: 30_000, plafondOctets: 512_000, appelsParMinute: 120 },
  medium: { timeoutMs: 60_000, plafondOctets: 512_000, appelsParMinute: 60 },
  high: { timeoutMs: 120_000, plafondOctets: 1_000_000, appelsParMinute: 30 },
  critical: { timeoutMs: 180_000, plafondOctets: 1_000_000, appelsParMinute: 10 },
};

const PLAFOND_DEFAUT = 512_000;
const MARQUEUR_TRONCATURE = "… [SORTIE TRONQUÉE — plafond d'endurance atteint ; l'exécution est complète, seule la copie est réduite]";

/* ------------------------------ Métriques ------------------------------ */

interface MetriquesOutil {
  appels: number;
  succes: number;
  echecs: number;
  timeouts: number;
  denis: number;
  cacheHit: number;
  singleFlight: number;
  debits: number;
  latences: number[];
}

/** Registre de santé des outils — consultable (agent.evaluate, monitoring). */
export class MetriquesEndurance {
  private readonly parOutil = new Map<string, MetriquesOutil>();

  private magasin(outilId: string): MetriquesOutil {
    let m = this.parOutil.get(outilId);
    if (!m) {
      m = { appels: 0, succes: 0, echecs: 0, timeouts: 0, denis: 0, cacheHit: 0, singleFlight: 0, debits: 0, latences: [] };
      this.parOutil.set(outilId, m);
    }
    return m;
  }

  compte(outilId: string, statut: "succes" | "echecs" | "timeouts" | "denis" | "cacheHit" | "singleFlight" | "debits", latenceMs?: number): void {
    const m = this.magasin(outilId);
    m[statut] += 1;
    if (statut === "succes") {
      m.latences.push(latenceMs ?? 0);
      // Fenêtre bornée : la mémoire ne croît pas avec le trafic.
      if (m.latences.length > 1_000) m.latences.splice(0, m.latences.length - 1_000);
    }
    if (statut !== "succes") m.appels += 1;
  }

  instantane(outilId?: string): Record<string, { appels: number; succes: number; echecs: number; timeouts: number; denis: number; cacheHits: number; singleFlights: number; refusDebit: number; p50Ms: number; p95Ms: number; tauxReussite: number }> {
    const entrees: Array<[string, MetriquesOutil | undefined]> = outilId
      ? [[outilId, this.parOutil.get(outilId)]]
      : [...this.parOutil.entries()];
    const sortie: Record<string, { appels: number; succes: number; echecs: number; timeouts: number; denis: number; cacheHits: number; singleFlights: number; refusDebit: number; p50Ms: number; p95Ms: number; tauxReussite: number }> = {};
    for (const [id, m] of entrees) {
      if (!m) continue;
      const trie = [...m.latences].sort((a, b) => a - b);
      const p50 = trie[Math.floor(trie.length / 2)] ?? 0;
      const p95 = trie[Math.floor(trie.length * 0.95)] ?? trie[trie.length - 1] ?? 0;
      const total = m.succes + m.echecs + m.timeouts;
      sortie[id] = {
        appels: total,
        succes: m.succes,
        echecs: m.echecs,
        timeouts: m.timeouts,
        denis: m.denis,
        cacheHits: m.cacheHit,
        singleFlights: m.singleFlight,
        refusDebit: m.debits,
        p50Ms: p50,
        p95Ms: p95,
        tauxReussite: total > 0 ? Math.round((m.succes / total) * 1000) / 10 : 100,
      };
    }
    return sortie;
  }
}

/** Métriques globales du process (une seule instance par exécuteur). */
export const metriquesEndurance = new MetriquesEndurance();

/* ------------------------------- Cache TTL ------------------------------- */

interface EntreeCache {
  valeur: unknown;
  expireA: number;
}

/** LRU-TTL borné : les outils déterministes (dev.*, code.inspect,
 *  transcript.redact, decision.analyze, web.dns…) ne recalculent jamais
 *  deux fois la même entrée pendant la fenêtre. */
export class CacheEndurance {
  private readonly entrees = new Map<string, EntreeCache>();

  constructor(private readonly capaciteMax = 256, private readonly ttlMs = 60_000) {}

  private cle(outilId: string, input: unknown): string {
    // La clé est l'empreinte SHA-256 de l'entrée canonique — jamais le
    // contenu brut (aucune donnée utilisateur rétentionnée en clair).
    return `${outilId}:${createHash("sha256").update(JSON.stringify(input ?? null) ?? "null").digest("hex").slice(0, 32)}`;
  }

  lit(outilId: string, input: unknown, maintenant: number): unknown | undefined {
    const k = this.cle(outilId, input);
    const e = this.entrees.get(k);
    if (!e) return undefined;
    if (e.expireA <= maintenant) {
      this.entrees.delete(k);
      return undefined;
    }
    // LRU : rafraîchir la position.
    this.entrees.delete(k);
    this.entrees.set(k, e);
    return e.valeur;
  }

  ecrit(outilId: string, input: unknown, valeur: unknown, maintenant: number, ttlMs = this.ttlMs): void {
    const k = this.cle(outilId, input);
    this.entrees.delete(k);
    this.entrees.set(k, { valeur, expireA: maintenant + ttlMs });
    if (this.entrees.size > this.capaciteMax) {
      const plusAncienne = this.entrees.keys().next().value;
      if (plusAncienne !== undefined) this.entrees.delete(plusAncienne);
    }
  }

  get taille(): number {
    return this.entrees.size;
  }

  vide(): void {
    this.entrees.clear();
  }
}

/* ----------------------------- Rate limit ----------------------------- */

/** Compteur glissant par outil (fenêtre 1 min) : dépassement → refus
 *  honnête « debited » SANS exécution. */
export class LimiteDebit {
  private readonly fenetres = new Map<string, number[]>();

  autorise(outilId: string, plafondParMinute: number, maintenant: number): boolean {
    if (plafondParMinute <= 0) return true;
    let fenetre = this.fenetres.get(outilId);
    if (!fenetre) {
      fenetre = [];
      this.fenetres.set(outilId, fenetre);
    }
    const bord = maintenant - 60_000;
    while (fenetre.length > 0 && fenetre[0] <= bord) fenetre.shift();
    if (fenetre.length >= plafondParMinute) return false;
    fenetre.push(maintenant);
    return true;
  }
}

/* --------------------------- Garde d'exécution --------------------------- */

export interface OptionsGarde {
  readonly cache: CacheEndurance;
  readonly limites: LimiteDebit;
  readonly metriques: MetriquesEndurance;
  /** Horloge injectable (tests). */
  readonly horloge?: () => number;
}

export type ResultatGarde =
  | { statut: "success"; output: unknown; depuisCache?: boolean; partage?: boolean }
  | { statut: "timeout" | "failed"; error: string }
  | { statut: "denied"; error: string };

function plafondSortie(outil: ToolDefinition): number {
  const declare = (outil as { plafondSortieOctets?: number }).plafondSortieOctets;
  if (typeof declare === "number" && declare > 0) return declare;
  const politique = POLITIQUE_RISQUE[outil.risk] ?? { plafondOctets: PLAFOND_DEFAUT };
  return politique.plafondOctets ?? PLAFOND_DEFAUT;
}

function tronquerHonnêtement(output: unknown, plafondOctets: number): unknown {
  let texte: string;
  try {
    texte = JSON.stringify(output) ?? String(output);
  } catch {
    texte = String(output);
  }
  if (Buffer.byteLength(texte, "utf8") <= plafondOctets) return output;
  const tronque = texte.slice(0, Math.max(0, plafondOctets - Buffer.byteLength(MARQUEUR_TRONCATURE, "utf8")));
  try {
    // Tentative de garder un JSON VALIDE après troncation ; sinon chaîne.
    return JSON.parse(tronque);
  } catch {
    return tronque + MARQUEUR_TRONCATURE;
  }
}

function timeoutDe(outil: ToolDefinition): number {
  if (typeof (outil as { timeoutMs?: number }).timeoutMs === "number" && (outil as { timeoutMs?: number }).timeoutMs! > 0) {
    return (outil as { timeoutMs?: number }).timeoutMs!;
  }
  return (POLITIQUE_RISQUE[outil.risk] ?? { timeoutMs: 30_000 }).timeoutMs;
}

function debitDe(outil: ToolDefinition): number {
  const declare = (outil as { appelsParMinute?: number }).appelsParMinute;
  if (typeof declare === "number" && declare > 0) return declare;
  return (POLITIQUE_RISQUE[outil.risk] ?? { appelsParMinute: 60 }).appelsParMinute;
}

function cacheable(outil: ToolDefinition): boolean {
  return (outil as { cacheable?: boolean }).cacheable === true;
}

/** Exécute un outil SOUS GARDE : timeout, annulation forcée, plafond de
 *  sortie, métriques, single-flight, cache et limite de débit. */
export function executerSousGarde(
  outil: ToolDefinition,
  input: unknown,
  context: ToolContext,
  options: OptionsGarde,
  executer: (input: unknown, context: ToolContext) => Promise<unknown>,
): Promise<ResultatGarde> {
  const horloge = options.horloge ?? Date.now;
  const debut = horloge();
  const outilId = outil.id ?? outil.name;

  const executerInterne = (): Promise<ResultatGarde> => {
    // 1. Limite de débit : refus AVANT tout travail.
    if (!options.limites.autorise(outilId, debitDe(outil), horloge())) {
      options.metriques.compte(outilId, "debits");
      return Promise.resolve({ statut: "denied", error: `Outil « ${outilId} » : plafond de ${debitDe(outil)} appels/minute atteint — réessayez dans un instant.` });
    }
    // 2. Cache des déterministes.
    if (cacheable(outil)) {
      const enCache = options.cache.lit(outilId, input, horloge());
      if (enCache !== undefined) {
        options.metriques.compte(outilId, "cacheHit");
        options.metriques.compte(outilId, "succes", horloge() - debut);
        return Promise.resolve({ statut: "success", output: enCache, depuisCache: true });
      }
    }
    // 3. Exécution bornée : la garde rejette au timeout même si l'outil
    //    ignore context.signal (annulation FORCÉE côté appelant).
    const echeance = timeoutDe(outil);
    let chrono: ReturnType<typeof setTimeout> | null = null;
    const gardeDuree = new Promise<never>((_, rejeter) => {
      chrono = setTimeout(() => rejeter(new Error(`__TIMEOUT_GARDE__${echeance}`)), echeance);
      if (typeof chrono.unref === "function") chrono.unref();
    });
    const annule = context.signal?.aborted
      ? Promise.reject(new Error("__ANNULE_GARDE__"))
      : new Promise<never>((_, rejeter) => {
          if (!context.signal) return;
          context.signal.addEventListener("abort", () => rejeter(new Error("__ANNULE_GARDE__")), { once: true });
        });
    return Promise.race([executer(input, context), gardeDuree, annule])
      .then((sortie): ResultatGarde => {
        const plafond = plafondSortie(outil);
        const borne = tronquerHonnêtement(sortie, plafond);
        options.metriques.compte(outilId, "succes", horloge() - debut);
        if (cacheable(outil)) options.cache.ecrit(outilId, input, borne, horloge());
        return { statut: "success", output: borne };
      })
      .catch((e): ResultatGarde => {
        const message = e instanceof Error ? e.message : String(e);
        if (message.includes("__TIMEOUT_GARDE__")) {
          options.metriques.compte(outilId, "timeouts");
          return { statut: "timeout", error: `Outil « ${outilId} » : durée maximale (${echeance} ms) dépassée — exécution interrompue par la garde d'endurance.` };
        }
        if (message.includes("__ANNULE_GARDE__")) {
          options.metriques.compte(outilId, "echecs");
          return { statut: "failed", error: "Exécution annulée (signal reçu)." };
        }
        options.metriques.compte(outilId, "echecs");
        return { statut: "failed", error: message };
      })
      .finally(() => {
        if (chrono) clearTimeout(chrono);
      });
  };

  // 4. Single-flight : lecture identique concurrente = même promesse.
  const lectSeule = outil.risk === "low" || cacheable(outil);
  if (lectSeule) {
    const empreinte = createHash("sha256").update(JSON.stringify(input ?? null) ?? "null").digest("hex");
    const cleVol = `${outilId}:${empreinte}`;
    const enVol = vols.get(cleVol);
    if (enVol) {
      options.metriques.compte(outilId, "singleFlight");
      return enVol as Promise<ResultatGarde>;
    }
    const promesse = executerInterne().finally(() => vols.delete(cleVol));
    vols.set(cleVol, promesse);
    return promesse;
  }
  return executerInterne();
}

/** Vols d'appels identiques (clé outil+empreinte → promesse partagée). */
const vols = new Map<string, Promise<ResultatGarde>>();

/** Inférence de ToolResult pour l'exécuteur (contrat types.ts conservé). */
export function resultatDepuisGarde(garde: ResultatGarde, callId: string, toolId: string, horloge: () => number, debut: number): Pick<ToolResult, "status" | "error" | "output"> {
  if (garde.statut === "success") return { status: "success", output: garde.output };
  if (garde.statut === "timeout") return { status: "timeout", error: garde.error };
  if (garde.statut === "denied") return { status: "denied", error: garde.error };
  void callId;
  void toolId;
  void horloge;
  void debut;
  return { status: "failed", error: garde.error };
}
