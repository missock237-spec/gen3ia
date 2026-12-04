/**
 * MOTEUR DE DÉDUCTION GEN3 — raisonnement symbolique honnête (demande
 * propriétaire 2026-12-04 : « améliore ses capacités de déduction »).
 *
 * Chaînage AVANT déterministe sur des faits `sujet-prédicat-objet` et des
 * règles « si P alors Q » avec VARIABLES simples (le joker "?" s'unifie par
 * ÉGALITÉ, jamais par logique floue). Propriétés mesurables :
 *  - CONFANCE PROPAGÉE : confiance(conclusion) = confiance(fait) × confiance(règle) ;
 *  - CONTRADICTIONS : même sujet+prédicat, objets distincts → signalées,
 *    jamais résolues en silence ;
 *  - EXPLICABILITÉ : chaque conclusion garde sa chaîne de dérivation
 *    (faits d'origine + règle appliquée) — gen3 peut DIRE pourquoi.
 *
 * Frontières honnêtes : logique du premier ordre bornée (pas d'inférence
 * récursive infinie — budget de pas explicite), aucune invention de fait,
 * aucune fusion implicite de termes.
 */

export interface Fait {
  readonly sujet: string;
  readonly predicat: string;
  readonly objet: string;
  /** Confiance 0..1 (mesure, source d'entraînement, capteur…). */
  readonly confiance: number;
  /** D'où vient ce fait (source citable) — encourage la vérification. */
  readonly source?: string;
}

export interface Motif {
  /** "?" = variable ; toute autre chaîne = égalité stricte. */
  readonly sujet?: string;
  readonly predicat?: string;
  readonly objet?: string;
}

export interface Regle {
  readonly nom: string;
  /** Conditions conjonctives (ET) — le motif ?x doit unifier sur LE MÊME sujet. */
  readonly si: readonly Motif[];
  readonly alors: { predicat: string; objet: string };
  /** Fiabilité de la règle elle-même (0..1) — se propage aux conclusions. */
  readonly confiance: number;
}

export interface Conclusion {
  readonly fait: Fait;
  /** Traçabilité : faits d'origine + règle → « gen3 peut dire pourquoi ». */
  readonly derivation: readonly string[];
}

export interface Contradiction {
  readonly sujet: string;
  readonly predicat: string;
  readonly objetA: string;
  readonly objetB: string;
  readonly confianceA: number;
  readonly confianceB: number;
}

const MAX_FAITS = 5_000;
const MAX_REGLES = 500;

export class MoteurDeduction {
  private readonly faits: Fait[] = [];
  private readonly regles: Regle[] = [];

  ajouterFait(fait: Fait): this {
    if (this.faits.length >= MAX_FAITS) return this;
    this.faits.push(fait);
    return this;
  }

  ajouterRegle(regle: Regle): this {
    if (this.regles.length >= MAX_REGLES) return this;
    this.regles.push(regle);
    return this;
  }

  /** Unifie un motif contre un fait ; renvoie la liaison des variables "?" du motif. */
  private unifier(motif: Motif, fait: Fait): Map<string, string> | null {
    const liaisons = new Map<string, string>();
    const couples: Array<[string | undefined, string, string]> = [
      [motif.sujet, "sujet", fait.sujet],
      [motif.predicat, "predicat", fait.predicat],
      [motif.objet, "objet", fait.objet],
    ];
    for (const [attendu, champ, valeur] of couples) {
      if (attendu === undefined) continue;
      if (attendu === "?") {
        const existant = liaisons.get(champ);
        if (existant === undefined) liaisons.set(champ, valeur);
        else if (existant !== valeur) return null; // même variable, valeurs différentes
      } else if (attendu !== valeur) {
        return null;
      }
    }
    return liaisons;
  }

  /**
   * Chaînage avant borné. Une règle exige que TOUS ses motifs se réalisent
   * sur le MÊME sujet (variable "?" cohérente à travers les conditions).
   */
  deriver(options: { pasMax?: number } = {}): { conclusions: Conclusion[]; contradictions: Contradiction[]; pas: number } {
    const pasMax = Math.min(options.pasMax ?? 8, 16);
    const conclusions: Conclusion[] = [];
    const clesConnues = new Set(this.faits.map((f) => `${f.sujet}::${f.predicat}::${f.objet}`));
    let pas = 0;
    while (pas < pasMax) {
      let nouvelle = false;
      for (const regle of this.regles) {
        // index des faits par sujet pour garder les conditions sur un même sujet
        const parSujet = new Map<string, Fait[]>();
        for (const f of this.faits) {
          const liste = parSujet.get(f.sujet) ?? [];
          liste.push(f);
          parSujet.set(f.sujet, liste);
        }
        for (const [sujet, faitsSujet] of parSujet) {
          const derivation: string[] = [];
          let confiance = regle.confiance;
          let complet = true;
          for (const motif of regle.si) {
            const realisation = faitsSujet.find((f) => {
              const motifLocal: Motif = { ...motif, sujet: motif.sujet === "?" ? sujet : motif.sujet };
              return this.unifier(motifLocal, f) !== null;
            });
            if (!realisation) { complet = false; break; }
            confiance *= realisation.confiance;
            derivation.push(`${realisation.sujet} · ${realisation.predicat} · ${realisation.objet} (${realisation.source ?? "sans source"})`);
          }
          if (!complet) continue;
          const conclusion: Fait = {
            sujet,
            predicat: regle.alors.predicat,
            objet: regle.alors.objet,
            confiance: Math.round(confiance * 1000) / 1000,
            source: `règle:${regle.nom}`,
          };
          const cle = `${conclusion.sujet}::${conclusion.predicat}::${conclusion.objet}`;
          if (clesConnues.has(cle)) continue; // déjà dérivé (déduplication sémantique)
          clesConnues.add(cle);
          this.faits.push(conclusion);
          conclusions.push({ fait: conclusion, derivation });
          nouvelle = true;
        }
      }
      pas += 1;
      if (!nouvelle) break;
    }
    return { conclusions, contradictions: this.detecterContradictions(), pas };
  }

  /**
   * Contradictions explicites : même sujet + PRÉDICAT À VALEUR UNIQUE avec
   * objets distincts. HONNÊTETÉ : un prédicat relationnel (« a », « voit »)
   * n'est PAS exclusif — avoir des tests ET un audit n'est pas contradictoire.
   * Seuls les prédicats qui portent UNE valeur (mesure, état, coût…) le sont.
   */
  detecterContradictions(): Contradiction[] {
    const PREDICATS_A_VALEUR_UNIQUE = new Set(["indique", "vaut", "coute", "mesure", "statut", "état", "score", "résultat", "est à"]);
    const parCle = new Map<string, Fait[]>();
    for (const f of this.faits) {
      if (!PREDICATS_A_VALEUR_UNIQUE.has(f.predicat)) continue;
      const cle = `${f.sujet}::${f.predicat}`;
      const liste = parCle.get(cle) ?? [];
      liste.push(f);
      parCle.set(cle, liste);
    }
    const sortis: Contradiction[] = [];
    for (const liste of parCle.values()) {
      for (let i = 0; i < liste.length; i++) {
        for (let j = i + 1; j < liste.length; j++) {
          const a = liste[i]!, b = liste[j]!;
          if (a.objet !== b.objet) {
            sortis.push({ sujet: a.sujet, predicat: a.predicat, objetA: a.objet, objetB: b.objet, confianceA: a.confiance, confianceB: b.confiance });
          }
        }
      }
    }
    return sortis;
  }

  tousLesFaits(): readonly Fait[] { return this.faits; }
}
