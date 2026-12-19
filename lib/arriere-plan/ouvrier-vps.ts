/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — OUVRIER VPS (session 10).                        */
/*                                                                     */
/* Service Node AUTONOME (aucune dépendance Next) déployé sur le VPS :  */
/* reçoit les tâches déléguées par l'app (enveloppe HMAC), les exécute  */
/* avec le MOTEUR GEN3 injecté, restitue le résultat à l'app, et        */
/* PURGE AUTOMATIQUEMENT toute donnée traitée :                         */
/*   • purge sur demande (« purger ») dès la livraison au fil ;         */
/*   • TTL de secours sur tout résultat non livré (aucune donnée        */
/*     résiduelle) ;                                                    */
/*   • stockage EN MÉMOIRE UNIQUEMENT — rien n'atteint jamais le disque ;*/
/*   • arrêt du service = wipe intégral de la mémoire.                  */
/*                                                                     */
/* Priorité appareil : une tâche soumise porte dateLimiteAppareil ; le  */
/* scrutateur ne l'exécute qu'après cette échéance — si l'app signale    */
/* entre-temps que l'appareil a réussi (« purger », raison=appareil),    */
/* la tâche est supprimée SANS exécution.                               */
/*                                                                     */
/* Durcissement : HMAC obligatoire sur chaque action (anti-rejeu par    */
/* nonce), plafond de taille du corps (413), UUID v4 obligatoire,       */
/* plafond de tâches actives, timeout d'exécution, liaison réseau       */
/* maîtrisée par le lanceur (127.0.0.1 par défaut), logs sans contenu.  */
/* ------------------------------------------------------------------ */
import type { IncomingMessage, ServerResponse } from "node:http";

import { CacheNonces, estIdentifiantTache, verifierEnveloppe } from "./signature";
import {
  TACHES_OUVRIER_MAX,
  TAILLE_CORPS_VPS_MAX,
  TAILLE_QUESTION_MAX,
  TIMEOUT_EXECUTION_VPS_MS,
  TTL_RESULTAT_VPS_MS,
} from "./types";

/** Signature du moteur GEN3 injecté (l'ouvrier n'importe rien de Next). */
export type MoteurVps = (question: string) => Promise<{ texte: string }>;

export interface OptionsOuvrierVps {
  readonly secret: string;
  readonly moteur: MoteurVps;
  /** TTL de secours d'un résultat non livré (ms). */
  readonly ttlResultatMs?: number;
  /** Période du scrutateur (ms) — exécutions dues + purges. */
  readonly delaiScrutateurMs?: number;
  /** Horloge injectable pour les tests. */
  readonly horloge?: () => number;
}

interface EntreeOuvrier {
  readonly tacheId: string;
  readonly conversationId: string;
  readonly userId: string;
  readonly question: string;
  /** Époque ms : l'appareil garde la priorité jusqu'ici. */
  readonly dateLimiteAppareil: number;
  readonly soumiseA: number;
  resultat: { texte: string; dureeMs: number } | null;
  erreur: string | null;
  dateResultat: number | null;
  /** true dès que le moteur est passé (succès OU échec). */
  executee: boolean;
}

export interface OuvrierVps {
  /** Gestionnaire Node brut — le lanceur crée le serveur (liaison maîtrisée). */
  readonly gestionnaire: (req: IncomingMessage, res: ServerResponse) => void;
  /** Exécute les tâches dues + purge (testable manuellement). */
  readonly scrutin: () => Promise<void>;
  /** Purge tout et arrête le scrutateur (arrêt propre = mémoire vidée). */
  readonly arreter: () => void;
  /** Nombre de tâches retenues (diagnostic sans contenu). */
  readonly taille: () => number;
}

function repondre(res: ServerResponse, statut: number, corps: Record<string, unknown>): void {
  const json = JSON.stringify(corps);
  res.writeHead(statut, {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(json);
}

/** Sanitise un message d'erreur moteur : jamais le payload, jamais la stack. */
function raisonErreur(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  return message.replace(/[\r\n]+/g, " ").slice(0, 200);
}

export function creerOuvrierVps(options: OptionsOuvrierVps): OuvrierVps {
  const { secret, moteur } = options;
  if (!secret || secret.length < 16) throw new Error("Secret ouvrier trop court (≥ 16).");
  const ttl = options.ttlResultatMs ?? TTL_RESULTAT_VPS_MS;
  const delaiScrutateur = options.delaiScrutateurMs ?? 5_000;
  const horloge = options.horloge ?? Date.now;
  const nonces = new CacheNonces();
  /** Mémoire SEULE — jamais de disque. */
  const taches = new Map<string, EntreeOuvrier>();
  const enVol = new Set<string>();

  async function executer(entree: EntreeOuvrier): Promise<void> {
    if (entree.executee || enVol.has(entree.tacheId)) return;
    enVol.add(entree.tacheId);
    const debut = horloge();
    // Garde de durée : le chrono est ANNULÉ au premier arrivé (le succès
    // ne laisse jamais un chrono vivant retenir le process).
    let chrono: ReturnType<typeof setTimeout> | null = null;
    const gardeDuree = new Promise<never>((_, rejeter) => {
      chrono = setTimeout(() => rejeter(new Error("timeout moteur")), TIMEOUT_EXECUTION_VPS_MS);
      if (typeof chrono.unref === "function") chrono.unref();
    });
    try {
      const resultat = await Promise.race([moteur(entree.question), gardeDuree]);
      entree.resultat = { texte: String(resultat.texte ?? "").slice(0, 100_000), dureeMs: horloge() - debut };
      entree.erreur = null;
    } catch (e) {
      entree.resultat = null;
      entree.erreur = raisonErreur(e);
    } finally {
      if (chrono) clearTimeout(chrono);
      entree.executee = true;
      entree.dateResultat = horloge();
      enVol.delete(entree.tacheId);
    }
  }

  async function scrutin(): Promise<void> {
    const maintenant = horloge();
    // 1. EXÉCUTIONS DUES : le bail de l'appareil a expiré sans signal.
    for (const entree of taches.values()) {
      if (!entree.executee && entree.dateLimiteAppareil <= maintenant) {
        await executer(entree);
      }
    }
    // 2. PURGES : résultats non livrés au-delà du TTL + tâches stalées.
    for (const [tacheId, entree] of taches) {
      const age = maintenant - (entree.dateResultat ?? entree.soumiseA);
      if (entree.dateResultat !== null && age > ttl) taches.delete(tacheId);
      else if (!entree.executee && maintenant - entree.soumiseA > ttl) taches.delete(tacheId);
      else if (entree.executee && entree.dateResultat === null && age > ttl) taches.delete(tacheId);
    }
  }

  const minuteur = setInterval(() => {
    void scrutin().catch(() => undefined);
  }, delaiScrutateur);
  // Le minuterie ne doit jamais empêcher l'arrêt du process.
  if (typeof minuteur.unref === "function") minuteur.unref();

  async function traiter(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "GET" && req.url?.startsWith("/sante")) {
      repondre(res, 200, { ok: true, actives: taches.size });
      return;
    }
    if (req.method !== "POST" || !req.url || req.url !== "/") {
      repondre(res, 404, { erreur: "route inconnue" });
      return;
    }
    // Corps borné : on refuse AVANT de lire au-delà du plafond (413).
    const longueurDeclaree = Number(req.headers["content-length"] ?? 0);
    if (!Number.isFinite(longueurDeclaree) || longueurDeclaree > TAILLE_CORPS_VPS_MAX) {
      repondre(res, 413, { erreur: "corps trop volumineux" });
      return;
    }
    let brut = "";
    for await (const morceau of req) {
      brut += String(morceau);
      if (brut.length > TAILLE_CORPS_VPS_MAX) {
        repondre(res, 413, { erreur: "corps trop volumineux" });
        return;
      }
    }
    let enveloppe: unknown;
    try {
      enveloppe = JSON.parse(brut);
    } catch {
      repondre(res, 400, { erreur: "JSON invalide" });
      return;
    }
    const verification = verifierEnveloppe(enveloppe, secret, { maintenant: horloge(), nonces });
    if (!verification.ok) {
      repondre(res, 401, { erreur: `signature refusée (${verification.raison})` });
      return;
    }
    const payload = verification.payload;
    const action = payload.action;
    if (action === "soumettre") {
      const tacheId = payload.tacheId;
      const question = payload.question;
      const conversationId = payload.conversationId;
      const userId = payload.userId;
      const dateLimiteAppareil = payload.dateLimiteAppareil;
      if (
        !estIdentifiantTache(tacheId) ||
        typeof conversationId !== "string" ||
        conversationId.length === 0 ||
        conversationId.length > 128 ||
        typeof userId !== "string" ||
        userId.length === 0 ||
        userId.length > 128 ||
        typeof question !== "string" ||
        question.length === 0 ||
        question.length > TAILLE_QUESTION_MAX ||
        typeof dateLimiteAppareil !== "number" ||
        !Number.isFinite(dateLimiteAppareil)
      ) {
        repondre(res, 400, { erreur: "payload invalide" });
        return;
      }
      if (taches.size >= TACHES_OUVRIER_MAX && !taches.has(tacheId)) {
        repondre(res, 503, { erreur: "capacité ouvrière atteinte" });
        return;
      }
      const existante = taches.get(tacheId);
      if (existante) {
        // Idempotent : la même tâche renvoyée, jamais exécutée deux fois.
        repondre(res, 200, { etat: existante.executee ? "executee" : "retenue" });
        return;
      }
      const entree: EntreeOuvrier = {
        tacheId,
        conversationId,
        userId,
        question,
        dateLimiteAppareil,
        soumiseA: horloge(),
        resultat: null,
        erreur: null,
        dateResultat: null,
        executee: false,
      };
      taches.set(tacheId, entree);
      if (dateLimiteAppareil <= horloge()) await executer(entree);
      repondre(res, 200, { etat: entree.executee ? "executee" : "retenue" });
      return;
    }
    if (action === "lire") {
      const tacheId = payload.tacheId;
      if (!estIdentifiantTache(tacheId)) {
        repondre(res, 400, { erreur: "payload invalide" });
        return;
      }
      const entree = taches.get(tacheId);
      if (!entree) {
        // Absente = purgée ou jamais soumise : même réponse (pas de sondage
        // d'existence — même convention que le dépôt chat).
        repondre(res, 200, { etat: "absente" });
        return;
      }
      repondre(res, 200, {
        etat: entree.executee ? "executee" : "retenue",
        resultat: entree.resultat,
        erreur: entree.erreur,
      });
      return;
    }
    if (action === "purger") {
      const tacheId = payload.tacheId;
      if (!estIdentifiantTache(tacheId)) {
        repondre(res, 400, { erreur: "payload invalide" });
        return;
      }
      const existait = taches.delete(tacheId);
      repondre(res, 200, { purger: true, existait });
      return;
    }
    repondre(res, 400, { erreur: "action inconnue" });
  }

  const gestionnaire = (req: IncomingMessage, res: ServerResponse): void => {
    void traiter(req, res).catch(() => {
      if (!res.headersSent) repondre(res, 500, { erreur: "incident interne" });
      else res.end();
    });
  };

  return {
    gestionnaire,
    scrutin,
    arreter: () => {
      clearInterval(minuteur);
      taches.clear(); // ARRÊT = WIPE : aucune donnée traitée ne résid.
      enVol.clear();
    },
    taille: () => taches.size,
  };
}
