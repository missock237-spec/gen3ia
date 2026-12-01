import "server-only";

/**
 * G-AKAE — COMPARATEUR D'HYPOTHÈSES (mission §4).
 *
 * Compare plusieurs hypothèses concurrentes : détecte leurs contradictions
 * logiques, les classe par preuves, et ÉLIMINE celles qui échouent aux
 * tests (statut réfutée en mémoire — conservée, jamais supprimée).
 * Ne transforme JAMAIS une hypothèse en connaissance confirmée ici.
 */

import type { Connaissance, PreuveConnaissance, Experience } from "../../types";
import type { MemoireConnaissances } from "../../knowledge/memoire-connaissances";

/** Opposition logique : même variable, effets opposés (augmente vs diminue). */
export interface ContradictionHypotheses {
  readonly idA: string;
  readonly idB: string;
  readonly variable: string;
  readonly motif: string;
}

/** Détecte les oppositions logiques entre formulations d'hypothèses. */
export function detecterContradictionsEntreHypotheses(hypotheses: readonly Connaissance[]): ContradictionHypotheses[] {
  const contradictions: ContradictionHypotheses[] = [];
  for (let i = 0; i < hypotheses.length; i++) {
    for (let j = i + 1; j < hypotheses.length; j++) {
      const a = hypotheses[i];
      const b = hypotheses[j];
      const varsA = [...a.contenu.matchAll(/«\s*([^»]+?)\s*»/g)].map((m) => m[1]);
      const varsB = new Set([...b.contenu.matchAll(/«\s*([^»]+?)\s*»/g)].map((m) => m[1]));
      const variableCommune = varsA.find((v) => varsB.has(v));
      if (!variableCommune) continue;
      const monteA = /augmente|croît|accélère/i.test(a.contenu);
      const monteB = /augmente|croît|accélère/i.test(b.contenu);
      const baisseA = /diminue|baisse|ralentit|décroît/i.test(a.contenu);
      const baisseB = /diminue|baisse|ralentit|décroît/i.test(b.contenu);
      if ((monteA && baisseB) || (baisseA && monteB)) {
        contradictions.push({
          idA: a.id,
          idB: b.id,
          variable: variableCommune,
          motif: `effets opposés sur « ${variableCommune} » (${monteA ? "croît" : "décroît"} vs ${monteB ? "croît" : "décroît"})`,
        });
      }
    }
  }
  return contradictions;
}

/** Score de force d'une hypothèse : preuves × confiance (transparent). */
export function scorerForceHypothese(h: Connaissance): number {
  const poidsParNature: Record<string, number> = {
    demo_formelle: 1,
    experimentale: 0.7,
    mathematique: 0.8,
    confirmation_independante: 0.9,
    contre_exemple: -1,
    origine: 0.1,
    logique: 0.3,
  };
  const preuves = h.preuves.reduce((s, p) => s + (poidsParNature[p.nature] ?? 0.1), 0);
  return Math.round(Math.max(0, (0.5 + 0.5 * Math.tanh(preuves)) * h.confiance) * 1000) / 1000;
}

/** Classement des rivales avec contradictions explicitées. */
export function comparerRivales(hypotheses: readonly Connaissance[]): { classement: ReadonlyArray<{ id: string; force: number }>; contradictions: readonly ContradictionHypotheses[] } {
  const classement = hypotheses
    .map((h) => ({ id: h.id, force: scorerForceHypothese(h) }))
    .sort((a, b) => b.force - a.force);
  return { classement, contradictions: detecterContradictionsEntreHypotheses(hypotheses) };
}

/* ------------------- Élimination après tests ------------------- */

export interface ResultatElimination {
  readonly eliminees: readonly string[];
  readonly conservees: readonly string[];
  readonly raisons: ReadonlyArray<string>;
}

/**
 * ÉLIMINE les hypothèses réfutées par les expériences réelles : toute
 * expérience concluante "refutee" sur une hypothèse → statut REJECTED
 * en mémoire (conservé avec sa preuve). Les réfutées ne sont plus
 * candidates. Rien n'est promu automatiquement ici.
 */
export async function eliminerHypothesesRefutees(
  memoire: MemoireConnaissances,
  experiences: readonly Experience[],
): Promise<ResultatElimination> {
  const eliminees: string[] = [];
  const conservees: string[] = [];
  const raisons: string[] = [];
  const dejaTraitees = new Set<string>();
  for (const exp of experiences) {
    if (exp.rapport?.conclusion !== "refutee") continue;
    const hypId = exp.hypotheseId;
    if (dejaTraitees.has(hypId)) continue;
    dejaTraitees.add(hypId);
    // L'expérience référence la connaissance HYPOTHESIS via son id d'hypothèse :
    // on retrouve la connaissance candidate par relations ou par origine.
    const candidates = memoire
      .lister({ categorie: "HYPOTHESIS", inclureRejetees: true })
      .filter((c) => c.relations.some((r) => r.cible.includes(hypId) || c.id === hypId));
    const cible = candidates[0];
    if (!cible) continue;
    const preuve: PreuveConnaissance = {
      nature: "contre_exemple",
      description: `expérience ${exp.id} (graine ${exp.graine}) : ${exp.rapport.preuve}`,
      reference: exp.id,
      date: new Date().toISOString(),
    };
    await memoire.rejeter(cible.id, preuve);
    eliminees.push(cible.id);
    raisons.push(`${cible.id} éliminée : réfutée par ${exp.id} (${exp.rapport.preuve})`);
  }
  for (const h of memoire.lister({ categorie: "HYPOTHESIS", inclureRejetees: true })) {
    if (!eliminees.includes(h.id)) conservees.push(h.id);
  }
  return { eliminees, conservees, raisons };
}

/* --------------------------- ModuleAgent --------------------------- */

import type { BudgetRessources, ModuleAgent, RapportModule } from "../../types";

export class ComparateurHypotheses implements ModuleAgent {
  readonly id = "comparateur";
  readonly nom = "Hypothesis Comparator & Eliminator";
  private cycles = 0;

  constructor(
    private readonly memoire: MemoireConnaissances,
    private readonly experiences: readonly Experience[],
  ) {}

  async executerCycle(_budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    try {
      const hyps = this.memoire.lister({ categorie: "HYPOTHESIS", inclureRejetees: true });
      const comparaison = comparerRivales(hyps);
      actions.push(`${hyps.length} hypothèse(s) comparée(s) ; contradictions logiques : ${comparaison.contradictions.length}`);
      for (const c of comparaison.contradictions.slice(0, 3)) {
        actions.push(`contradiction ${c.idA} ↔ ${c.idB} : ${c.motif} → arbitrage par expérience requis`);
      }
      const elimination = await eliminerHypothesesRefutees(this.memoire, this.experiences);
      if (elimination.eliminees.length > 0) {
        produites.push(...elimination.eliminees);
        actions.push(`${elimination.eliminees.length} hypothèse(s) ÉLIMINÉE(s) après tests`);
        for (const r of elimination.raisons) actions.push(r);
      } else {
        actions.push("aucune élimination ce cycle (aucune expérience réfutante)");
      }
      // Journaliser la comparaison comme trace traçable en mémoire.
      if (comparaison.contradictions.length > 0) {
        const trace = await this.memoire.ajouter({
          domaine: "logique",
          contenu: `Comparaison d'hypothèses : ${comparaison.contradictions.map((c) => `${c.idA}↔${c.idB} (${c.variable})`).join(", ")} — arbitrage par expérience nécessaire`,
          categorie: "DERIVED",
          provenance: "interne",
          methode: "comparateur-hypotheses",
          confiance: 0.5,
          limites: ["trace d'arbitrage — pas une connaissance du monde"],
        });
        produites.push(trace.id);
      }
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}
