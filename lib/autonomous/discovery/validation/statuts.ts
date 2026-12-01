import "server-only";

/**
 * G-AKAE — STATUTS DE VALIDATION À 7 ÉTATS (mission §10).
 *
 * Statuts explicites exigés : hypothesis | under_test | supported |
 * validated | rejected | contradicted | insufficient_evidence.
 * Les SEUILS dépendent du DOMAINE et du TYPE DE PREUVE (une preuve
 * "origine" ne valide jamais ; une démonstration formelle passe partout).
 * Une découverte non vérifiée RESTE une hypothèse.
 */

import type { Connaissance } from "../../types";
import type { VerdictValidation } from "./moteur-validation";

export type StatutValidation7 =
  | "hypothesis"
  | "under_test"
  | "supported"
  | "validated"
  | "rejected"
  | "contradicted"
  | "insufficient_evidence";

/** Fiabilité intrinsèque par TYPE DE PREUVE (seuil de base [0,1]). */
export const SEUILS_TYPE_PREUVE: Readonly<Record<string, number>> = {
  demo_formelle: 1.0,
  confirmation_independante: 0.9,
  mathematique: 0.8,
  experimentale: 0.7,
  logique: 0.45,
  causale: 0.55,
  temporelle: 0.4,
  contre_exemple: -1, // un contre-exemple NE valide RIEN
  origine: 0.15,
};

/** Exigences par DOMAINE : seuil minimal de confiance pour "validated". */
export const SEUILS_DOMAINE: Readonly<Record<string, number>> = {
  mathematiques: 0.9,
  physique: 0.7,
  logique: 0.75,
  langage: 0.6,
  systemes: 0.65,
  _defaut: 0.8,
};

/** Meilleure preuve d'une connaissance (score maximal). */
export function meilleurePreuve(c: Connaissance): { nature: string; seuil: number } {
  let best = { nature: "aucune", seuil: 0 };
  for (const p of c.preuves) {
    const seuil = SEUILS_TYPE_PREUVE[p.nature] ?? 0.3;
    if (seuil > best.seuil) best = { nature: p.nature, seuil };
  }
  return best;
}

/** Contradiction explicite connue pour cette connaissance ? */
export function estContradictée(c: Connaissance, toutes: readonly Connaissance[]): boolean {
  const motsCible: string[] = c.contenu.toLowerCase().match(/[a-zà-ÿ]{5,}/g) ?? [];
  return toutes.some((autre) => {
    if (!(autre.categorie === "REJECTED" || autre.contenu.toUpperCase().includes("REFUT"))) return false;
    if (autre.domaine !== c.domaine) return false;
    const motsAutre: string[] = autre.contenu.toLowerCase().match(/[a-zà-ÿ]{5,}/g) ?? [];
    return motsAutre.filter((m) => motsCible.includes(m)).length >= 2;
  });
}

/**
 * Détermine le statut à 7 états d'une connaissance, avec le seuil
 * appliqué (domaine × preuve) — décision transparente et traçable.
 */
export function determinerStatut(c: Connaissance, toutes: readonly Connaissance[], verdict?: VerdictValidation): { statut: StatutValidation7; seuilDomaine: number; preuveMax: { nature: string; seuil: number }; detail: string } {
  const seuilDomaine = SEUILS_DOMAINE[c.domaine] ?? SEUILS_DOMAINE._defaut;
  const preuveMax = meilleurePreuve(c);
  const contreExemple = c.preuves.some((p) => p.nature === "contre_exemple");
  const contradictée = estContradictée(c, toutes);
  const nPreuvesSolides = c.preuves.filter((p) => (SEUILS_TYPE_PREUVE[p.nature] ?? 0) >= 0.45).length;

  if (contreExemple) {
    return { statut: "rejected", seuilDomaine, preuveMax, detail: "un contre-exemple élimine la connaissance" };
  }
  if (contradictée) {
    return { statut: "contradicted", seuilDomaine, preuveMax, detail: "contradiction explicite dans le même domaine" };
  }
  if (c.categorie === "REJECTED") {
    return { statut: "rejected", seuilDomaine, preuveMax, detail: "statut mémoire REJECTED" };
  }
  if (c.categorie === "CONFIRMED" && c.confiance >= seuilDomaine) {
    return { statut: "validated", seuilDomaine, preuveMax, detail: `CONFIRMED avec confiance ${c.confiance} ≥ seuil domaine ${seuilDomaine}` };
  }
  if (c.categorie === "HYPOTHESIS") {
    // Une hypothèse avec des preuves solides partielles est "supported" ;
    // une hypothèse testée (expérience attachée) est "under_test" ;
    // sans preuve suffisante : insufficient_evidence.
    if (nPreuvesSolides === 0) {
      return { statut: "insufficient_evidence", seuilDomaine, preuveMax, detail: "aucune preuve solide (≥0.45)" };
    }
    const testee = c.preuves.some((p) => p.nature === "experimentale");
    if (testee && (verdict ? verdict.decision === "HYPOTHESIS" : c.confiance < seuilDomaine)) {
      return { statut: "under_test", seuilDomaine, preuveMax, detail: "expérience attachée, verdict non concluant" };
    }
    return { statut: "supported", seuilDomaine, preuveMax, detail: `${nPreuvesSolides} preuve(s) solide(s) sans validation complète` };
  }
  if (c.confiance >= seuilDomaine * 0.75) {
    return { statut: "supported", seuilDomaine, preuveMax, detail: `confiance ${c.confiance} entre 75 % du seuil et le seuil` };
  }
  return { statut: "insufficient_evidence", seuilDomaine, preuveMax, detail: `confiance ${c.confiance} < 75 % du seuil ${seuilDomaine}` };
}

/** Carte honnête de tous les statuts d'un corpus (supervision §16). */
export function distributionStatuts(connaissances: readonly Connaissance[]): Record<StatutValidation7, number> {
  const base: Record<StatutValidation7, number> = { hypothesis: 0, under_test: 0, supported: 0, validated: 0, rejected: 0, contradicted: 0, insufficient_evidence: 0 };
  for (const c of connaissances) {
    base[determinerStatut(c, connaissances).statut]++;
  }
  return base;
}
