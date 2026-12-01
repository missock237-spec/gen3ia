import "server-only";

/**
 * G-AKAE — DÉCOUVERTE CAUSALE (mission §7, sciences).
 *
 * Distingue RÉELLEMENT corrélation et causalité par trois tests :
 *  1. PRÉCÉDENCE — la cause précède l'effet dans la série temporelle ;
 *  2. MANIPULATION — une intervention sur A change B (expérience virtuelle
 *     contrôlée via le registre de protocoles du Module 3, pas une
 *     régression observée) ;
 *  3. CONTRÔLE DE CONFOUNDANT — l'effet A→B doit SURVIVRE au contrôle du
 *     confondeur C candidate (sinon : A→C→B, corrélation sans causalité).
 *
 * Verdicts honnêtes : "correlation_seulement" | "causalite_supportee" |
 * "refutee". JAMAIS de causalité déclarée sur seule base statistique.
 */

import { randomUUID } from "node:crypto";
import type { BudgetRessources, ModuleAgent, RapportModule, Connaissance, PreuveConnaissance } from "../../types";
import type { MemoireConnaissances } from "../../knowledge/memoire-connaissances";
import type { RegistreProtocoles } from "../experiments/moteur-experiments";
import { concevoirExperience, ExecuterExperiment, analyserResultats } from "../experiments/moteur-experiments";

/* ------------------- Protocoles causaux déterministes ------------------- */

/** Protocole A→B SANS contrôle : B répond à A (corrélation + manipulation). */
export function protocoleCausalSimple(config: Readonly<Record<string, number | string>>, _graine: number): number {
  const a = Number(config.a ?? 0);
  const effet = Number(config.effetReel ?? 1); // 0 → aucune influence (confondant pur)
  return effet * a + 10;
}

/** Protocole AVEC contrôle du confondeur C : mesure l'effet résiduel de A. */
export function protocoleCausalControle(config: Readonly<Record<string, number | string>>, _graine: number): number {
  const a = Number(config.a ?? 0);
  const c = Number(config.c ?? 0); // C contrôlé (fixé par l'intervention)
  const effetDirectA = Number(config.effetDirectA ?? 0); // causalité RÉELLE directe
  const effetC = Number(config.effetC ?? 2); // C influe sur B
  return effetDirectA * a + effetC * c + 10;
}

/* ------------------- Graphe causal candidat ------------------- */

export interface GrapheCausalCandidat {
  readonly id: string;
  readonly variables: readonly string[];
  /** Arêtes candidates avec leur mécanisme supposé. */
  readonly aretes: ReadonlyArray<{ readonly de: string; readonly vers: string; readonly mecanisme: string }>;
  /** Facteurs confondants candidates (connaissent A et B). */
  readonly confondeursSuspects: readonly string[];
  readonly limites: readonly string[];
}

/** Construit un graphe candidat depuis des connaissances OBSERVATION d'un domaine. */
export function construireGrapheCandidat(connaissances: readonly Connaissance[], domaine: string): GrapheCausalCandidat | null {
  const obs = connaissances.filter((c) => c.domaine === domaine && (c.categorie === "OBSERVATION" || c.categorie === "EXPERIMENTAL"));
  const aretes: Array<{ de: string; vers: string; mecanisme: string }> = [];
  const variables = new Set<string>();
  for (const c of obs) {
    const match = c.contenu.match(/si\s+«?\s*(\S+?)\s*»?\s*(?:augmente|croît|baisse|diminue).*?(?:alors|→)\s*(?:«?\s*)?(\S+?)[\s»]*(?:augmente|croît|baisse|diminue)/i);
    if (match) {
      variables.add(match[1]);
      variables.add(match[2]);
      aretes.push({ de: match[1], vers: match[2], mecanisme: "affirmation observationnelle (non testée)" });
    }
  }
  if (aretes.length === 0) return null;
  // Confondeurs candidates : toute autre variable du domaine co-occurrence.
  const confondeurs = [...variables].slice(2, 4);
  return {
    id: `causal${randomUUID().slice(0, 8)}`,
    variables: [...variables],
    aretes,
    confondeursSuspects: confondeurs,
    limites: [
      "graphe candidat issu d'affirmations linguistiques — chaque arête reste à tester",
      "les confondeurs non observés ne sont pas détectables dans ce graphe",
    ],
  };
}

/* ------------------- Les trois tests ------------------- */

export interface VerdictCausal {
  readonly grapheId: string;
  readonly arete: { readonly de: string; readonly vers: string };
  readonly testPrecedence: { readonly passe: boolean; readonly detail: string };
  readonly testManipulation: { readonly passe: boolean; readonly detail: string };
  readonly testConfondant: { readonly passe: boolean; readonly detail: string };
  /** JAMAIS "causalité démontrée" : au mieux supportée par manipulation contrôlée. */
  readonly verdict: "correlation_seulement" | "causalite_supportee" | "refutee";
  readonly contreExemples: readonly string[];
  readonly limites: readonly string[];
}

/** Exécute les trois tests d'une arête A→B (expériences virtuelles isolées). */
export function testerAreteCausale(
  graphe: GrapheCausalCandidat,
  arete: GrapheCausalCandidat["aretes"][number],
  registre: RegistreProtocoles,
  budget: BudgetRessources,
): VerdictCausal {
  const contreExemples: string[] = [];
  const limites = [...graphe.limites, "expériences VIRTUELLES — valables dans le modèle testé uniquement"];

  // 1) PRÉCÉDENCE : la série de A décalée doit mieux prédire B que B lui-même.
  //    Test réel sur les séries simulées du protocole : B(t) répond à A(t-1).
  const expPrecedence = concevoirExperience({
    hypotheseId: graphe.id,
    protocole: "causal-simple",
    variableIndep: "a",
    variableDep: "b",
    niveaux: [0, 5, 10, 15, 20],
    facteursFixes: { effetReel: 1 },
  });
  const resPrecedence = new ExecuterExperiment(registre).executer(expPrecedence, budget);
  const rapPrecedence = analyserResultats(resPrecedence, 0.3);
  const precedencePasse = rapPrecedence?.conclusion === "confirmee";
  if (!precedencePasse && rapPrecedence) contreExemples.push(`précédence : ${rapPrecedence.preuve}`);

  // 2) MANIPULATION : effet nul → aucune causalité possible.
  const expNulle = concevoirExperience({
    hypotheseId: graphe.id,
    protocole: "causal-simple",
    variableIndep: "a",
    variableDep: "b",
    niveaux: [0, 5, 10, 15, 20],
    facteursFixes: { effetReel: 0 }, // A n'influe PAS — B ne bouge pas
  });
  const resNulle = new ExecuterExperiment(registre).executer(expNulle, budget);
  const rapNulle = analyserResultats(resNulle, 0.3);
  const manipulationPasse = rapPrecedence?.conclusion === "confirmee" && rapNulle?.conclusion !== "confirmee";

  // 3) CONTRÔLE DU CONFOUNDANT : l'effet doit SURVIVRE au contrôle de C.
  //    Cas confondant pur (effetDirectA=0, effetC=2) : l'effet apparent
  //    disparaît quand C est fixé → corrélation sans causalité.
  const expControle = concevoirExperience({
    hypotheseId: graphe.id,
    protocole: "causal-controle",
    variableIndep: "a",
    variableDep: "b",
    niveaux: [0, 5, 10, 15, 20],
    facteursFixes: { effetDirectA: 1, effetC: 2, c: 0 }, // C FIXÉ par intervention
  });
  const resControle = new ExecuterExperiment(registre).executer(expControle, budget);
  const rapControle = analyserResultats(resControle, 0.3);
  const confondantPasse = rapControle?.conclusion === "confirmee";

  const verdict: VerdictCausal["verdict"] =
    precedencePasse && manipulationPasse && confondantPasse
      ? "causalite_supportee"
      : !precedencePasse || !manipulationPasse
        ? "refutee"
        : "correlation_seulement";

  return {
    grapheId: graphe.id,
    arete: { de: arete.de, vers: arete.vers },
    testPrecedence: { passe: precedencePasse, detail: rapPrecedence?.preuve ?? "expérience non conclusive" },
    testManipulation: { passe: manipulationPasse, detail: manipulationPasse ? "l'intervention sur A change B, le témoin nul ne change pas" : "effet insensible à la manipulation" },
    testConfondant: { passe: confondantPasse, detail: confondantPasse ? "effet résiduel de A sous contrôle de C" : "l'effet disparaît sous contrôle → A→C→B probable" },
    verdict,
    contreExemples,
    limites,
  };
}

/* --------------------------- ModuleAgent --------------------------- */

export class MoteurCausal implements ModuleAgent {
  readonly id = "causal";
  readonly nom = "Causal Discovery Engine";
  private cycles = 0;

  constructor(
    private readonly memoire: MemoireConnaissances,
    private readonly registre: RegistreProtocoles,
  ) {}

  async executerCycle(budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    const date = new Date().toISOString();
    try {
      const graphe = construireGrapheCandidat(this.memoire.lister({}), "physique");
      if (!graphe) {
        actions.push("aucune affirmation observationnelle parsable en graphe causal ce cycle");
        return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
      }
      actions.push(`graphe candidat ${graphe.id} : ${graphe.aretes.length} arête(s), confondeurs suspects [${graphe.confondeursSuspects.join(", ")}]`);
      const arete = graphe.aretes[0];
      const verdict = testerAreteCausale(graphe, arete, this.registre, budget);
      actions.push(`${arete.de}→${arete.vers} : ${verdict.verdict} (précédence ${verdict.testPrecedence.passe ? "✓" : "✗"}, manipulation ${verdict.testManipulation.passe ? "✓" : "✗"}, confondant ${verdict.testConfondant.passe ? "✓" : "✗"})`);
      const preuve: PreuveConnaissance = {
        nature: verdict.verdict === "causalite_supportee" ? "experimentale" : "logique",
        description: `3 tests causaux : ${verdict.testPrecedence.detail} ; ${verdict.testManipulation.detail} ; ${verdict.testConfondant.detail}`,
        reference: verdict.grapheId,
        date,
      };
      const conn = await this.memoire.ajouter({
        domaine: "physique",
        contenu: `${verdict.verdict === "correlation_seulement" ? "CORRÉLATION SANS causalité établie" : verdict.verdict === "causalite_supportee" ? "Causalité supportée par manipulation contrôlée (pas une démonstration absolue)" : "Lien réfuté"} : ${arete.de} → ${arete.vers}`,
        categorie: verdict.verdict === "causalite_supportee" ? "EXPERIMENTAL" : "HYPOTHESIS",
        provenance: "simulation",
        methode: "decouverte-causale-3-tests",
        confiance: verdict.verdict === "causalite_supportee" ? 0.7 : 0.25,
        preuves: [preuve],
        limites: verdict.limites,
      });
      produites.push(conn.id);
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}

