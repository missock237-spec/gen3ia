/* ------------------------------------------------------------------ */
/* ENTRAÎNEMENT DES IA UTILISATEURS PAR GEN3 — types du domaine          */
/*                                                                      */
/* Mandat utilisateur (2026-12-18) :                                    */
/*  « Un utilisateur envoie son IA dans l'environnement gen3 puis gen3  */
/*   vérifie l'abonnement actuel de l'utilisateur et selon l'abonnement */
/*   il doit entraîner l'IA de l'utilisateur » avec 4 étapes :          */
/*   1. injection de datasets de qualité dans le code source de l'IA ;  */
/*   2. entraînement supervisé en conversation ;                        */
/*   3. examen réel inédit (généralisation, monde virtuel) ;            */
/*   4. verdict de l'utilisateur : continuer ou s'arrêter.              */
/*                                                                      */
/* Contrat d'HONNÊTETÉ (hérité du Training Studio, spec §2/§17) :        */
/*  - chaque étape MESURE réellement (paires réellement apprises par    */
/*    le moteur, scores d'examen réels) — jamais de progression        */
/*    déclarée sans exécution ;                                        */
/*  - le palier de départ d'une IA pré-entraînée ailleurs provient      */
/*    d'un EXAMEN DE NIVEAU réel, pas d'une déclaration ;               */
/*  - la reprise d'une IA déjà connue part du palier ARCHIVÉ, jamais    */
/*    de zéro.                                                          */
/* ------------------------------------------------------------------ */

/** Les 4 étapes du pipeline d'entraînement (mandat). */
export const ETAPES_ENTRAINEMENT = ["injection", "supervision", "examen", "verdict"] as const;
export type EtapeEntrainement = (typeof ETAPES_ENTRAINEMENT)[number];

export const LIBELLES_ETAPES: Record<EtapeEntrainement, string> = {
  injection: "1 · Injection de datasets de qualité dans le code source",
  supervision: "2 · Entraînement supervisé en conversation",
  examen: "3 · Examen réel inédit (généralisation)",
  verdict: "4 · Test utilisateur — continuer ou arrêter",
};

/** Mode d'entraînement : le code source de l'IA est exécuté par gen3
 * (sandbox strict), ou l'IA est entraînée via ses fichiers de poids
 * (délégation au Training Studio GPU — hors périmètre de ce module). */
export const MODES_IA = ["code-source", "poids"] as const;
export type ModeIA = (typeof MODES_IA)[number];

/** Une paire d'entraînement (contrat partagé avec les corpus durables). */
export interface PaireEntrainement {
  motif: string;
  reponse: string;
  theme: string;
}

/** Une question d'examen notée (réponse réelle de l'IA vs attendue). */
export interface QuestionNotee {
  question: string;
  attendu: string;
  reponseIA: string;
  /** Score 0..1 (similarité réelle mesurée par le moteur commun). */
  score: number;
  domaine: string;
  /** TRUE si la question n'appartient à AUCUN corpus entraîné (inédit). */
  inedit: boolean;
}

/** Échelle de maîtrise 0..10 (paliers gen3). */
export type Palier = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

/** Résultat d'un examen réel inédit. */
export interface ResultatExamen {
  /** Nom du générateur d'examen (traçabilité). */
  nom: string;
  date: string;
  questions: QuestionNotee[];
  scoreGlobal: number;
  /** Score par domaine du monde / corpus (traçabilité des lacunes). */
  scoreParDomaine: Record<string, number>;
  /** Palier recalculé depuis le score réel. */
  palierMesure: Palier;
}

/** Décision de l'utilisateur (étape 4 — le verdict lui appartient). */
export interface VerdictUtilisateur {
  decision: "continuer" | "arreter";
  date: string;
  notes?: string;
  /** Palier atteint au moment du verdict. */
  palierApres: Palier;
}

/** Mesures réelles d'une étape exécutée. */
export interface MesuresEtape {
  etape: EtapeEntrainement;
  date: string;
  /** Étape 1 : paires réellement injectées dans le code source. */
  pairesInjectees?: number;
  octetsCodeGenere?: number;
  /** Étape 2 : paires supervisées + restitution mesurée avant/après. */
  pairesSupervisees?: number;
  restitutionAvant?: number;
  restitutionApres?: number;
  /** Étape 3 : score d'examen réel. */
  scoreExamen?: number;
  palierMesure?: Palier;
  /** Sources de qualité réellement utilisées (traçabilité). */
  sources?: string[];
}

/** Statut d'un dossier d'entraînement d'IA utilisateur. */
export type StatutDossier =
  | "nouveau"          // envoyée, niveau initial à mesurer
  | "en-cours"         // étapes 1-3 en cours
  | "attente-verdict"  // étape 3 faite, l'utilisateur doit tester
  | "termine"          // verdict « arrêter » — palier final archivé
  | "pause";           // verdict « continuer » en attente de budget

/** DOSSIER D'ENTRAÎNEMENT — l'historique complet d'une IA utilisateur.
 * La clé de reprise est l'EMPREINTE du code source (sha256) : si la même
 * IA revient, gen3 la reconnaît et repart du palier archivé. */
export interface DossierEntrainementIA {
  id: string;
  /** Empreinte sha256 du code source (identité durable de l'IA). */
  empreinte: string;
  nom: string;
  mode: ModeIA;
  dateEnvoi: string;
  dateMaj: string;
  /** Vrai si l'utilisateur a déclaré un entraînement antérieur ailleurs. */
  entrainementExterne: boolean;
  /** Palier mesuré À L'ARRIVÉE (test de niveau réel si externe, sinon 0). */
  palierDepart: Palier;
  /** Palier courant (le meilleur mesuré). */
  palierCourant: Palier;
  statut: StatutDossier;
  etapeActuelle: EtapeEntrainement;
  /** Niveau d'abonnement AU MOMENT de chaque exécution (traçabilité). */
  plansUtilises: string[];
  mesures: MesuresEtape[];
  examens: ResultatExamen[];
  verdicts: VerdictUtilisateur[];
  /** Volume cumulé de données injectées (paires). */
  totalPairesInjectees: number;
  /** Volume cumulé supervisé. */
  totalPairesSupervisees: number;
}

/** Réponse du test conversationnel (étape 4). */
export interface ResultatTestIA {
  reponse: string;
  palier: Palier;
  scoreConfiance: number;
}
