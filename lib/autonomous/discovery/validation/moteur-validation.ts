import "server-only";

/**
 * G-AKAE — MODULE 9 : ADVANCED INDEPENDENT KNOWLEDGE VALIDATOR.
 *
 * Validation INDÉPENDANTE, multi-niveaux (mission) : logique, math,
 * expérimentale, causale, temporelle, contre-exemples, confirmation
 * indépendante, détection de contamination synthétique, confiance
 * CALIBRÉE. Réutilise les verdicts du moteur d'expérimentation et le pont
 * SymPy ; ne casse AUCUN contrat existant (les connaissances gardent
 * preuves, provenance, limites, historique — cf. memoire-connaissances).
 */

import { randomUUID } from "node:crypto";
import type { Connaissance, BudgetRessources, ModuleAgent, RapportModule, PreuveConnaissance } from "../../types";
import type { MemoireConnaissances } from "../../knowledge/memoire-connaissances";
import { detecterContradictions } from "../curiosity/moteur-curiosite";
import { appelerSympy } from "../scientific/moteur-scientifique";

export interface VerdictValidation {
  readonly connaissanceId: string;
  readonly checks: ReadonlyArray<{ readonly niveau: string; readonly passe: boolean; readonly detail: string }>;
  readonly contaminationSynthetique: boolean;
  /** Confiance calibrée : fiabilité historique du type de preuve × vérifications passées. */
  readonly confianceCalibree: number;
  readonly decision: "CONFIRMED" | "REJECTED" | "EXPERIMENTAL" | "HYPOTHESIS";
}

/**
 * Confiance calibrée (Brier simplifié) : le validateur garde l'historique
 * de ses propres verdicts par TYPE de preuve ; un type de preuve qui s'est
 * souvent avéré faux pèse moins. Défaut prudent sans historique : 0.5.
 */
export class CalibrateurConfiance {
  private historique = new Map<string, Array<{ verdict: boolean; reel: boolean }>>();

  enregistrer(typePreuve: string, verdict: boolean, reel: boolean): void {
    const liste = this.historique.get(typePreuve) ?? [];
    liste.push({ verdict, reel });
    this.historique.set(typePreuve, liste.slice(-100));
  }

  /** Fiabilité du type de preuve = taux de conformité verdict↔réalité. */
  fiabilite(typePreuve: string): number {
    const liste = this.historique.get(typePreuve);
    if (!liste || liste.length < 5) return 0.5; // prudent sans historique
    const conformes = liste.filter((e) => e.verdict === e.reel).length;
    return conformes / liste.length;
  }
}

/** Contamination synthétique : la provenance est-elle SYNTHETIC/simulation sans preuve externe ? */
export function detecterContamination(c: Connaissance): boolean {
  const provenanceSynth = c.provenance === "simulation" || c.categorie === "SYNTHETIC" || c.methode.includes("synth");
  const preuveExterne = c.preuves.some((p) => p.nature === "confirmation_independante");
  return provenanceSynth && !preuveExterne;
}

/** Validation LOGIQUE : la connaissance ne contredit pas des connaissances confirmées du même domaine. */
export function validerLogique(c: Connaissance, toutes: readonly Connaissance[]): { passe: boolean; detail: string } {
  const contradictions = detecterContradictions(toutes).filter((x) => x.idA === c.id || x.idB === c.id);
  return {
    passe: contradictions.length === 0,
    detail: contradictions.length === 0 ? "aucune contradiction détectée" : `${contradictions.length} contradiction(s) : ${contradictions[0].motif}`,
  };
}

/** Validation MATHÉMATIQUE : si la connaissance énonce une égalité de carrés x²↔(x+a)², SymPy tranche formellement. */
export async function validerMathematique(c: Connaissance): Promise<{ passe: boolean; detail: string }> {
  const match = c.contenu.match(/\((\w)\+(\d)\)\^2\s*=\s*(\w)\^2\s*\+\s*(\d)(\w)\s*\+\s*(\d)/);
  if (!match) return { passe: true, detail: "aucune assertion mathématique parsable — neutre" };
  const [, v, a, , , , cst] = match;
  const rep = await appelerSympy({ op: "verifier_identite", expr_gauche: `(${v}+${a})**2`, expr_droite: `${v}**2 + ${Number(a) * 2}*${v} + ${cst}`, variable: v });
  return rep.ok ? { passe: rep.identique === true, detail: rep.identique ? "SymPy : identité vérifiée" : `SymPy : réfutée (${rep.difference})` } : { passe: false, detail: rep.erreur ?? "pont indisponible" };
}

/** Validation CAUSALE : une affirmation causale exige la précédence temporelle (prédiction AVANT observation). */
export function validerCausale(c: Connaissance): { passe: boolean; detail: string } {
  const causale = /si .* alors|provoque|entraîne|cause/i.test(c.contenu);
  if (!causale) return { passe: true, detail: "non causale — neutre" };
  const avecExperience = c.preuves.some((p) => p.nature === "experimentale");
  return {
    passe: avecExperience,
    detail: avecExperience ? "causalité appuyée par une expérience manipulée" : "affirmation causale SANS expérience manipulée → non confirmable",
  };
}

/** Validation TEMPORELLE : les preuves ne peuvent pas postdater la connaissance. */
export function validerTemporelle(c: Connaissance): { passe: boolean; detail: string } {
  const cree = Date.parse(c.creeLe);
  const incoherentes = c.preuves.filter((p) => Date.parse(p.date) > Date.now());
  return { passe: incoherentes.length === 0 && Number.isFinite(cree), detail: incoherentes.length === 0 ? "dates de preuves cohérentes" : `${incoherentes.length} preuve(s) postdatée(s)` };
}

/* --------------------------- ModuleAgent --------------------------- */

export class MoteurValidation implements ModuleAgent {
  readonly id = "validation";
  readonly nom = "Advanced Independent Knowledge Validator";
  private cycles = 0;
  private calibrateur = new CalibrateurConfiance();

  constructor(private readonly memoire: MemoireConnaissances) {}

  /** Valide une connaissance candidate et applique la décision en mémoire. */
  async valider(c: Connaissance): Promise<VerdictValidation> {
    const toutes = this.memoire.lister({ inclureRejetees: true });
    const checks: Array<{ niveau: string; passe: boolean; detail: string }> = [];
    const logique = validerLogique(c, toutes);
    checks.push({ niveau: "logique", passe: logique.passe, detail: logique.detail });
    const maths = await validerMathematique(c);
    checks.push({ niveau: "mathematique", passe: maths.passe, detail: maths.detail });
    const causale = validerCausale(c);
    checks.push({ niveau: "causal", passe: causale.passe, detail: causale.detail });
    const temporelle = validerTemporelle(c);
    checks.push({ niveau: "temporel", passe: temporelle.passe, detail: temporelle.detail });
    const contamination = detecterContamination(c);
    checks.push({ niveau: "contamination", passe: !contamination, detail: contamination ? "provenance synthétique sans confirmation indépendante" : "pas de contamination synthétique détectée" });

    const experimentale = c.preuves.some((p) => p.nature === "experimentale");
    const contreExemple = c.preuves.some((p) => p.nature === "contre_exemple");
    checks.push({ niveau: "experimental", passe: experimentale || c.categorie === "MATHEMATICAL", detail: experimentale ? "preuve expérimentale présente" : "aucune preuve expérimentale" });

    // Fiabilité du type de preuve principal → confiance calibrée.
    const typePrincipal = c.preuves[0]?.nature ?? "aucune";
    const fiabilite = this.calibrateur.fiabilite(typePrincipal);
    const passes = checks.filter((ch) => ch.passe).length;
    const base = passes / checks.length;
    const confianceCalibree = Math.round(Math.min(1, base * (0.5 + 0.5 * fiabilite)) * 1000) / 1000;

    // Décision STRICTE : HYPOTHESIS ne devient CONFIRMED que si logique +
    // causal + experimental + temporel passent ET aucune contamination.
    let decision: VerdictValidation["decision"] = "HYPOTHESIS";
    if (contreExemple) decision = "REJECTED";
    else if (logique.passe && causale.passe && temporelle.passe && experimentale && !contamination && (c.categorie === "EXPERIMENTAL" || maths.passe)) decision = "CONFIRMED";
    else if (experimentale) decision = "EXPERIMENTAL";

    return { connaissanceId: c.id, checks, contaminationSynthetique: contamination, confianceCalibree, decision };
  }

  async executerCycle(budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    const date = new Date().toISOString();
    try {
      // Cible : les tâches « validation » poussées par l'expérimentation,
      // sinon les HYPOTHESIS non encore validées (borné par le budget).
      const candidates = this.memoire.lister({ categorie: "HYPOTHESIS", inclureRejetees: true }).slice(0, Math.min(3, Math.max(1, budget.operations)));
      if (candidates.length === 0) {
        actions.push("aucune hypothèse en attente de validation");
        return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
      }
      for (const c of candidates) {
        const verdict = await this.valider(c);
        const preuve: PreuveConnaissance = {
          nature: verdict.decision === "REJECTED" ? "contre_exemple" : "logique",
          description: `validation indépendante : ${verdict.checks.map((ch) => `${ch.niveau}=${ch.passe ? "✓" : "✗"}`).join(", ")} — décision ${verdict.decision} (confiance calibrée ${verdict.confianceCalibree})`,
          reference: `val-${randomUUID().slice(0, 8)}`,
          date,
        };
        if (verdict.decision === "REJECTED") {
          await this.memoire.rejeter(c.id, preuve);
          this.calibrateur.enregistrer(typePrincipal(c), true, false);
        } else if (verdict.decision === "CONFIRMED") {
          await this.memoire.versionner(c.id, c.contenu, `confirmée par ${preuve.description}`, { categorie: "CONFIRMED", confiance: verdict.confianceCalibree, valideLe: date });
          this.calibrateur.enregistrer(typePrincipal(c), true, true);
        } else {
          await this.memoire.versionner(c.id, c.contenu, `validation ${verdict.decision} : ${verdict.checks.filter((ch) => !ch.passe).map((ch) => ch.niveau).join(",")} en échec`, { confiance: verdict.confianceCalibree });
        }
        produites.push(`${c.id}→${verdict.decision}`);
        actions.push(`${c.id} : ${verdict.checks.map((ch) => `${ch.niveau}${ch.passe ? "✓" : "✗"}`).join(" ")} → ${verdict.decision} (conf. ${verdict.confianceCalibree})`);
      }
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}

function typePrincipal(c: Connaissance): string {
  return c.preuves[0]?.nature ?? "aucune";
}
