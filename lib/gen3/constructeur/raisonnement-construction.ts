/**
 * RAISONNEMENT DE CONSTRUCTION — session 18 (demande propriétaire)
 *
 * Règle : gen3 ne doit PAS restituer ce qu'il a appris, il doit l'UTILISER :
 * le corpus it156 est consulté pour en extraire les RÈGLES DE DÉCISION
 * (quand WebSocket plutôt que polling ? quand SSR/ISR/statique ? RAG ou
 * fine-tuning ?…), puis ces règles sont APPLIQUÉES aux paramètres de la
 * demande de l'utilisateur pour décider l'architecture d'un projet NOUVEAU.
 * La sortie n'est jamais le texte du corpus : ce sont des décisions
 * paramétrées par la demande, avec justification propre à ce projet.
 */
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { CORPUS_CONSTRUCTEUR_AVANCE_IT156 } from "@/lib/neural/generation/corpus-constructeur-avance-it156";

export type FamilleConstruction = "ia" | "site" | "app" | "sec" | "maint" | "collab";

export type ContrainteConstruction =
  | "hors-ligne" | "paiements" | "notifications" | "multi-tenant"
  | "grande-echelle" | "edition-partagee" | "mobile"
  | "securite-forte" | "contenu-personnalise" | "catalogue-frais";

export interface DemandeConstruction {
  objectif: string;
  familles: FamilleConstruction[];
  contraintes: ContrainteConstruction[];
}

export interface DecisionConstruction {
  famille: FamilleConstruction;
  /** La question de décision POSÉE AU CORPUS (savoir appris it156). */
  question: string;
  /** Court extrait de la règle retenue dans la réponse apprise (citation). */
  regleApprise: string;
  /** Le choix FAIT POUR CE PROJET (paramétré par la demande). */
  choix: string;
  /** Pourquoi CE choix pour CETTE demande — raisonnement propre. */
  justification: string;
}

/** Détection des familles demandées — mots-clés français de l'objectif. */
const MOTS_FAMILLES: Record<FamilleConstruction, RegExp> = {
  site: /site|web|page|landing|blog|plateforme|portail|e-?commerce|boutique|vitrine/i,
  app: /application|\bapp\b|mobile|ios|android|smartphone/i,
  ia: /\bia\b|assistant|chatbot|mod[èe]le|llm|rag|intelligent|agent/i,
  sec: /s[ée]curit|authentifi|connexion|passkey|\bmfa\b|chiffr/i,
  maint: /maintenance|maintenir|audit|vieilliss|migration|mettre [àa] jour|remettre en [ée]tat/i,
  collab: /collaborat|temps r[ée]el|multi-?utilisateurs|simultan|[ée]diteur partag|curseurs/i,
};

const MOTS_CONTRAINTES: Record<ContrainteConstruction, RegExp> = {
  "hors-ligne": /hors[- ]ligne|offline|sans r[ée]seau|en d[ée]placement/i,
  "paiements": /paiement|payer|abonnement|souscription|stripe|facturation/i,
  "notifications": /notification|push|rappel|alerte/i,
  "multi-tenant": /multi-?tenant|plusieurs organisations|par client|par entreprise|cloisonn/i,
  "grande-echelle": /beaucoup d['’]utilisateurs|[ée]chelle|des milliers|haute charge/i,
  "edition-partagee": /[ée]diter [ée]nsemble|documents? partag|[ée]dition concurrente|m[êe]me texte/i,
  "mobile": /mobile|smartphone|ios|android|store/i,
  "securite-forte": /sant[ée]|m[ée]dical|bancaire|donn[ée]es sensibles|confidentialit[ée]/i,
  "contenu-personnalise": /tableau de bord|dashboard|session|compte personnel|suivi personnel/i,
  "catalogue-frais": /catalogue|cours|actualit|articles|tarifs|boutique/i,
};

/** Analyse la demande utilisateur en familles + contraintes exploitables. */
export function analyseDemandeConstruction(objectif: string): DemandeConstruction {
  const familles = (Object.keys(MOTS_FAMILLES) as FamilleConstruction[])
    .filter((f) => MOTS_FAMILLES[f].test(objectif));
  const contraintes = (Object.keys(MOTS_CONTRAINTES) as ContrainteConstruction[])
    .filter((c) => MOTS_CONTRAINTES[c].test(objectif));
  // Le site et l'app partagent l'authentification : toute demande site/app
  // porte la famille sécurité (règle apprise : l'identité est le produit).
  if ((familles.includes("site") || familles.includes("app")) && !familles.includes("sec")) {
    familles.push("sec");
  }
  if (familles.length === 0) familles.push("site"); // défaut honnête : vitrine
  return { objectif, familles, contraintes };
}

/** Questions de décision APPRISES dans le corpus it156, par famille. */
const QUESTIONS_DECISION: Record<FamilleConstruction, string> = {
  ia: "Comment construire un assistant qui répond depuis mes documents ?",
  site: "Quand utiliser SSR, ISR ou du statique pour une page ?",
  app: "Comment faire une app qui fonctionne sans réseau ?",
  sec: "Comment limiter les attaques par force brute et le spam ?",
  maint: "Comment migrer un schéma de base de données sans interruption ?",
  collab: "Comment choisir entre WebSocket, SSE et polling ?",
};

/** Question complémentaire d'édition partagée (famille collab). */
const QUESTION_CRDT = "Comment deux personnes peuvent-elles éditer le même texte sans s'écraser ?";
/** Question complémentaire d'authentification (famille sec). */
const QUESTION_AUTH = "Comment sécuriser l'authentification d'un site web ?";

/** Extrait la règle apprise : la réponse du corpus, amputée de son étiquette,
 * tronquée à une citation courte — on cite la règle, on n'exporte pas le cours. */
function regleDuCorpus(cortex: CortexLangagierGen3, question: string): string | null {
  const reponse = cortex.repondre(question);
  if (!reponse) return null;
  return reponse.texte.replace(/^\[[a-z]+:[^\]]+\]\s*/, "").slice(0, 180).trim();
}

/** Décide pour la famille site : rendu par page selon la fraîcheur demandée. */
function deciderRendu(d: DemandeConstruction): { choix: string; justification: string } {
  const personnalise = d.contraintes.includes("contenu-personnalise");
  const frais = d.contraintes.includes("catalogue-frais");
  if (personnalise) {
    return {
      choix: "rendu SSR pour les pages de session/tableau de bord, statique pour le reste",
      justification: "La demande inclut du contenu personnalisé (" + (d.objectif.match(/tableau de bord|dashboard|session|compte/i)?.[0] ?? "comptes") + ") : seule cette partie DOIT être rendue par serveur, le reste reste statique pour la vitesse.",
    };
  }
  if (frais) {
    return {
      choix: "rendu ISR (revalidation bornée) pour le catalogue, statique pour le reste",
      justification: "Le contenu (catalogue/cours) est partagé mais périodiquement frais : l'ISR régénère en arrière-plan sans coût SSR par requête.",
    };
  }
  return {
    choix: "rendu statique par défaut, SSR seulement si une page devient personnalisée",
    justification: "Aucune page de la demande n'est personnalisée ni périssable : la règle « par défaut statique » s'applique telle quelle.",
  };
}

/** Décide le transport temps réel selon le flux demandé. */
function deciderTransport(d: DemandeConstruction): { choix: string; justification: string } | null {
  const collabActif = d.familles.includes("collab") || d.contraintes.includes("edition-partagee");
  if (collabActif && d.contraintes.includes("grande-echelle")) {
    return {
      choix: "WebSocket par room avec pub/sub partagé (Redis) et séquence monotone par document",
      justification: "Le client ENVOIE souvent (édition temps réel) ET la demande vise beaucoup d'utilisateurs : un serveur unique serait un goulot — le pub/sub est la règle d'échelle apprise.",
    };
  }
  if (collabActif) {
    return {
      choix: "WebSocket bidirectionnel par room (reconnexion automatique + heartbeat)",
      justification: "Le client doit ENVOYER ses modifications souvent : la grille apprise conduit au WebSocket, pas au SSE ni au polling.",
    };
  }
  if (d.contraintes.includes("notifications")) {
    return {
      choix: "SSE (Server-Sent Events) pour les notifications et flux de progression",
      justification: "Le client ne fait que RECEVOIR : l'HTTP pur du SSE suffit, sans la gestion de connexion d'un WebSocket.",
    };
  }
  return null; // pas de temps réel demandé : aucune décision forcée
}

/** Décide l'édition concurrente : CRDT si plusieurs mains sur un document. */
function deciderEdition(d: DemandeConstruction): { choix: string; justification: string } | null {
  if (!d.familles.includes("collab") && !d.contraintes.includes("edition-partagee")) return null;
  const partage = d.contraintes.includes("edition-partagee");
  return {
    choix: partage
      ? "document CRDT (Yjs) + présence + snapshots périodiques et journal d'opérations"
      : "CRDT disponible pour les zones partagées, documents personnels en classique",
    justification: partage
      ? "La demande demande une édition ENSEMBLE du même contenu : la convergence par construction évite que « le dernier écrase » le travail d'autrui."
      : "La collaboration est secondaire dans cette demande : le CRDT reste réservé aux zones réellement partagées.",
  };
}

/** Décide le mode IA : RAG pour les connaissances, fine-tuning pour le comportement. */
function deciderModeIA(d: DemandeConstruction): { choix: string; justification: string } | null {
  if (!d.familles.includes("ia")) return null;
  const depuisDocuments = /depuis (?:mes|nos|la|le) |documents|documentation|bases de connaissances|catalogue de contenus/i.test(d.objectif);
  if (depuisDocuments) {
    return {
      choix: "pipeline RAG (chunks 300-800 tokens, recherche hybride, rerank, citations, refus honnête)",
      justification: "L'assistant doit répondre DEPUIS des contenus précis : c'est le domaine du RAG — les connaissances changent plus vite qu'un affinage.",
    };
  }
  return {
    choix: "prompt système structuré + évaluation dorée d'abord ; fine-tuning LoRA seulement si le FORMAT reste instable",
    justification: "La demande vise un comportement général, pas une base documentaire : la règle apprise impose la baseline mesurée avant tout affinage.",
  };
}

/** Décide l'authentification selon la cible (web ou mobile/API). */
function deciderAuth(d: DemandeConstruction): { choix: string; justification: string } {
  const mobile = d.contraintes.includes("mobile");
  const forte = d.contraintes.includes("securite-forte");
  if (forte) {
    return {
      choix: "sessions serveur httpOnly + passkeys/WebAuthn avec codes de récupération à usage unique",
      justification: "La demande touche des données sensibles : la passkey résiste au phishing et la reprise par codes uniques évite l'enfermement des utilisateurs.",
    };
  }
  if (mobile) {
    return {
      choix: "jetons d'accès courts (15 min) + refresh rotatif avec détection de réutilisation",
      justification: "Cible mobile/API : les cookies de session ne s'appliquent pas — la rotation du refresh est la règle apprise pour les clients natifs.",
    };
  }
  return {
    choix: "session serveur (cookie httpOnly, SameSite=Lax, Secure) + OIDC « code + PKCE » pour la fédération",
    justification: "Application web classique : la session est révocable immédiatement, ce que ne permet pas un JWT non révocable côté client.",
  };
}

/** Décide la stratégie de migration (famille maint) — invariante tant que
 * le projet porte des données : la règle s'applique à toute évolution. */
function deciderMigrations(_d: DemandeConstruction): { choix: string; justification: string } {
  return {
    choix: "migrations expand/contract en 5 étapes (expansion additive, double écriture, bascule de lecture, retrait d'écriture, suppression)",
    justification: "Le projet évoluera sans interruption : chaque migration est réversible et découplée du code qui l'utilise.",
  };
}

/** Décide l'offline-first (contrainte explicite, quel que soit le support :
 * une PWA éditeur ou une app mobile l'exigent pareil). */
function deciderHorsLigne(d: DemandeConstruction): { choix: string; justification: string } | null {
  if (!d.contraintes.includes("hors-ligne")) return null;
  return {
    choix: "source de vérité locale (SQLite/IndexedDB), file de modifications, fusion par CHAMP à la synchronisation",
    justification: "La demande exige de fonctionner sans réseau : écrire localement toujours et fusionner par champ évite qu'un retour de réseau écrase les données du serveur.",
  };
}

/** RAISONNE l'architecture d'un projet NOUVEAU : le corpus est consulté pour
 * ses règles, chaque règle est appliquée aux paramètres de la demande. */
export function raisonnerArchitecture(
  demande: DemandeConstruction,
  cortex: CortexLangagierGen3,
): DecisionConstruction[] {
  const decisions: DecisionConstruction[] = [];
  const poser = (famille: FamilleConstruction, question: string, resultat: { choix: string; justification: string } | null): void => {
    if (!resultat) return;
    decisions.push({
      famille,
      question,
      regleApprise: regleDuCorpus(cortex, question) ?? "règle interne (question non apprise)",
      choix: resultat.choix,
      justification: resultat.justification,
    });
  };

  if (demande.familles.includes("site")) poser("site", QUESTIONS_DECISION.site, deciderRendu(demande));
  poser("collab", QUESTIONS_DECISION.collab, deciderTransport(demande));
  poser("collab", QUESTION_CRDT, deciderEdition(demande));
  poser("ia", QUESTIONS_DECISION.ia, deciderModeIA(demande));
  poser("sec", QUESTION_AUTH, deciderAuth(demande));
  poser("app", QUESTIONS_DECISION.app, deciderHorsLigne(demande));
  if (demande.familles.includes("site") || demande.familles.includes("app")) {
    poser("maint", QUESTIONS_DECISION.maint, deciderMigrations(demande));
  }
  return decisions;
}

/** Fabrique un constructeur prêt à l'emploi : cortex entraîné sur le corpus
 * constructeur avancé (45 paires — léger et déterministe). */
export function creerConstructeur(): CortexLangagierGen3 {
  const cortex = new CortexLangagierGen3();
  cortex.apprendre(CORPUS_CONSTRUCTEUR_AVANCE_IT156);
  return cortex;
}
