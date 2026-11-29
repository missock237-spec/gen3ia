/**
 * AUTO-APPRENTISSAGE — P1-5 de l'audit : l'apprentissage ne doit plus
 * dépendre des seules associations supervisées (paires {motif, réponse}
 * enseignées explicitement).
 *
 * PRINCIPE : Gen3 EXTRAIT lui-même des connaissances des dialogues libres —
 * chaque tour (utilisateur / assistant) est analysé comme du TEXTE : les
 * phrases porteuses d'un fait typé (X est Y, X permet de Y…) deviennent du
 * savoir, SANS étiquetage humain et SANS invention :
 *  · aucun fait n'existe qui ne soit pas littéralement DANS le dialogue
 *    (le même extracteur que le corpus — gardes anti-bruit incluses) ;
 *  · chaque connaissance est tracée (theme « auto:<source> », phrase
 *    d'origine conservée) ;
 *  · les connaissances auto-extraites alimentent le GRAPHE de construction
 *    (et peuvent être converties en paires de rappel avec motif généré —
 *    marqué « auto », jamais confondu avec un enseignement humain) ;
 *  · DÉDUPLICATION par fait (sujet-relation-cible) et par phrase.
 *
 * C'est l'apprentissage IMPLICITE : une conversation qui DIT un fait rend
 * ce fait constructible pour les tours suivants.
 */

import type { FaitConceptuel, PaireCorpus } from "./extraction-construction";
import { decouperPhrases, devinerPOS, extraireFaits, estMotOutil, extraireVocabulaire, tokeniser } from "./extraction-construction";
import { racineLegere } from "../generation/language";

/** Un tour de dialogue libre (les deux rôles se valent pour l'extraction). */
export interface TourDialogue {
  role: "utilisateur" | "assistant" | "systeme";
  texte: string;
}

/** Une connaissance auto-extraite (traçable jusqu'à sa phrase d'origine). */
export interface ConnaissanceAuto {
  sujet: string;
  relation: string;
  cible: string;
  /** La phrase d'origine LITTÉRALE (preuve — jamais de contenu inventé). */
  phraseOrigine: string;
  /** Tour d'où vient la phrase (index dans la conversation). */
  tourIndex: number;
  /** Rôle du tour source (traçabilité honnête : l'utilisateur peut se tromper). */
  roleSource: TourDialogue["role"];
}

/** Rapport d'ingestion d'une conversation. */
export interface RapportAutoApprentissage {
  /** Connaissances nouvelles (déduites par fait) avec leur preuve. */
  connaissances: ConnaissanceAuto[];
  /** Phrases porteuses analysées. */
  phrasesAnalysees: number;
  /** Tours ignorés (trop courts / sans fait). */
  toursIgnores: number;
  /** Paires de rappel générées (motif « auto » — utilisables par le cortex). */
  pairesGenerees: PaireCorpus[];
}

/** Store global des connaissances auto-extraites (par instance de runtime). */
const connaissancesAuto: ConnaissanceAuto[] = [];
const faitsVus = new Set<string>();
const phrasesVues = new Set<string>();
/** Version du store : incrémentée à chaque CONNAISSANCE nouvelle — sert
 *  d'invalidation au cache de fusion du moteur. */
let versionStore = 0;

/** Version du savoir auto-extrait (invalidation du cache moteur). */
export function versionAutoApprentissage(): number {
  return versionStore;
}

/** Réinitialise le store (tests — jamais en production). */
export function reinitialiserAutoApprentissage(): void {
  connaissancesAuto.length = 0;
  faitsVus.clear();
  phrasesVues.clear();
}

/** Connaissances auto-extraites connues (lecture — immuable pour l'appelant). */
export function connaissancesAutoExtraites(): readonly ConnaissanceAuto[] {
  return connaissancesAuto;
}

/** Le tour est-il exploitable ? (trop court → bruit). */
function tourExploitable(texte: string): boolean {
  return texte.trim().length >= 40;
}

/** Le mot est-il un concept candidat pour un motif « auto » ? */
function premierConcept(phrase: string): string | null {
  for (const t of tokeniser(phrase)) {
    if (!estMotOutil(t) && t.length >= 4 && !/^\d+$/.test(t) && devinerPOS(t) === "nom") {
      return racineLegere(t) || t;
    }
  }
  return null;
}

/**
 * INGÈRE une conversation libre : extrait les faits NOUVEAUX (jamais vus),
 * les mémorise avec leur preuve littérale, et génère au plus UNE paire de
 * rappel « auto » par concept nouveau (motif généré : « Qu'est-ce que X ? »).
 */
export function ingererDialogue(tours: readonly TourDialogue[]): RapportAutoApprentissage {
  const connaissances: ConnaissanceAuto[] = [];
  const pairesGenerees: PaireCorpus[] = [];
  let phrasesAnalysees = 0;
  let toursIgnores = 0;

  tours.forEach((tour, tourIndex) => {
    if (!tourExploitable(tour.texte)) {
      toursIgnores += 1;
      return;
    }
    // Extraction locale (le même extracteur que le corpus — gardes compris).
    const miniCorpus: PaireCorpus[] = [{ motif: "", reponse: tour.texte }];
    const graphe = extraireFaits(miniCorpus);
    const faitsTours = graphe.faits.filter((f) => f.relation !== "cooccur");
    phrasesAnalysees += decouperPhrases(tour.texte).length;
    if (faitsTours.length === 0) {
      toursIgnores += 1;
      return;
    }

    for (const fait of faitsTours) {
      const cle = `${fait.sujet}|${fait.relation}|${fait.cible}`;
      if (faitsVus.has(cle)) continue;

      // PREUVE : retrouver la phrase LITTÉRALE contenant le sujet et la
      // cible — COMPARAISON SANS ACCENTS : « téphrom… » (surface) contient
      // « tephro » (racine) — la version sensible aux accents perdait
      // TOUT savoir à mot accentué (bug découvert par le scénario S1).
      const sansAccents = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const preuve = decouperPhrases(tour.texte).find(
        (p) => {
          const pn = sansAccents(p);
          return pn.includes(sansAccents(fait.sujet).slice(0, 6)) && pn.includes(sansAccents(fait.cible).slice(0, 6));
        },
      );
      if (!preuve) continue; // aucune phrase littérale → pas de preuve → pas de savoir
      if (phrasesVues.has(preuve)) continue;
      phrasesVues.add(preuve);
      faitsVus.add(cle);

      const connaissance: ConnaissanceAuto = {
        sujet: fait.sujet,
        relation: fait.relation,
        cible: fait.cible,
        phraseOrigine: preuve,
        tourIndex,
        roleSource: tour.role,
      };
      connaissances.push(connaissance);
      connaissancesAuto.push(connaissance);
      versionStore += 1;

      // Paire de rappel « auto » : motif généré sur le concept NOUVEAU.
      const concept = premierConcept(preuve);
      if (concept && concept === fait.sujet) {
        pairesGenerees.push({
          motif: `auto:${fait.sujet} ?`,
          reponse: preuve,
          theme: `auto:${tour.role}`,
        });
      }
    }
  });

  return { connaissances, phrasesAnalysees, toursIgnores, pairesGenerees };
}

/**
 * PAIRES AUTO POUR LA CONSTRUCTION : les phrases d'origine des connaissances
 * auto-extraites, en format PaireCorpus — à fusionner aux paires du cortex
 * pour que le graphe de construction connaisse le savoir auto-miné.
 */
export function pairesAutoPourConstruction(): PaireCorpus[] {
  const vues = new Set<string>();
  const sortie: PaireCorpus[] = [];
  for (const c of connaissancesAuto) {
    if (vues.has(c.phraseOrigine)) continue;
    vues.add(c.phraseOrigine);
    sortie.push({ motif: `auto:${c.sujet} ?`, reponse: c.phraseOrigine, theme: `auto:${c.roleSource}` });
  }
  return sortie;
}

/** Vérifie qu'un fait auto-extrait est PRÉSENT dans les phrases données
 *  (garantie anti-invention — utilisée par les tests et l'audit). */
export function faitAncreDansPhrases(fait: FaitConceptuel, phrases: readonly string[]): boolean {
  return phrases.some((p) => p.toLowerCase().includes(fait.sujet.toLowerCase()) && p.toLowerCase().includes(fait.cible.toLowerCase()));
}

/** Vocabulaire étendu auto (exposition de diagnostic). */
export function tailleVocabulaireAuto(paires: readonly PaireCorpus[]): number {
  return extraireVocabulaire(paires).taille;
}
