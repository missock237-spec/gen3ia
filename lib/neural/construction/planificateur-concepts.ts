/**
 * PLANIFICATEUR SÉMANTIQUE — Gen3 sans prédiction (couche 1 : le
 * « raisonnement »).
 *
 * La requête N'EST PAS générée mot à mot : elle active un SOUS-GRAPHE de
 * concepts (nœuds = racines du vocabulaire fermé V, arêtes = faits du
 * graphe de co-occurrences extrait du corpus). Le TABLEAU NOIR (blackboard,
 * style SOAR/ACT-R) décompose le raisonnement en sous-buts explicites,
 * chaque sous-but activant une partie du sous-graphe :
 *  · but1 « identifier l'entité » : le nœud le mieux ancré dans la requête ;
 *  · but2 « chercher les propriétés » : voisins par arêtes typées ;
 *  · but3 « relier au contexte » : concepts partagés avec le tour précédent
 *    (hippocampe) ;
 *  · but4 « étendre le raisonnement » : 2 sauts MAXIMUM (voisin du voisin)
 *    pour les questions composées ;
 *  · but5 « vérifier la couverture » : les faits retenus couvrent-ils la
 *    requête ? Sinon, plan vide → REFUS honnête (jamais d'invention).
 *
 * Le raisonnement émerge de l'ENCHAÎNEMENT des sous-graphes — aucune
 * prédiction de token. Déterministe : même requête + même graphe → même
 * plan.
 */

import type { GrapheConcepts, VocabulaireFerme } from "./extraction-construction";
import { devinerPOS, estMotOutil, tokeniser } from "./extraction-construction";
import { racineLegere } from "../generation/language";
import { repondreParDeduction } from "./raisonneur-deductif";
import { comparerEntites, detecterContradictions, expliquerCausalement, induirePredicats } from "./raisonneur-etendu";

/** Un sous-but du tableau noir (traçable dans la justification). */
export interface SousBut {
  /** Numéro d'ordre (1..n). */
  ordre: number;
  /** Nom du sous-but (identifier / propriétés / contexte / extension / couverture). */
  nom: "identifier-entite" | "chercher-proprietes" | "relier-contexte" | "etendre-raisonnement" | "verifier-couverture" | "raisonnement-causal" | "raisonnement-comparatif" | "raisonnement-inductif" | "raisonnement-contradiction";
  /** Ce que le sous-but a produit (termes, faits). */
  produit: string[];
}

/** Un fait retenu par le plan, avec sa provenance. */
export interface FaitPlan {
  sujet: string;
  relation: string;
  cible: string;
  poids: number;
  /** Sous-but qui a produit ce fait. */
  source: SousBut["nom"];
}

/** Le plan complet (graphe activé + sous-buts). */
export interface PlanConceptuel {
  /** Nœuds activés (racines ∈ V). */
  noeuds: string[];
  /** Faits retenus (arêtes typées, triés par poids décroissant). */
  faits: FaitPlan[];
  /** Enchaînement des sous-buts du tableau noir. */
  sousButs: SousBut[];
  /** L'entité centrale identifiée (ou null si requête hors mémoire). */
  entite: string | null;
  /** Le plan couvre-t-il la requête ? Sinon → refus honnête. */
  couvert: boolean;
  /** DÉDUCTIONS utilisées (axe Raisonnement) : conclusion + chaîne de
   *  prémisses littérales — du savoir NON ÉCRIT mais garanti, auditable. */
  deductions?: Array<{ conclusion: string; regle: string; chaine: string[] }>;
  /** P0-3 — RAISONNEMENTS INVOQUÉS par le plan (type détecté depuis la
   *  question) : chaque entrée porte ses faits, sa règle, ses prémisses,
   *  son STATUT ÉPISTÉMIQUE et sa confiance. Les conclusions inductives
   *  restent HYPOTHÉTIQUES (jamais confirmées, jamais dans le texte). */
  raisonnable?: Array<{ type: "deductif" | "causal" | "comparatif" | "analogie" | "inductif" | "contradiction"; conclusion: string; regle?: string; chaine?: string[]; statut: string; confiance: number }>;
}

/** Type de question (détecté par mots-outils de la requête). */
export type TypeQuestion = "defini" | "pourquoi" | "comment" | "liste" | "generatif" | "autre";

/** Détection déterministe du type de question. */
export function typeDeQuestion(requete: string): TypeQuestion {
  const t = requete.toLowerCase();
  // P0-1 — DEMANDES GÉNÉRATIVES : « génère une image », « crée un visuel »…
  // ne sont pas des questions de CONNAISSANCE — la construction les refuse
  // (les organes spécialisés — multimodal, compartiments — en ont la charge ;
  // la construction ne doit jamais répondre du charabia à une commande).
  if (/^(?:g[ée]n[èe]re|g[ée]n[èe]re-moi|cr[ée]e|cree|fais|montre[- ]moi|dessine|[ée]cris|construis|produis|imagine|donne[- ]moi|fais[- ]moi)\b/.test(t)) {
    return "generatif";
  }
  if (/\bqu'?est-ce\s+que\b|\bqu'?est-ce\s+qu'|\bdéfini|\bdefini|\bsignifie|\bdésigne|\bexplique/.test(t)) return "defini";
  if (/\bpourquoi\b|\bquelle\s+raison|\bcause/.test(t)) return "pourquoi";
  if (/\bcomment\b|\bmarche\s+à\s+suivre|\betapes|\bétapes/.test(t)) return "comment";
  if (/\bliste\b|\bquels?\b|\bquelles?\b|\bénnumère|\benumere/.test(t)) return "liste";
  return "autre";
}

/** Racines informatives de la requête (ancrage) — les VERBES sont exclus :
 *  « À quoi sert-elle ? » n'ancre pas sur « sert » (anaphore) mais sur les
 *  noms du contexte (résolution par le tableau noir). */
export function racinesDeRequete(requete: string, exclureVerbes = false): string[] {
  const sortie: string[] = [];
  for (const t of tokeniser(requete)) {
    if (!estMotOutil(t) && t.length >= 3 && !/^\d+$/.test(t)) {
      if (exclureVerbes && devinerPOS(t) === "verbe") continue;
      sortie.push(racineLegere(t) || t);
    }
  }
  return [...new Set(sortie)];
}

/**
 * PLANIFICATION : requête → sous-graphe de concepts + faits, via le
 * tableau noir. Le vocabulaire fermé borne TOUS les nœuds produits.
 */
export function planifierReponse(
  requete: string,
  graphe: GrapheConcepts,
  vocab: VocabulaireFerme,
  contexte?: readonly string[],
): PlanConceptuel {
  const sousButs: SousBut[] = [];
  const faits: FaitPlan[] = [];
  const noeuds = new Set<string>();
  let deductions: PlanConceptuel["deductions"];
  const ancrages = racinesDeRequete(requete, true); // noms/adjets — verbes exclus
  const type = typeDeQuestion(requete);
  const raisonnable: PlanConceptuel["raisonnable"] = [];
  // P0-3 — DÉTECTION DU TYPE DE RAISONNEMENT requis par la question
  // (marqueurs lexicaux, requête normalisée sans accents) :
  const requeteNorm = requete.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const modeRaisonnement: "causal" | "comparatif" | "analogie" | "inductif" | "contradiction" | "deductif" =
    /\bpourquoi\b|\bcause (?:de|d')|\bcomment se fait/.test(requeteNorm) ? "causal"
      : /\banalog(?:ie|ique)\b|\bressemble a\b|\bde la meme espece que/.test(requeteNorm) ? "analogie"
        : /\bcompare\w*\b|\bdifferen\w*\b|\bpar rapport a\b|\bversus\b/.test(requeteNorm) ? "comparatif"
          : /\btous\b|\bg[ée]n[ée]ralement\b|\ben g[ée]n[ée]ral\b|\bplupart\b|\btoujours\b/.test(requeteNorm) ? "inductif"
            : /\bcontradic\w*|\bincoheren\w*|\bse contredit/.test(requeteNorm) ? "contradiction"
              : "deductif";

  // ── but1 : identifier l'entité (le nœud le mieux ancré). ──
  // Résolution d'anaphore : si la requête seule ne nomme rien (pronoms,
  // ellipses), le tableau noir tombe sur les ANCRES DU CONTEXTE (hippocampe)
  // — le tour précédent porte l'entité (« À quoi sert-elle ? »).
  let entite: string | null = null;
  let meilleurScore = 0;
  for (const [racine, _liste] of graphe.adjacence) {
    // Un VERBE n'est jamais l'ENTITÉ interrogée : « À quoi sert X ? » —
    // « sert » existe comme sujet dans le corpus et volait l'ancrage à X
    // (bug réel : la déduction partait alors d'un verbe, jamais trouvée).
    if (devinerPOS(racine) === "verbe") continue;
    // CORRECTION ENTRAÎNEMENT : la correspondance EXACTE prime sur le préfixe
    // — « neurone » enseigné ne doit pas être volé par l'entité plurielle
    // « neurones » du corpus existant (égalité d'ancrage = premier venu).
    // Contribution par ancrage : EXACTE (10) prime, préfixe (2) départagé par
    // la distance de longueur — la racinisation tronque (« neurone » → « neuron »),
    // l'entité la plus PROCHE de l'ancrage doit gagner, pas la première venue.
    const score = ancrages.reduce((max, a) => {
      const contribution = a === racine ? 10 : (racine.startsWith(a) || a.startsWith(racine)) ? 2 - Math.abs(racine.length - a.length) / 100 : 0;
      return Math.max(max, contribution);
    }, 0);
    if (score > meilleurScore) {
      meilleurScore = score;
      entite = racine;
    }
  }
  if (!entite && contexte && contexte.length > 0) {
    // GARDE ANAPHORIQUE (P1-3) : le repli sur les ancres du contexte n'est
    // légitime que si la question EST anaphorique (pronom ou déterminant —
    // « À quoi sert-elle ? »). Un charabia sans pronom (« xyzzy qwerty »)
    // ne doit jamais hériter de l'entité du tour précédent.
    const anaphorique = /(?:\b(?:elle|ils|elles|il|lui|leur|leurs|ce|cet|cette|ces|sa|son|ses|ça|celui|celle|ceux|celles)\b|\b\w+-elle\b|\b\w+-il\b)/i.test(requete);
    // Les VERBES DE COMMANDE du tour précédent (« Décris… », « Explique… »)
    // ne sont jamais le RÉFÉRENT du pronom — seuls les noms comptent.
    // Comparaison par PRÉFIXE : racinesDeRequete retourne des racines
    // légères (« decri » pour « décris ») — l'égalité stricte rate.
    const COMMANDES = ["decri", "decrire", "expliqu", "montr", "genere", "dessin", "defin", "parl", "racont", "ecri"];
    if (anaphorique) {
      for (const tour of contexte) {
        for (const a of racinesDeRequete(tour)) {
          if (COMMANDES.some((c) => a.startsWith(c)) || devinerPOS(a) === "verbe") continue;
          if (graphe.adjacence.has(a)) {
            entite = a;
            break;
          }
        }
        if (entite) break;
      }
    }
  }
  if (entite) {
    noeuds.add(entite);
    sousButs.push({ ordre: 1, nom: "identifier-entite", produit: [entite] });
  } else {
    sousButs.push({ ordre: 1, nom: "identifier-entite", produit: [] });
  }

  // ── but2 : chercher les propriétés (arêtes de l'entité — relations
  //    TYPÉES d'abord, associatives ensuite ; pour les définitions, la
  //    relation « est » (l'identité) précède les autres ; poids décroissant). ──
  if (entite) {
    const rang = (f: { relation: string }): number =>
      f.relation === "cooccur" ? 2 : type === "defini" && f.relation !== "est" ? 1 : 0;
    const voisins = (graphe.adjacence.get(entite) ?? [])
      .slice()
      .sort((a, b) => rang(a) - rang(b) || b.poids - a.poids || a.relation.localeCompare(b.relation));
    for (const fait of voisins.slice(0, type === "liste" ? 6 : 3)) {
      faits.push({ sujet: fait.sujet, relation: fait.relation, cible: fait.cible, poids: fait.poids, source: "chercher-proprietes" });
      noeuds.add(fait.cible);
    }
    sousButs.push({ ordre: 2, nom: "chercher-proprietes", produit: voisins.slice(0, type === "liste" ? 6 : 3).map((f) => `${f.sujet}-${f.relation}-${f.cible}`) });
  } else {
    sousButs.push({ ordre: 2, nom: "chercher-proprietes", produit: [] });
  }

  // ── but3 : relier au contexte (hippocampe — tour précédent). ──
  if (contexte && contexte.length > 0) {
    const racinesContexte = new Set<string>();
    for (const tour of contexte) for (const r of racinesDeRequete(tour)) racinesContexte.add(r);
    const partagés = [...noeuds].filter((n) => racinesContexte.has(n));
    if (partagés.length > 0) {
      sousButs.push({ ordre: 3, nom: "relier-contexte", produit: partagés });
      for (const p of partagés) noeuds.add(p);
    } else {
      sousButs.push({ ordre: 3, nom: "relier-contexte", produit: [] });
    }
  } else {
    sousButs.push({ ordre: 3, nom: "relier-contexte", produit: [] });
  }

  // ── but4 : extension 2 sauts (questions composées / pourquoi / comment).
  //    Les arêtes ASSOCIATIVES (cooccurrence) sont acceptées — triées après
  //    les relations typées — elles sont le tissu du graphe de concepts.
  // AXE RAISONNEMENT : toute question de CONNAISSANCE (défini, pourquoi,
  // comment, liste, autre) peut être étendue et DÉDUITE — seules les
  // demandes génératives en sont exclues (garde P0-1).
  if (entite && type !== "generatif") {
    const extensions: string[] = [];
    // AXE RAISONNEMENT : une DÉDUCTION (syllogisme sur les faits typés)
    // prime sur l'extension par cooccurrence — la conclusion non écrite est
    // plus forte qu'un voisinage associatif, et elle est AUDITABLE.
    // P0-3 — INVOCATION DU MÉCANISME CORRESPONDANT AU TYPE DÉTECTÉ :
    switch (modeRaisonnement) {
      case "causal": {
        // Explication causale : chaînes CONFIRMÉES (graphe) + DÉDUITES — les
        // faits entrent dans la réponse (corpus réel), la chaîne est tracée.
        // L'ANCRAGE peut tomber sur un mot secondaire (« artisans ») sans
        // faits causaux : on essaie les ancrages par score décroissant
        // jusqu'aux faits non vides (entité réellement expliquée).
        const candidatsCausal = [entite, ...ancrages
          .map((a) => [...graphe.adjacence.keys()].find((racine) => racine === a || racine.startsWith(a) || a.startsWith(racine)))
          .filter((racine): racine is string => !!racine && devinerPOS(racine) !== "verbe" && racine !== entite)]
          .filter((candidat, index, liste) => liste.indexOf(candidat) === index);
        for (const candidat of candidatsCausal.slice(0, 3)) {
          const faitsCausaux = expliquerCausalement(graphe, candidat);
          if (faitsCausaux.length === 0) continue;
          for (const fait of faitsCausaux.slice(0, 2)) {
            faits.push({ sujet: fait.sujet, relation: fait.relation, cible: fait.cible, poids: 1.3, source: "raisonnement-causal" });
            noeuds.add(fait.cible);
            raisonnable.push({ type: "causal", conclusion: `${fait.sujet}-${fait.relation}-${fait.cible}`, chaine: fait.chaine, statut: fait.statut, confiance: fait.confiance });
          }
          break; // l'entité expliquée est trouvée — un seul sujet causal
        }
        break;
      }
      case "comparatif":
      case "analogie": {
        // Deuxième entité = meilleur ancrage restant (nom, dans le graphe).
        let autre: string | null = null;
        let scoreAutre = 0;
        for (const [racine] of graphe.adjacence) {
          if (racine === entite || devinerPOS(racine) === "verbe") continue;
          const score = ancrages.filter((a) => a === racine || racine.startsWith(a) || a.startsWith(racine)).length;
          if (score > scoreAutre) {
            scoreAutre = score;
            autre = racine;
          }
        }
        if (autre) {
          const cmp = comparerEntites(graphe, entite, autre);
          for (const commun of cmp.communs.slice(0, 2)) {
            faits.push({ sujet: entite, relation: commun.relation, cible: commun.cibles[0], poids: 1.2, source: "raisonnement-comparatif" });
            noeuds.add(commun.cibles[0]);
            raisonnable.push({ type: modeRaisonnement, conclusion: `${entite} et ${autre} partagent ${commun.relation}=${commun.cibles.join("/")}`, statut: "CONFIRME", confiance: 1 });
          }
          raisonnable.push({ type: modeRaisonnement, conclusion: `${entite}: ${cmp.specifiquesA.length} prédicats propres ; ${autre}: ${cmp.specifiquesB.length}`, statut: "CONFIRME", confiance: 1 });
        }
        break;
      }
      case "inductif": {
        // INDUCTION — HYPOTHÉTIQUE par construction (jamais confirmée) : la
        // conclusion reste en JUSTIFICATION, elle n'entre PAS dans le texte
        // (une généralisation non confirmée ne doit pas être affirmée).
        for (const induction of induirePredicats(graphe).slice(0, 2)) {
          raisonnable.push({ type: "inductif", conclusion: `${induction.sujet}-${induction.relation}-${induction.cible}`, chaine: induction.chaine, statut: "HYPOTHETIQUE", confiance: induction.confiance });
        }
        break;
      }
      case "contradiction": {
        // Contradictions formelles impliquant l'entité — signalées, jamais
        // affirmées dans le texte (fiabilité : signal ≠ affirmation).
        for (const c of detecterContradictions(graphe)) {
          if (c.faitA.sujet !== entite && c.faitB.sujet !== entite) continue;
          raisonnable.push({ type: "contradiction", conclusion: `${c.faitA.sujet}-${c.faitA.relation}-${c.faitA.cible} ⊕ ${c.faitB.sujet}-${c.faitB.relation}-${c.faitB.cible}`, chaine: [...(c.faitA.chaine ?? []), ...(c.faitB.chaine ?? [])], statut: "CONTRADICTOIRE", confiance: 0.5 });
        }
        break;
      }
      case "deductif":
        break; // le chemin déductif historique tourne ci-dessous, inchangé
    }
    const deduction = repondreParDeduction(entite, graphe);
    if (deduction) {
      faits.push({ sujet: deduction.sujet, relation: deduction.relation, cible: deduction.cible, poids: 1.2, source: "etendre-raisonnement" });
      noeuds.add(deduction.cible);
      extensions.push(`${deduction.sujet}-${deduction.relation}-${deduction.cible} [${deduction.regle}]`);
      deductions = [{
        conclusion: `${deduction.sujet}-${deduction.relation}-${deduction.cible}`,
        regle: deduction.regle,
        chaine: deduction.chaine.map((prm) => `${prm.sujet}-${prm.relation}-${prm.cible}`),
      }];
    }
    for (const fait of faits.slice(0, 2)) {
      const voisins2 = (graphe.adjacence.get(fait.cible) ?? [])
        .slice()
        .sort((a, b) => (a.relation === "cooccur" ? 1 : 0) - (b.relation === "cooccur" ? 1 : 0) || b.poids - a.poids || a.relation.localeCompare(b.relation));
      const premier = voisins2[0];
      if (premier && premier.cible !== fait.sujet) {
        faits.push({ sujet: premier.sujet, relation: premier.relation, cible: premier.cible, poids: premier.poids, source: "etendre-raisonnement" });
        noeuds.add(premier.cible);
        extensions.push(`${premier.sujet}-${premier.relation}-${premier.cible}`);
      }
    }
    sousButs.push({ ordre: 4, nom: "etendre-raisonnement", produit: extensions });
  } else {
    sousButs.push({ ordre: 4, nom: "etendre-raisonnement", produit: [] });
  }

  // ── but5 : vérifier la couverture (garde honnête). ──
  const faitsRetenus = faits
    .filter((f) => vocab.mots.has(f.sujet) || vocab.mots.has(f.cible)) // bornés à V
    .sort((a, b) => b.poids - a.poids || a.source.localeCompare(b.source));
  const couvert = entite !== null && type !== "generatif" && faitsRetenus.some((f) => f.relation !== "cooccur");
  sousButs.push({ ordre: 5, nom: "verifier-couverture", produit: couvert ? [`${faitsRetenus.length} faits`] : ["refus-honnete"] });

  return { noeuds: [...noeuds], faits: faitsRetenus, sousButs, entite, couvert, deductions, raisonnable: raisonnable.length > 0 ? raisonnable : undefined };
}
