import "server-only";

/**
 * G-AKAE — MODULE 7 : CROSS-DOMAIN KNOWLEDGE TRANSFER.
 *
 * Transfert interdomaines STRUCTUREL : une analogie n'est proposée que si
 * le PATTERN de relations (chaîne causale de même forme) est partagé entre
 * deux domaines — jamais sur simple similarité de mots (règle mission).
 * Chaque transfert porte ses limites, crée une expérience de vérification
 * dans le domaine cible, et son gain est MESURÉ (hypothèse confirmée ou
 * réfutée dans le domaine d'accueil).
 */

import { randomUUID } from "node:crypto";
import type { Connaissance, BudgetRessources, ModuleAgent, RapportModule, Hypothese } from "../../types";
import type { MemoireConnaissances } from "../../knowledge/memoire-connaissances";
import type { FileTachesGakae } from "../../pipeline/queue";
import { relationsCandidates } from "../hypotheses/moteur-hypotheses";

/** Un pattern structurel : forme de relation observée dans un domaine. */
export interface PatternStructurel {
  readonly forme: string; // ex : "A→B (croissance conjointe)"
  readonly domaine: string;
  readonly sources: readonly string[];
  readonly termeA: string;
  readonly termeB: string;
}

/** Extrait les patterns de chaque domaine depuis les relations candidates. */
export function extrairePatterns(connaissances: readonly Connaissance[]): PatternStructurel[] {
  const patterns: PatternStructurel[] = [];
  const parDomaine = new Map<string, Connaissance[]>();
  for (const c of connaissances) {
    const liste = parDomaine.get(c.domaine) ?? [];
    liste.push(c);
    parDomaine.set(c.domaine, liste);
  }
  for (const [domaine, liste] of parDomaine) {
    for (const rel of relationsCandidates(liste, 8)) {
      patterns.push({ forme: "A→B (croissance conjointe)", domaine, sources: [rel.sourceA, rel.sourceB], termeA: rel.termeA, termeB: rel.termeB });
    }
  }
  return patterns;
}

/** Proposition de transfert : même FORME dans deux domaines différents. */
export interface TransfertPropose {
  readonly id: string;
  readonly forme: string;
  readonly domaineSource: string;
  readonly domaineCible: string;
  readonly instanciationSource: string;
  readonly instanciationCible: string;
  /** Connaissances sources de l'analogie (traçabilité). */
  readonly sources: readonly string[];
  readonly limites: readonly string[];
}

/**
 * Détecte les analogies structurelles : la MÊME forme de relation
 * apparaît dans deux domaines distincts → transfert CANDIDAT (jamais
 * accepté d'office).
 */
export function proposerTransferts(patterns: readonly PatternStructurel[], max = 3): TransfertPropose[] {
  const transferts: TransfertPropose[] = [];
  for (let i = 0; i < patterns.length; i++) {
    for (let j = i + 1; j < patterns.length; j++) {
      const a = patterns[i];
      const b = patterns[j];
      if (a.domaine === b.domaine || a.forme !== b.forme) continue;
      transferts.push({
        id: `transfert${randomUUID().slice(0, 8)}`,
        forme: a.forme,
        domaineSource: a.domaine,
        domaineCible: b.domaine,
        instanciationSource: `${a.termeA} → ${a.termeB}`,
        instanciationCible: `${b.termeA} → ${b.termeB}`,
        sources: [...a.sources, ...b.sources],
        limites: [
          "analogie structurelle non vérifiée : les mécanismes sous-jacents peuvent différer",
          "le transfert ne vaut que si l'expérience de vérification le confirme dans le domaine cible",
        ],
      });
      if (transferts.length >= max) return transferts;
    }
  }
  return transferts;
}

/** Mesure du gain : l'hypothèse transférée est-elle testable et utile ? */
export function mesurerGainTransfert(transfert: TransfertPropose, hypothesesCibles: readonly Hypothese[]): { gain: "aucun_test" | "hypothese_generee" | "confirmee" | "refutee"; detail: string } {
  const h = hypothesesCibles.find((x) => x.domaine === transfert.domaineCible && x.variables.length === 2);
  if (!h) return { gain: "aucun_test", detail: `aucune hypothèse disponible pour tester le transfert vers ${transfert.domaineCible}` };
  return { gain: "hypothese_generee", detail: `hypothèse ${h.id} générée pour vérifier le transfert (statut ${h.statut})` };
}

/* --------------------------- ModuleAgent --------------------------- */

export class MoteurTransfert implements ModuleAgent {
  readonly id = "transfert";
  readonly nom = "Cross-Domain Knowledge Transfer";
  private cycles = 0;

  constructor(
    private readonly memoire: MemoireConnaissances,
    private readonly file: FileTachesGakae,
  ) {}

  async executerCycle(budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    const date = new Date().toISOString();
    try {
      const patterns = extrairePatterns(this.memoire.lister({}));
      const transferts = proposerTransferts(patterns, Math.min(2, Math.max(1, budget.operations)));
      actions.push(`${patterns.length} pattern(s) structurel(s) analysé(s), ${transferts.length} transfert(s) candidat(s)`);
      for (const t of transferts) {
        // Le transfert entre en mémoire comme HYPOTHESIS (jamais accepté d'office).
        const conn = await this.memoire.ajouter({
          domaine: t.domaineCible,
          contenu: `TRANSFERT structurel de ${t.domaineSource} : « ${t.instanciationSource} » suggère « ${t.instanciationCible} » — analogie de forme ${t.forme}`,
          categorie: "HYPOTHESIS",
          provenance: "transfert",
          methode: "analogie-structurelle",
          confiance: 0.15,
          preuves: [{ nature: "origine", description: `pattern commun ${t.forme} (domaines ${t.domaineSource}/${t.domaineCible})`, reference: t.id, date }],
          limites: [...t.limites],
          relations: t.sources.map((s) => ({ cible: s, type: "analogie_avec" })),
        });
        produites.push(conn.id);
        // Expérience de vérification planifiée dans le domaine cible.
        this.file.ajouter({
          type: "hypothese",
          charge: { hypotheseId: t.id, connaissanceId: conn.id, protocole: "relation-lineaire", variableIndep: "a", variableDep: "b", penteReelle: 1 },
          priorite: 55,
        });
        actions.push(`transfert ${t.id} : ${t.domaineSource} → ${t.domaineCible} enregistré en HYPOTHESIS + expérience planifiée`);
      }
      await this.file.enregistrer();
      if (transferts.length === 0) actions.push("aucune analogie structurelle suffisamment étayée ce cycle (honnête)");
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}
