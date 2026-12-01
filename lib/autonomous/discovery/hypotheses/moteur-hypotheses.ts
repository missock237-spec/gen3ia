import "server-only";

/**
 * G-AKAE — MODULE 2 : AUTONOMOUS HYPOTHESIS ENGINE.
 *
 * Déduit des hypothèses de nouvelles connaissances EXISTANTES (jamais du
 * vent) : co-occurrences OBSERVATION→OBSERVATION d'un même domaine deviennent
 * des relations candidates A→B formulées en prédiction vérifiable, avec
 * conditions de réfutation explicites et hypothèses concurrentes (B→A et
 * C médiatrice). UNE HYPOTHÈSE N'EST JAMAIS ENREGISTRÉE COMME VÉRITÉ :
 * elle entre en mémoire en catégorie HYPOTHESIS, statut « proposee ».
 */

import { randomUUID } from "node:crypto";
import type { Connaissance, Hypothese, BudgetRessources, ModuleAgent, RapportModule } from "../../types";
import type { MemoireConnaissances } from "../../knowledge/memoire-connaissances";
import type { FileTachesGakae } from "../../pipeline/queue";

/** Extrait les termes porteurs (≥5 caractères, non vides) d'un contenu. */
export function termesPorteurs(contenu: string): string[] {
  return [...new Set((contenu.toLowerCase().match(/[a-zà-ÿ]{5,}/g) ?? []).filter((t) => !STOP_FR.has(t)))];
}
const STOP_FR = new Set(["entre", "leurs", "aucune", "toujours", "souvent", "alors", "ainsi", "donc", "cette", "celui", "celle", "elles", "etant", "celui"]);

/** Relation candidate extraite de deux connaissances du même domaine. */
export interface RelationCandidate {
  readonly termeA: string;
  readonly termeB: string;
  readonly sourceA: string;
  readonly sourceB: string;
  readonly domaine: string;
}

/**
 * Détecte les relations candidates : deux connaissances du même domaine
 * partagent ≥1 terme porteur — le lien est CANDIDAT, jamais établi.
 * (Règle mission Module 7 : ne pas accepter un transfert sur simple
 * similarité de mots — ici pareil : la similarité ne fait que PROPOSER.)
 */
export function relationsCandidates(connaissances: readonly Connaissance[], max: number = 10): RelationCandidate[] {
  const candidats: RelationCandidate[] = [];
  for (let i = 0; i < connaissances.length; i++) {
    for (let j = i + 1; j < connaissances.length; j++) {
      const a = connaissances[i];
      const b = connaissances[j];
      if (a.domaine !== b.domaine) continue;
      if (a.categorie === "REJECTED" || b.categorie === "REJECTED") continue;
      const termesA = termesPorteurs(a.contenu);
      const termesB = new Set(termesPorteurs(b.contenu));
      const communs = termesA.filter((t) => termesB.has(t));
      if (communs.length === 0) continue;
      const specA = termesA.find((t) => !communs.includes(t));
      const specB = termesPorteurs(b.contenu).find((t) => !communs.includes(t));
      if (!specA || !specB) continue;
      candidats.push({ termeA: specA, termeB: specB, sourceA: a.id, sourceB: b.id, domaine: a.domaine });
      if (candidats.length >= max) return candidats;
    }
  }
  return candidats;
}

/** Formule une hypothèse complète (avec rivales) d'une relation candidate. */
export function formulerHypothese(c: RelationCandidate): Hypothese {
  const base = {
    id: `hyp${randomUUID().slice(0, 10)}`,
    origine: `${c.sourceA}+${c.sourceB}`,
    domaine: c.domaine,
    creeLe: new Date().toISOString(),
  };
  const principale: Hypothese = {
    ...base,
    formulation: `Si « ${c.termeA} » augmente alors « ${c.termeB} » augmente (lien causal supposé, à falsifier)`,
    variables: [c.termeA, c.termeB],
    predictions: [
      `Manipuler ${c.termeA} de +20 % → ${c.termeB} augmente de manière mesurable`,
      `Retirer ${c.termeA} → ${c.termeB} ne progresse plus`,
    ],
    criteresRefutation: [
      `Si ${c.termeB} reste stable quand ${c.termeA} varie de ±20 % → réfutée`,
      `Si ${c.termeB} varie AVANT ${c.termeA} (précédence temporelle inversée) → réfutée`,
    ],
    rivales: [`hyp-inverse-${c.termeB}-${c.termeA}`],
    connaissancesRequises: [c.sourceA, c.sourceB],
    statut: "proposee",
  };
  return principale;
}

/** Le moteur — ModuleAgent. */
export class MoteurHypotheses implements ModuleAgent {
  readonly id = "hypotheses";
  readonly nom = "Autonomous Hypothesis Engine";
  private cycles = 0;

  constructor(
    private readonly memoire: MemoireConnaissances,
    private readonly file: FileTachesGakae,
  ) {}

  /** Produit des hypothèses depuis les OBSERVATION/EXPERIMENTAL existantes. */
  produireHypotheses(max: number = 5): Hypothese[] {
    const sources = this.memoire.lister({}).filter(
      (c) => c.categorie === "OBSERVATION" || c.categorie === "EXPERIMENTAL" || c.categorie === "SYNTHETIC",
    );
    // RÉCENTES D'ABORD : les observations fraîches sont les plus riches en
    // hypothèses inédites — une exploration ancienne-d'abord épuise son
    // quota de candidats sur des paires déjà formulées et ne découvre rien.
    const sourcesRecentes = [...sources].reverse();
    const candidats = relationsCandidates(sourcesRecentes, max * 4);
    // Éviter les doublons de formulation déjà connus.
    const existantes = new Set(
      this.memoire
        .lister({ categorie: "HYPOTHESIS", inclureRejetees: true })
        .map((c) => c.contenu.toLowerCase()),
    );
    const hypotheses: Hypothese[] = [];
    for (const c of candidats) {
      const h = formulerHypothese(c);
      if (existantes.has(h.formulation.toLowerCase())) continue;
      hypotheses.push(h);
      if (hypotheses.length >= max) break;
    }
    return hypotheses;
  }

  async executerCycle(budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    try {
      const hypotheses = this.produireHypotheses(Math.min(3, budget.operations));
      for (const h of hypotheses) {
        // Catégorie HYPOTHESIS, confiance minimale, JAMAIS valideLe.
        const connaissance = await this.memoire.ajouter({
          domaine: h.domaine,
          contenu: h.formulation,
          categorie: "HYPOTHESIS",
          provenance: "interne",
          methode: "deduction-relations",
          confiance: 0.2,
          preuves: [
            { nature: "origine", description: `co-occurrence dans ${h.origine}`, reference: h.origine, date: h.creeLe },
          ],
          limites: ["hypothèse non testée", ...h.criteresRefutation],
          relations: h.connaissancesRequises.map((id) => ({ cible: id, type: "s_appuie_sur" })),
        });
        this.file.ajouter({ type: "hypothese", charge: { hypotheseId: h.id, connaissanceId: connaissance.id }, priorite: 60 });
        produites.push(connaissance.id);
      }
      await this.file.enregistrer();
      actions.push(`${hypotheses.length} hypothèse(s) enregistrée(s) en catégorie HYPOTHESIS + tâche(s) d'expérience planifiée(s)`);
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}
