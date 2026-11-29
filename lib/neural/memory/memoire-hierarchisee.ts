/**
 * MÉMOIRE HIÉRARCHISÉE — ÉTAPE D (Phase 4) + ÉTAPE J (statuts épistémiques).
 *
 * Une CONNAISSANCE Gen3 n'est plus une ligne de base de données : c'est un
 * enregistrement TRAÇABLE portant son étage mémoire, son statut épistémique,
 * sa provenance, sa confiance et son historique de modification.
 *
 * ÉTAGES (hiérarchie réelle) :
 *   immediat  — le tour courant (entrées + résultats temporaires) ;
 *   travail   — hypothèses et relations actives de la tâche en cours ;
 *   long_terme — faits appris et consolidés (cortex + graphe) ;
 *   episodique — historique des expériences (tours, erreurs, résultats) ;
 *   semantique — concepts/relations dérivés (graphe de construction).
 *
 * STATUTS ÉPISTÉMIQUES (Phase 10 — jamais mélangés) :
 *   CONFIRME : issu du corpus validé ou énoncé explicitement par l'utilisateur ;
 *   PROBABLE : extrait automatiquement d'un dialogue (P1-5) — confiance < 1 ;
 *   DÉDUIT  : produit par le raisonneur avec sa chaîne de prémisses ;
 *   HYPOTHETIQUE : posé par le système sans preuve littérale ;
 *   INCONNU : la mémoire ne porte rien de fiable sur le sujet ;
 *   CONTRADICTOIRE : deux connaissances en opposition directionnelle.
 *
 * RÈGLES DURES (Fiabilité) :
 *  · une connaissance PROBABLE ne devient JAMAIS CONFIRMÉE automatiquement —
 *    seule une source corpus/utilisateur élève le statut ;
 *  · une contradiction est DÉTECTÉE (conflit directionnel sur sujet proche),
 *    les deux versions sont CONSERVÉES avec leur statut — jamais écrasées ;
 *  · l'oubli est SÉLECTIF : confiance faible + âge élevé seulement.
 */

import { randomUUID } from "node:crypto";

import { conflitRepresentations } from "../fusion/mathematique-ondes";
import { cosinusOndes } from "../fusion/mathematique-ondes";

export type StatutConnaissance =
  | "CONFIRME"
  | "PROBABLE"
  | "DEDUIT"
  | "HYPOTHETIQUE"
  | "INCONNU"
  | "CONTRADICTOIRE";

export type EtageMemoire = "immediat" | "travail" | "long_terme" | "episodique" | "semantique";

export type SourceConnaissance = "corpus" | "dialogue" | "deduction" | "utilisateur" | "systeme";

/** Connaissance traçable — le FORMAT COMMUN partagé entre modules. */
export interface Connaissance {
  id: string;
  /** Format commun sujet-relation-cible (même forme que le graphe). */
  sujet: string;
  relation: string;
  cible: string;
  statut: StatutConnaissance;
  /** Confiance ∈ [0,1] — les sources corpus/utilisateur naissent à 1. */
  confiance: number;
  etage: EtageMemoire;
  provenance: {
    source: SourceConnaissance;
    phraseOrigine?: string;
    horodatage: string;
  };
  /** Chaîne de prémisses pour les DÉDUITES (traçabilité du syllogisme). */
  chaine?: string[];
  /** Historique des modifications (traçabilité totale). */
  historique: Array<{ horodatage: string; changement: string }>;
  /** Représentation ondulatoire (pour conflit/rappel associatif). */
  representation: number[];
}

/** Seuil de conflit directionnel au-delà duquel deux faits contradictent. */
const SEUIL_CONFLIT = 0.5;
/** Seuil de ressemblance de sujet pour rapprocher deux faits. */
const SEUIL_SUJET = 0.72;

/** Confiance initiale selon la source (jamais auto-promue ensuite). */
function confianceInitiale(source: SourceConnaissance): number {
  switch (source) {
    case "corpus":
    case "utilisateur":
      return 1;
    case "deduction":
      return 0.9;
    case "dialogue":
      return 0.7;
    default:
      return 0.5;
  }
}

/** Statut initial selon la source (CONFIRMÉ réservé au corpus/utilisateur). */
function statutInitial(source: SourceConnaissance): StatutConnaissance {
  if (source === "corpus" || source === "utilisateur") return "CONFIRME";
  if (source === "deduction") return "DEDUIT";
  if (source === "dialogue") return "PROBABLE";
  return "HYPOTHETIQUE";
}

/** ÉTAGE ÉPISODIQUE : une expérience vécue (tour réel, traçable). */
export interface Episode {
  horodatage: string;
  question: string;
  reponse: string;
  source: string;
}

const CAP_EPISODES = 100;

/**
 * MÉMOIRE HIÉRARCHISÉE — stocke, cherche, détecte les contradictions,
 * oublie sélectivement. Pur TypeScript (aucune dépendance moteur).
 */
export class MemoireHierarchisee {
  private readonly connaissances = new Map<string, Connaissance>();
  /** ÉTAGE ÉPISODIQUE : historique borné des tours réels. */
  private readonly episodes: Episode[] = [];
  private maintenant = Date.now();

  /** ENREGISTRE UN ÉPISODE (P0-2 — étage épisodique réel, borné à 100). */
  enregistrerEpisode(episode: { question: string; reponse: string; source: string }): void {
    this.episodes.push({
      horodatage: new Date(this.maintenant).toISOString(),
      question: episode.question.slice(0, 500),
      reponse: episode.reponse.slice(0, 500),
      source: episode.source,
    });
    if (this.episodes.length > CAP_EPISODES) this.episodes.splice(0, this.episodes.length - CAP_EPISODES);
  }

  /** DERNIERS ÉPISODES (récupération de l'étage épisodique). */
  derniersEpisodes(n: number): Episode[] {
    return this.episodes.slice(-n);
  }

  /** Avance l'horloge interne (tests : vieillissement contrôlé). */
  avancerTemps(ms: number): void {
    this.maintenant += ms;
  }

  /**
   * RETIENT une connaissance : dédup (fait identique → historique enrichi,
   * jamais de doublon), détection de CONTRADICTION par conflit directionnel
   * (les deux versions coexistent, la nouvelle est marquée), statut/confiance
   * dérivés de la source — jamais auto-promus après coup.
   */
  retenir(entree: {
    sujet: string;
    relation: string;
    cible: string;
    source: SourceConnaissance;
    etage?: EtageMemoire;
    phraseOrigine?: string;
    chaine?: string[];
    representation: number[];
  }): { connaissance: Connaissance; contradictionAvec: Connaissance | null; doublon: boolean } {
    const cle = `${entree.sujet}|${entree.relation}|${entree.cible}`;
    const existant = this.connaissances.get(cle);
    if (existant) {
      // DÉDOUBLONNAGE : même fait — on enrichit l'historique, pas la table.
      existant.historique.push({ horodatage: new Date(this.maintenant).toISOString(), changement: `ré-observé via ${entree.source}` });
      return { connaissance: existant, contradictionAvec: null, doublon: true };
    }

    // CONTRADICTION : même sujet+relation, direction opposée sur la cible.
    let contradictionAvec: Connaissance | null = null;
    for (const c of this.connaissances.values()) {
      if (c.sujet !== entree.sujet || c.relation !== entree.relation) continue;
      const conflit = conflitRepresentations(c.representation, entree.representation);
      const memeCible = c.cible === entree.cible;
      const sujetProche = cosinusOndes(
        representationSujet(c.sujet),
        representationSujet(entree.sujet),
      );
      if (!memeCible && (conflit >= SEUIL_CONFLIT || sujetProche >= SEUIL_SUJET)) {
        contradictionAvec = c;
        break;
      }
    }

    const connaissance: Connaissance = {
      id: randomUUID(),
      sujet: entree.sujet,
      relation: entree.relation,
      cible: entree.cible,
      statut: contradictionAvec ? "CONTRADICTOIRE" : statutInitial(entree.source),
      confiance: contradictionAvec ? Math.min(confianceInitiale(entree.source), 0.6) : confianceInitiale(entree.source),
      etage: entree.etage ?? (entree.source === "deduction" ? "semantique" : "long_terme"),
      provenance: { source: entree.source, phraseOrigine: entree.phraseOrigine, horodatage: new Date(this.maintenant).toISOString() },
      chaine: entree.chaine,
      historique: [{ horodatage: new Date(this.maintenant).toISOString(), changement: `créée via ${entree.source}${contradictionAvec ? " — CONTRADICTION détectée" : ""}` }],
      representation: entree.representation,
    };
    this.connaissances.set(cle, connaissance);
    return { connaissance, contradictionAvec, doublon: false };
  }

  /** ÉLÈVE le statut — UNIQUEMENT depuis une source corpus/utilisateur. */
  confirmer(id: string, source: SourceConnaissance): Connaissance | null {
    // La table est clé par fait (sujet|relation|cible) — l'id est cherché
    // dans les valeurs (la clé du fait n'est pas l'id de la connaissance).
    const c = [...this.connaissances.values()].find((k) => k.id === id) ?? null;
    if (!c) return null;
    if (source !== "corpus" && source !== "utilisateur") {
      // RÈGLE DURE : un PROBABLE/DEDUIT ne s'auto-confirme jamais.
      c.historique.push({ horodatage: new Date(this.maintenant).toISOString(), changement: `tentative d'auto-confirmation via ${source} REFUSÉE` });
      return c;
    }
    c.statut = "CONFIRME";
    c.confiance = 1;
    c.historique.push({ horodatage: new Date(this.maintenant).toISOString(), changement: `confirmée par ${source}` });
    return c;
  }

  /** RECHERCHE SÉMANTIQUE : faits dont le sujet répond à la requête. */
  chercherSemantique(sujet: string): Connaissance[] {
    const v = representationSujet(sujet);
    return [...this.connaissances.values()]
      .filter((c) => cosinusOndes(representationSujet(c.sujet), v) >= 0.6)
      .sort((a, b) => b.confiance - a.confiance || a.sujet.localeCompare(b.sujet));
  }

  /** RECHERCHE CONTEXTUELLE : par ressemblance de représentation d'onde. */
  chercherContextuel(representation: readonly number[], seuil = 0.5): Connaissance[] {
    return [...this.connaissances.values()]
      .filter((c) => cosinusOndes(c.representation, representation) >= seuil)
      .sort((a, b) => cosinusOndes(b.representation, representation) - cosinusOndes(a.representation, representation));
  }

  /** CONTRADICTIONS connues (statut CONTRADICTOIRE). */
  contradictions(): Connaissance[] {
    return [...this.connaissances.values()].filter((c) => c.statut === "CONTRADICTOIRE");
  }

  /**
   * OUBLI SÉLECTIF : ne supprime que les connaissances à confiance STRICTEMENT
   * inférieure au seuil ET vieilles de plus de l'âge minimal. Les CONFIRMÉES
   * et DÉDUITES avec chaîne sont épargnées (le savoir dérivé coûte cher à
   * produire).
   */
  oubliSelectif(confianceMin = 0.5, ageMinMs = 30 * 24 * 3600 * 1000): number {
    const now = this.maintenant;
    let oublies = 0;
    for (const [cle, c] of this.connaissances) {
      const age = now - new Date(c.provenance.horodatage).getTime();
      const epargnee = c.statut === "CONFIRME" || (c.statut === "DEDUIT" && c.chaine?.length);
      if (!epargnee && c.confiance < confianceMin && age >= ageMinMs) {
        this.connaissances.delete(cle);
        oublies += 1;
      }
    }
    return oublies;
  }

  /** Compteurs par étage (télémétrie mémoire réelle). */
  statistiques(): Record<EtageMemoire | "total" | "contradictoires" | "episodes", number> {
    const stats = { immediat: 0, travail: 0, long_terme: 0, episodique: 0, semantique: 0, total: this.connaissances.size, contradictoires: 0, episodes: this.episodes.length } as Record<EtageMemoire | "total" | "contradictoires" | "episodes", number>;
    for (const c of this.connaissances.values()) {
      stats[c.etage] += 1;
      if (c.statut === "CONTRADICTOIRE") stats.contradictoires += 1;
    }
    return stats;
  }

  /** Export complet (persistance / audit). */
  exporterEtat(): { horodatage: string; connaissances: Connaissance[]; episodes: Episode[] } {
    return { horodatage: new Date(this.maintenant).toISOString(), connaissances: [...this.connaissances.values()], episodes: [...this.episodes] };
  }

  /**
   * IMPORT D'ÉTAT (P0-2) : restaure les connaissances persistées — dédup par
   * fait (une entrée existante garde son historique plus riche), épisodes
   * réinjectés (bornés). Retourne le nombre de connaissances restaurées.
   */
  importerEtat(etat: { connaissances?: Connaissance[]; episodes?: Episode[] }): number {
    let restaurees = 0;
    for (const c of etat.connaissances ?? []) {
      if (!c || typeof c.sujet !== "string" || typeof c.relation !== "string" || typeof c.cible !== "string") continue;
      const cle = `${c.sujet}|${c.relation}|${c.cible}`;
      const existante = this.connaissances.get(cle);
      if (existante) {
        if (c.historique?.length && c.historique.length > existante.historique.length) {
          this.connaissances.set(cle, c); // l'état persisté est plus riche
        }
        continue;
      }
      if (typeof c.confiance !== "number" || !c.provenance || !Array.isArray(c.representation)) continue;
      this.connaissances.set(cle, { ...c, historique: c.historique ?? [] });
      restaurees += 1;
    }
    for (const e of etat.episodes ?? []) {
      if (!e || typeof e.question !== "string" || typeof e.reponse !== "string") continue;
      this.episodes.push(e);
    }
    if (this.episodes.length > CAP_EPISODES) this.episodes.splice(0, this.episodes.length - CAP_EPISODES);
    return restaurees;
  }
}

/**
 * Représentation vectorielle d'un sujet (déterministe, sans réseau) :
 * hachage de trigrammes → vecteur 32D normalisé. Le conflit/similarité
 * directionnels fonctionnent sur ce support commun.
 */
export function representationSujet(sujet: string): number[] {
  const v = new Array<number>(32).fill(0);
  const normalise = sujet.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  for (let i = 0; i + 3 <= normalise.length; i++) {
    const tri = normalise.slice(i, i + 3);
    let h = 0;
    for (let j = 0; j < tri.length; j++) h = (h * 31 + tri.charCodeAt(j)) | 0;
    v[Math.abs(h) % 32] += 1;
  }
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / n);
}
