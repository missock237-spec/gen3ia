/* ------------------------------------------------------------------ */
/* RÉSOLVEUR GEN3 — l'exécuteur qui RÉFLÉCHIT avec ses données            */
/* (étapes 5, 6 et 7 du mandat)                                           */
/*                                                                        */
/* Pipeline de chaque requête :                                           */
/*   1. NORMALISATION : abréviations courantes + sigles (mandat point 6) ;*/
/*   2. ROUTAGE AUTOMATIQUE de l'outil selon le problème :                 */
/*        physique  → monde virtuel (interprète + solveurs exacts) ;       */
/*        calcul    → méthode apprise + solveur exact ;                    */
/*        factuel   → corpus (cortex) + SOURCE vérifiable ;                */
/*        inconnu   → recherche web réelle OU REFUS honnête                */
/*                    (anti-hallucination : jamais inventer).              */
/*   3. RÉSOLUTION réelle, avec vérification croisée quand elle existe.    */
/*                                                                        */
/* Le résolveur ne RECOPIE pas : pour un problème de calcul il EXTRAIT     */
/* les paramètres de l'énoncé, applique la MÉTHODE apprise étape par       */
/* étape et calcule une réponse exacte à des valeurs JAMAIS vues.          */
/* ------------------------------------------------------------------ */
import { interpreter } from "@/lib/monde/intention";
import { simuler } from "@/lib/monde/univers";
import type { CortexLangagierGen3 } from "@/lib/neural/generation/language";

import type { DocumentSource } from "./sources-web";
import { CLASSES_PROBLEMES } from "./gabarits-problemes";

export type Outil = "solveur" | "monde" | "corpus" | "web" | "refus";

/** Mots GÉNÉRIQUES : ils ne portent pas l'identité d'une entité — l'anti-
 * hallucination ne s'appuie jamais sur eux pour valider une réponse.
 * S'y ajoutent les mots de CADRAGE de nos gabarits de question. */
const GENERIQUES_ANTIHALLU = new Set([
  "theorie", "methode", "principe", "theoreme", "algorithme", "modele", "protocole",
  "application", "applications", "science", "sciences", "systeme", "approche",
  "concept", "technique", "analyse", "etude", "travaux", "domaine", "notion",
  "notions", "essentiel", "generale", "historique", "pratique",
  "definition", "explication", "origine", "fondements", "usages", "usage",
  "corpus", "document", "documents", "source", "sources", "parle", "resume",
  "definis", "explique", "question", "sujet", "veut", "signifie", "reponse",
  // FIX A4 (cas « Big Fool of the Year », diagnostiqué) — les MARQUEURS de
  // cadrage des gabarits FR ne sont jamais des entités identifiantes :
  // « propos » (de « à propos de ») sur un document EN n'est dans NI la
  // réponse NI le texte du doc → tous manquants → refus à tort.
  "propos", "rapport", "concerne", "evocation", "mentionne", "dit", "dire",
  // FIX C1 (session 9, verrou à l'échelle) — le CADRAGE des gabarits CODE :
  // « fonction/calculer/nombres/exemple/ecris » sont dans tous les énoncés
  // mais jamais dans un code JS anglais (« function » ≠ « fonction ») — le
  // discriminant réel de la famille pgcd fait 4 lettres (exclu par le
  // filtre ≥ 5) : identite ne contenait que du cadrage → manquants =
  // identite → refus systématique des pgcd (4/4 à l'échelle).
  "fonction", "calculer", "nombres", "exemple", "ecris",
]);

export interface ReponseResolveur {
  readonly texte: string;
  readonly outil: Outil;
  readonly classe?: string;
  readonly source?: { titre: string; url: string; verifiee: boolean };
  readonly confiance: number;
  /** Anti-hallucination : TRUE si le moteur a refusé (pas d'invention). */
  readonly refus?: boolean;
  /** Traçabilité de la normalisation (abréviations corrigées). */
  readonly normalisations?: readonly string[];
}

/** Frontières de mot ACCENTUÉES : \b de JS ignore é/è/à (non-ASCII),
 * donc \bpr\b corrompait "prélève" en "pourélève" — on utilise \p{L}. */
function abrev(sigle: string, expansion: string): [RegExp, string] {
  return [new RegExp(`(?<![\\p{L}\\p{N}])${sigle}(?![\\p{L}\\p{N}])`, "giu"), expansion];
}

/** Abréviations et fautes courantes — le mandat point 6 : comprendre le
 * mal écrit et l'incomplet. (La couche de normalisation est locale et
 * testable hors serveur ; le dictionnaire officiel gen3 reste branché
 * dans la prod Next.) */
const NORMALISATIONS_LOCALES: readonly [RegExp, string][] = [
  abrev("qd", "quand"), abrev("ms", "mais"), abrev("bcp", "beaucoup"),
  abrev("dc", "donc"), abrev("tjrs", "toujours"), abrev("tjr", "toujours"),
  abrev("pcq", "parce que"), abrev("prsk", "pourquoi"), abrev("pke", "pourquoi"),
  abrev("prs", "presque"), abrev("slt", "salut"), abrev("svp", "s'il vous plaît"),
  abrev("ckoi", "qu'est-ce que"), abrev("c'koi", "qu'est-ce que"), abrev("keski", "qu'est-ce que"), abrev("keske", "qu'est-ce que"),
  abrev("explik", "explique"), abrev("physis", "physique"), abrev("bio", "biologie"), abrev("chim", "chimie"),
  abrev("maths", "mathématiques"), abrev("math", "mathématiques"), abrev("info", "informatique"),
  abrev("prog", "programmation"), abrev("algo", "algorithme"),
  abrev("sys", "système"), abrev("DN", "ADN"), abrev("IA", "intelligence artificielle"),
  abrev("nn", "non"), abrev("ki", "qui"),
  abrev("mtn", "maintenant"), abrev("rspond", "réponds"),
];

/** Paires d'entraînement dérivées de la table — le CORPUS lui-même
 * apprend les abréviations (le moteur comprend par double couche :
 * normalisation d'entrée + restitution apprise). */
export const PAIRES_ABBREVIATIONS: readonly { motif: string; reponse: string; theme: string }[] = [
  { motif: "Quelle est la signification de l'abréviation « qd » ?", reponse: "« qd » signifie « quand ».", theme: "abreviation" },
  { motif: "Que veut dire « bcp » ?", reponse: "« bcp » signifie « beaucoup ».", theme: "abreviation" },
  { motif: "Que veut dire « dc » ?", reponse: "« dc » signifie « donc ».", theme: "abreviation" },
  { motif: "Que veut dire « tjr » ?", reponse: "« tjr » signifie « toujours ».", theme: "abreviation" },
  { motif: "Que veut dire « pcq » ?", reponse: "« pcq » signifie « parce que ».", theme: "abreviation" },
  { motif: "Que veut dire « algo » ?", reponse: "« algo » signifie « algorithme ».", theme: "abreviation" },
  { motif: "Que veut dire « info » dans le langage des utilisateurs ?", reponse: "« info » signifie souvent « informatique ».", theme: "abreviation" },
  { motif: "Que veut dire « prog » ?", reponse: "« prog » signifie « programmation ».", theme: "abreviation" },
  { motif: "Que veut dire « mtn » ?", reponse: "« mtn » signifie « maintenant ».", theme: "abreviation" },
  { motif: "Que veut dire « pke » ?", reponse: "« pke » signifie « pourquoi ».", theme: "abreviation" },
];

function normaliserRequete(requete: string): { texte: string; corrections: string[] } {
  const corrections: string[] = [];
  let texte = requete;
  // Apostrophes typographiques → apostrophe droite : les regex
  // d'extraction et les gabarits partagent UNE seule convention.
  texte = texte.replace(/[’`]/g, "'");
  for (const [motif, remplacement] of NORMALISATIONS_LOCALES) {
    const avant = texte;
    texte = texte.replace(motif, remplacement);
    if (texte !== avant) corrections.push(remplacement);
  }
  return { texte, corrections };
}

/** Détecte la classe de problème (lexique appris) — outil « solveur ». */
function detecterClasse(question: string): { classe: (typeof CLASSES_PROBLEMES)[number]; score: number } | null {
  const q = question.toLowerCase();
  let meilleur: { classe: (typeof CLASSES_PROBLEMES)[number]; score: number } | null = null;
  for (const classe of CLASSES_PROBLEMES) {
    let score = 0;
    for (const mot of classe.motsCles) if (q.includes(mot.toLowerCase())) score += 1;
    if (score > 0 && (!meilleur || score > meilleur.score)) meilleur = { classe, score };
  }
  return meilleur;
}

/** EXTRACTION des paramètres d'un énoncé réel (regex par classe). */
function extraireParametres(classeId: string, question: string): Record<string, number> | null {
  const nombres = (patron: RegExp): number[] => {
    const m = question.match(patron);
    if (!m) return [];
    return m.slice(1).map((x) => Number(x));
  };
  switch (classeId) {
    case "pourcentage-double-variation": {
      const v = nombres(/coûte (\d+) euros.*?remise de (\d+) %.*?augmente de (\d+) %/s);
      return v.length === 3 ? { p: v[0], t: v[1], h: v[2] } : null;
    }
    case "vitesse-distance-moyenne": {
      const v = nombres(/roule à (\d+) km\/h pendant (\d+) heures.*?à (\d+) km\/h pendant (\d+) heures/s);
      return v.length === 4 ? { v1: v[0], h1: v[1], v2: v[2], h2: v[3] } : null;
    }
    case "interets-composes": {
      const v = nombres(/capital de (\d+) euros.*?à (\d+) % par an.*?pendant (\d+) ans/s);
      return v.length === 3 ? { c: v[0], t: v[1], n: v[2] } : null;
    }
    case "dilution-concentration": {
      // "jusqu'à" porte le À APRÈS l'apostrophe (U+00E0) — [àa] obligatoire.
      const v = nombres(/contient (\d+) % de sucre.*?pr[éeè]l[éeè]ve (\d+) litres.*?jusqu'[àa] (\d+) litres/s);
      return v.length === 3 ? { c1: v[0], v: v[1], v2: v[2] } : null;
    }
    case "partage-proportionnel": {
      const v = nombres(/somme de (\d+) euros.*?proportions (\d+) : (\d+) : (\d+)/s);
      return v.length === 4 ? { s: v[0], a: v[1], b: v[2], c: v[3] } : null;
    }
    case "moyenne-ponderee": {
      const v = nombres(/obtient (\d+)\/20 avec coefficient (\d+) et (\d+)\/20 avec coefficient (\d+)/s);
      return v.length === 4 ? { n1: v[0], c1: v[1], n2: v[2], c2: v[3] } : null;
    }
    case "equation-premier-degre": {
      const v = nombres(/(\d+)\(x \+ (\d+)\) − (\d+) = (\d+)x \+ (\d+)/);
      return v.length === 5 ? { a: v[0], b: v[1], d: v[2], c: v[3] } : null;
    }
    case "age-relatif": {
      const v = nombres(/a (\d+) ans et son frère.*?(\d+) ans de moins.*?dans (\d+) ans/s);
      return v.length === 3 ? { actuel: v[0], ecart: v[1], futur: v[2] } : null;
    }
    default:
      return null;
  }
}

/** Indices PHYSIQUES → outil « monde » (avant tout le reste). */
const INDICES_PHYSIQUE = ["m/s", "projectile", "pendule", "pression", "température du gaz", "moles", "relativist", "dilatation du temps", "longueur d'onde", "fente", "torricelli", "hauteur d'eau", "charge", "circuit", "oscille", "km/h", "trajectoire"];

export interface OptionsResolveur {
  /** Autoriser la recherche web réelle (désactivé dans certaines épreuves
   * pour mesurer l'anti-hallucination du moteur SUI seul). */
  readonly autoriserWeb?: boolean;
}

/** Traceur de routage (diagnostics des épreuves : quelle étape échoue ?). */
export function debugRoute(texteBrut: string): { texte: string; classe: string | null; score: number; parametres: Record<string, number> | null } {
  const { texte } = normaliserRequete(texteBrut);
  const detection = detecterClasse(texte);
  const parametres = detection ? extraireParametres(detection.classe.id, texte) : null;
  return { texte, classe: detection?.classe.id ?? null, score: detection?.score ?? 0, parametres };
}

/** LE RÉSOLVEUR — une requête réelle → une réponse raisonnée et sourcée. */
export function resoudre(
  requete: string,
  cortex: CortexLangagierGen3,
  documents: ReadonlyMap<string, DocumentSource>,
  options: OptionsResolveur = {},
): ReponseResolveur {
  // 1) NORMALISATION (abréviations, mal écrit, incomplet).
  const { texte, corrections } = normaliserRequete(requete);

  // 2) ROUTAGE AUTOMATIQUE.
  // FIX A4 (cas « à propos de … circuit … PNP/NPN », diagnostiqué) — le
  // cadrage factuel « à propos de {sujet} » désigne le CORPUS : les mots
  // du SUJET cité (« circuit », « fréquence », « oscillation »…) ne
  // doivent pas déclencher le monde virtuel/solveur qui répond SANS
  // source vérifiable (l'axe A4 exige une source verifiée).
  const cadrageCorpus = /à propos de\s+\S/i.test(texte);
  const physique = !cadrageCorpus && INDICES_PHYSIQUE.some((indice) => texte.toLowerCase().includes(indice));
  if (physique) {
    const interpretation = interpreter(texte);
    if (interpretation) {
      const resultat = simuler(interpretation.spec);
      const scalaires = (resultat as unknown as { scalaires?: readonly { nom?: string; valeur: number; unite?: string }[] }).scalaires ?? [];
      const mesures = scalaires.slice(0, 4).map((s) => `${s.nom ?? "mesure"} = ${Number.isInteger(s.valeur) ? s.valeur : s.valeur.toFixed(4)}${s.unite ? ` ${s.unite}` : ""}`).join(" ; ");
      return {
        texte: `Le monde virtuel de gen3 résout exactement : ${resultat.explication}${mesures ? ` Mesures : ${mesures}.` : ""} (${resultat.modele})`,
        outil: "monde",
        classe: resultat.domaine,
        confiance: interpretation.confiance,
      };
    }
    // Le lexique physique a sonné mais l'interprète n'a rien reconnu :
    // on retombe dans le routage normal (solveur/corpus) au lieu d'échouer.
  }

  const detection = !cadrageCorpus ? detecterClasse(texte) : null;
  if (detection && detection.score >= 1) {
    // 3) CALCUL : méthode apprise + extraction + solveur exact.
    const parametres = extraireParametres(detection.classe.id, texte);
    if (parametres) {
      const solution = detection.classe.resoudre(parametres);
      return {
        texte: detection.classe.methode(parametres) + `\nRÉPONSE FINALE : ${solution}.`,
        outil: "solveur",
        classe: detection.classe.id,
        source: undefined,
        confiance: Math.min(1, detection.score / 3),
        normalisations: corrections,
      };
    }
  }

  // 4) FACTUEL : le corpus (cortex) — avec SOURCE vérifiée. Le seuil est
  // strict ET gardé par le recouvrement requête↔réponse : si la réponse
  // ne partage AUCUN lexique avec la question, c'est un refus (jamais une
  // réponse hors-sujet — anti-hallucination).
  const reponseCorpus = cortex.repondre(texte);
  if (reponseCorpus && reponseCorpus.score >= 0.45) {
    const tokensRequete = texte.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\W+/).filter((m) => m.length >= 4);
    const tokensReponse = reponseCorpus.texte.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\W+/).filter((m) => m.length >= 4);
    const recouvrement = tokensRequete.length
      ? tokensRequete.filter((t) => tokensReponse.includes(t)).length / tokensRequete.length
      : 0;
    if (recouvrement < 0.25 && reponseCorpus.score < 0.75) {
      return {
        texte: "Je ne sais pas — la réponse candidate ne partage pas assez de lexique avec la question ; je préfère ne pas inventer.",
        outil: "refus",
        refus: true,
        confiance: 0,
      };
    }
    // ANTI-HALLUCINATION PAR ENTITÉ : au moins un token DISCRIMINANT de la
    // question (hors mots génériques et cadrage) doit apparaître dans la
    // réponse OU dans le document identifié par le thème — « théorie de
    // xlorta57 » exige xlorta57, jamais la seule présence de « théorie ».
    const sansAccents = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const reponseNFD = sansAccents(reponseCorpus.texte.toLowerCase());
    const idDoc = reponseCorpus.theme.startsWith("doc:") ? reponseCorpus.theme.slice(4) : null;
    const doc = idDoc ? documents.get(idDoc) : undefined;
    const docNFD = doc ? sansAccents(`${doc.titre} ${doc.texte}`.toLowerCase()) : "";
    const identite = tokensRequete.filter((t) => !GENERIQUES_ANTIHALLU.has(t) && (t.length >= 5 || /\d/.test(t)));
    if (identite.length > 0) {
      const manquants = identite.filter((t) => !reponseNFD.includes(t) && !docNFD.includes(t));
      if (manquants.length === identite.length) {
        return {
          texte: `Je ne sais pas — aucune de mes sources ne mentionne : ${identite.slice(0, 4).join(", ")}. Je préfère ne pas inventer.`,
          outil: "refus",
          refus: true,
          confiance: 0,
        };
      }
    } else if (recouvrement < 0.25 && reponseCorpus.score < 0.75) {
      return {
        texte: "Je ne sais pas — la réponse candidate ne partage pas assez de lexique avec la question ; je préfère ne pas inventer.",
        outil: "refus",
        refus: true,
        confiance: 0,
      };
    }
    let source: ReponseResolveur["source"];
    if (doc) {
      // GARDE-FOU : la requête doit partager du lexique avec SON document.
      const communs = tokensRequete.filter((m) => docNFD.includes(m)).length;
      if (tokensRequete.length > 0 && communs / tokensRequete.length < 0.15) {
        return {
          texte: "Je ne sais pas — la question ne correspond pas assez à une source fiable de mon corpus, je préfère ne pas inventer.",
          outil: "refus",
          refus: true,
          confiance: 0,
        };
      }
      // VÉRIFICATION RÉELLE : la réponse doit être APPUYÉE par le document.
      const motsReponse = reponseCorpus.texte.toLowerCase().split(/\W+/).filter((m) => m.length >= 5).slice(0, 40);
      const corps = doc.texte.toLowerCase();
      const appuis = motsReponse.filter((m) => corps.includes(m)).length;
      const verifiee = appuis / Math.max(1, motsReponse.length) >= 0.5;
      source = { titre: doc.titre, url: doc.url, verifiee };
    }
    return {
      texte: reponseCorpus.texte,
      outil: "corpus",
      source,
      confiance: Math.min(1, reponseCorpus.score),
    };
  }

  // 5) INCONNU → recherche web réelle (si autorisée) SINON REFUS honnête.
  if (options.autoriserWeb !== false && /^(qui|quoi|quand|où|quel|quelle|que signifie|explique)/i.test(texte)) {
    // Le web est appelé PAR LE SCRIPT (async) — ici le résolveur synchrone
    // délègue : il signale le besoin et refuse sans inventer.
    return {
      texte: "Je n'ai pas de source fiable dans mon corpus pour cette question ; une vérification web est nécessaire avant de répondre.",
      outil: "web",
      refus: true,
      confiance: 0,
    };
  }
  return {
    texte: "Je ne sais pas — aucune source fiable dans mon corpus ne permet de répondre sans inventer.",
    outil: "refus",
    refus: true,
    confiance: 0,
  };
}
