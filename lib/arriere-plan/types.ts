/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — TYPES DU SYSTÈME HYBRIDE (session 10).          */
/*                                                                     */
/* Mandat : gen3 continue de travailler quand l'utilisateur quitte la  */
/* plateforme, actualise la page ou perd Internet ; le résultat revient */
/* DANS LA CONVERSATION. Architecture :                                 */
/*   • PRIORITÉ APPAREIL : la tâche est conduite par l'appareil de      */
/*     l'utilisateur tant qu'il est vivant (bail renouvelé par          */
/*     heartbeat toutes les 15 s, délai de grâce 60 s) ;                */
/*   • REPLI VPS DIRECT : à la soumission, l'app serveur dépose la      */
/*     tâche sur l'ouvrier VPS (enveloppe signée HMAC) qui ne           */
/*     l'EXÉCUTE qu'à l'expiration du bail — si l'appareil meurt, se    */
/*     déconnecte ou ferme l'onglet, le VPS finit le travail sans       */
/*     dépendre d'une future requête ; si l'appareil réussit, la tâche  */
/*     est purgée du VPS avant exécution ;                              */
/*   • PURGE AUTOMATIQUE : dès le résultat livré dans la conversation,  */
/*     l'app demande la purge au VPS ; un TTL de secours purge tout    */
/*     résultat non livré (aucune donnée traitée ne résid sur le VPS).  */
/*   • LIVRAISON : au retour de l'utilisateur (ouverture de la          */
/*     conversation), la route GET balaye, lit le résultat au VPS,      */
/*     l'APPEND au fil (appendMessage) puis purge.                      */
/* ------------------------------------------------------------------ */

/** États d'une tâche d'arrière-plan (machine à états verrouillée). */
export type EtatTache =
  /** Soumise : l'appareil a la priorité, bail non encore ouvert. */
  | "en_attente_appareil"
  /** L'appareil conduit le tour (location/heartbeat actifs). */
  | "en_cours_appareil"
  /** Bail expiré : déléguée à l'ouvrier VPS (exécution locale moteur). */
  | "repli_vps"
  /** Résultat disponible (VPS) — pas encore livré au fil. */
  | "terminee"
  /** Résultat écrit dans la conversation + purge VPS demandée. */
  | "livree"
  /** Annulée par l'utilisateur (purge VPS demandée). */
  | "annulee"
  /** Échec honnête (moteur, repli indisponible…). */
  | "echec";

export interface TacheArrierePlan {
  /** UUID v4 — seul format accepté (aucun chemin de fichier dérivé). */
  readonly id: string;
  readonly conversationId: string;
  /** Question de l'utilisateur (≤ TAILLE_QUESTION_MAX caractères). */
  readonly question: string;
  /** Empreinte sha256 de la clé d'idempotence fournie par le client. */
  readonly idempotenceHash: string;
  readonly createdAt: string;
  updatedAt: string;
  /** ISO — jusqu'à quand l'appareil a la priorité (bail). */
  locationJusqua: string | null;
  etat: EtatTache;
  /** Qui a produit le résultat. */
  executeur: "appareil" | "vps" | null;
  /** Résultat (texte) — supprimé de l'ouvrier VPS après livraison. */
  resultat: string | null;
  dureeMs: number | null;
  /** Raison d'échec/annulation (sanitisée, jamais le payload). */
  erreur: string | null;
  livreeA: string | null;
  /**
   * NUMÉRO D'ORDRE D'ENVOI (session 12 — file d'orchestre) : compteur
   * monotone PAR UTILISATEUR, assigné à la création. La livraison dans la
   * conversation suit STRICTEMENT cet ordre : une tâche terminée attend
   * son tour tant qu'une tâche d'ordre inférieur n'est pas terminale.
   * Les tâches antérieures à la session 12 (sans séquence) sont traitées
   * comme passées (Number.MAX_SAFE_INTEGER dans la comparaison d'ordre).
   */
  sequence?: number;
}

/** Transitions autorisées de la machine à états (tout le reste est refusé). */
export const TRANSITIONS_AUTORISEES: Readonly<Record<EtatTache, readonly EtatTache[]>> = {
  en_attente_appareil: ["en_cours_appareil", "repli_vps", "annulee", "echec"],
  en_cours_appareil: ["en_cours_appareil", "terminee", "repli_vps", "echec", "annulee"],
  repli_vps: ["terminee", "echec", "annulee"],
  terminee: ["livree", "annulee"],
  livree: [],
  annulee: [],
  echec: [],
};

/** Bail de l'appareil : délai de grâce avant le repli VPS. */
export const DELAI_LOCATION_MS = 60_000;
/** Intervalle de heartbeat de l'appareil (renouvelle le bail). */
export const INTERVALLE_LOCATION_MS = 15_000;
/** Taille max d'une question d'arrière-plan (parité route messages). */
export const TAILLE_QUESTION_MAX = 20_000;
/** Plafond de tâches non terminales par utilisateur (anti-abus). */
export const TACHES_ACTIVES_MAX = 20;
/**
 * SIMULTANÉITÉ (session 12) : les tâches d'un utilisateur S'EXÉCUTENT en
 * parallèle — chaque tâche active est conduite indépendamment (bail
 * appareil propre, repli VPS propre). Le plafond ci-dessus borne cette
 * concurrence ; en revanche la LIVRAISON au fil reste STRICTEMENT ordonnée
 * par numéro d'envoi (voir `sequence`) : le résultat de la 3ᵉ demande
 * n'apparaît jamais avant celui de la 2ᵉ, même si elle finit avant.
 */
export const CONCURRENCE_EXECUTION_MAX = TACHES_ACTIVES_MAX;
/** TTL de secours du VPS : un résultat non livré est purgé après ce délai. */
export const TTL_RESULTAT_VPS_MS = 24 * 60 * 60_000;
/** Fenêtre d'acceptation d'une enveloppe signée (anti-rejeu temporel). */
export const FENETRE_SIGNATURE_MS = 5 * 60_000;
/** Timeout d'exécution d'une tâche par l'ouvrier VPS. */
export const TIMEOUT_EXECUTION_VPS_MS = 30_000;
/** Timeout des appels HTTP app → ouvrier VPS. */
export const TIMEOUT_HTTP_VPS_MS = 10_000;
/** Plafond du corps accepté par l'ouvrier (octets, enveloppe comprise). */
export const TAILLE_CORPS_VPS_MAX = 64_000;
/** Plafond de tâches actives dans l'ouvrier VPS (mémoire bornée). */
export const TACHES_OUVRIER_MAX = 200;
