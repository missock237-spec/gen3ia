/**
 * RAISONNEUR ÉTENDU — ÉTAPE E (Phase 5).
 *
 * Le raisonneur déductif couvre les conclusions GARANTIES (H-R1 100 %). Ce
 * module ajoute les autres modes de raisonnement — chacun avec sa RÈGLE
 * explicite, son statut épistémique et sa traçabilité :
 *
 *  INDUCTION   — (S₁ est P) ∧ (S₁ R C) ∧ (S₂ est P) ∧ (S₂ R C) ∧ … (k ≥ 3)
 *                ⟹ (P R C) — HYPOTHÉTIQUE, confiance croissant avec k.
 *                La généralisation n'est JAMAIS présentée comme confirmée :
 *                un contre-exemple suffirait à la renverser.
 *  ANALOGIE    — deux entités partagent des prédicats identiques
 *                (relation → cibles communes) : structure partagée mesurée.
 *  COMPARATIF  — attributs communs + spécifiques à chaque entité.
 *  CAUSAL      — explication d'un effet : les chaînes de prémisses qui
 *                CONDUISSENT à (X R C) (pourquoi X… → prémisses littérales).
 *
 * STATUTS ÉPISTÉMIQUES (Phase 10) : CONFIRMÉ (graphe = corpus), DÉDUIT
 * (chaîne complète), HYPOTHÉTIQUE (induction), INCONNU (rien), CONTRADICTOIRE
 * (deux conclusions opposées déductibles). Ne jamais confondre.
 */

import type { FaitConceptuel, GrapheConcepts } from "./extraction-construction";
import { deduireFaits, repondreParDeduction, type FaitDeduit } from "./raisonneur-deductif";

/** Statut épistémique d'un fait produit (Phase 10 + P0-2 : aligné sur les
 *  statuts de la mémoire hiérarchisée — un fait RÉCUPÉRÉ du dialogue est
 *  PROBABLE, jamais présenté comme confirmé). */
export type StatutFait = "CONFIRME" | "DEDUIT" | "HYPOTHETIQUE" | "CONTRADICTOIRE" | "PROBABLE" | "INCONNU";

/** Fait typé + statut + traçabilité. */
export interface FaitStatue {
  sujet: string;
  relation: string;
  cible: string;
  statut: StatutFait;
  confiance: number;
  /** Prémisses littérales (DÉDUIT) ou instances (HYPOTHÉTIQUE). */
  chaine?: string[];
}

// ── INDUCTION ───────────────────────────────────────────────────────────

/** Induit les prédicats généraux supportés par ≥ k instances (défaut 3).
 *  Instances = faits DÉDUITS (Sᵢ R C) dont les chaînes partagent LA MÊME
 *  catégorie P (première prémisse identique : Sᵢ est P). Règle stricte :
 *  une seule catégorie commune — pas de majorité approximative.
 */
export function induirePredicats(graphe: GrapheConcepts, options?: { instancesMin?: number }): FaitStatue[] {
  const instancesMin = options?.instancesMin ?? 3;
  const deduits = deduireFaits(graphe);
  const groupes = new Map<string, FaitDeduit[]>();
  for (const d of deduits) {
    const cle = `${d.relation}|${d.cible}`;
    let g = groupes.get(cle);
    if (!g) groupes.set(cle, (g = []));
    g.push(d);
  }
  const inductions: FaitStatue[] = [];
  for (const [cle, groupe] of groupes) {
    const [relation, cible] = cle.split("|");
    const distincts = [...new Set(groupe.map((d) => d.sujet))];
    if (distincts.length < instancesMin) continue;
    // Catégorie commune : la cible de la première prémisse — identique chez
    // TOUTES les instances (règle stricte, révisable par un contre-exemple).
    const premieres = groupe.map((d) => d.chaine[0]?.cible ?? null);
    if (premieres.some((p) => p === null)) continue;
    const commune = premieres[0]!;
    if (!premieres.every((p) => p === commune)) continue;
    const confiance = Math.min(0.5 + 0.1 * distincts.length, 0.8);
    inductions.push({
      sujet: commune,
      relation,
      cible,
      statut: "HYPOTHETIQUE",
      confiance: Math.round(confiance * 100) / 100,
      chaine: groupe.map((d) => `${d.sujet} est ${commune} — ${d.sujet} ${relation} ${cible}`).slice(0, 5),
    });
  }
  return inductions.sort((a, b) => b.confiance - a.confiance);
}

// ── ANALOGIE / COMPARATIF ───────────────────────────────────────────────

export interface ResultatComparaison {
  /** Prédicats identiques (relation → cibles communes). */
  communs: Array<{ relation: string; cibles: string[] }>;
  /** Prédicats propres à A. */
  specifiquesA: Array<{ relation: string; cible: string }>;
  /** Prédicats propres à B. */
  specifiquesB: Array<{ relation: string; cible: string }>;
}

/** Prédicats d'une entité (relation → cibles), cooccurrences exclues. */
function predicatsDe(graphe: GrapheConcepts, entite: string): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const f of graphe.faits) {
    if (f.relation === "cooccur" || f.sujet !== entite) continue;
    let cibles = map.get(f.relation);
    if (!cibles) map.set(f.relation, (cibles = new Set()));
    cibles.add(f.cible);
  }
  return map;
}

/** COMPARATIF structurel entre deux entités (l'ANALOGIE = les « communs »). */
export function comparerEntites(graphe: GrapheConcepts, a: string, b: string): ResultatComparaison {
  const pa = predicatsDe(graphe, a);
  const pb = predicatsDe(graphe, b);
  const communs: ResultatComparaison["communs"] = [];
  const specifiquesA: ResultatComparaison["specifiquesA"] = [];
  const specifiquesB: ResultatComparaison["specifiquesB"] = [];
  const relations = new Set([...pa.keys(), ...pb.keys()]);
  for (const relation of relations) {
    const ca = pa.get(relation) ?? new Set<string>();
    const cb = pb.get(relation) ?? new Set<string>();
    const intersection = [...ca].filter((c) => cb.has(c));
    if (intersection.length > 0) communs.push({ relation, cibles: intersection.sort() });
    for (const c of ca) if (!cb.has(c)) specifiquesA.push({ relation, cible: c });
    for (const c of cb) if (!ca.has(c)) specifiquesB.push({ relation, cible: c });
  }
  communs.sort((x, y) => y.cibles.length - x.cibles.length || x.relation.localeCompare(y.relation));
  specifiquesA.sort((x, y) => x.relation.localeCompare(y.relation) || x.cible.localeCompare(y.cible));
  specifiquesB.sort((x, y) => x.relation.localeCompare(y.relation) || x.cible.localeCompare(y.cible));
  return { communs, specifiquesA, specifiquesB };
}

// ── CAUSAL ──────────────────────────────────────────────────────────────

/**
 * EXPLICATION CAUSALE : les chaînes de prémisses qui CONDUISSENT à un effet
 * (X R C) — via les déductions (chaîne littérale) ; l'effet direct écrit dans
 * la mémoire est renvoyé avec statut CONFIRMÉ.
 */
export function expliquerCausalement(graphe: GrapheConcepts, sujet: string): FaitStatue[] {
  const directes: FaitStatue[] = graphe.faits
    .filter((f) => f.sujet === sujet && f.relation !== "cooccur" && f.relation !== "est")
    .map((f) => ({ sujet: f.sujet, relation: f.relation, cible: f.cible, statut: "CONFIRME" as const, confiance: 1 }));
  // DÉDUCTION CIBLÉE (P0-3) : la déduction GLOBALE est plafonnée à 60 faits —
  // sur les grands graphes (2700+ paires) les chaînes du sujet tombaient hors
  // plafond et le causal ne répondait jamais. On utilise la déduction par
  // ENTITÉ (repondreParDeduction) — la même primitive que le planificateur.
  const deductionCiblee = repondreParDeduction(sujet, graphe);
  const deduites: FaitStatue[] = deductionCiblee
    ? [{ sujet: deductionCiblee.sujet, relation: deductionCiblee.relation, cible: deductionCiblee.cible, statut: "DEDUIT" as const, confiance: 0.9, chaine: deductionCiblee.chaine.map((p) => `${p.sujet}-${p.relation}-${p.cible}`) }]
    : [];
  return [...directes, ...deduites].sort((a, b) => a.statut.localeCompare(b.statut) || a.relation.localeCompare(b.relation));
}

// ── CONTRADICTIONS (Phase 10) ───────────────────────────────────────────

/**
 * DÉTECTE les contradictions DÉDUCTIVES : deux conclusions de relation
 * identique sur le même sujet dont les cibles se contredisent (relation
 * « est » : deux catégories ≠ pour un sujet pléonastique — on ne signale que
 * les cas FORMELS : même sujet + même relation + cibles distinctes + les deux
 * DÉDUITES de chaînes qui partagent une prémisse commune).
 */
export function detecterContradictions(graphe: GrapheConcepts): Array<{ faitA: FaitStatue; faitB: FaitStatue }> {
  const deduits = deduireFaits(graphe);
  const contradictions: Array<{ faitA: FaitStatue; faitB: FaitStatue }> = [];
  for (let i = 0; i < deduits.length; i++) {
    for (let j = i + 1; j < deduits.length; j++) {
      const a = deduits[i];
      const b = deduits[j];
      if (a.sujet !== b.sujet || a.relation !== b.relation || a.cible === b.cible) continue;
      // Formalisme : les DEUX déductions doivent partager une prémisse
      // commune (même conflit de conséquences depuis la même base).
      const premisseCommune = a.chaine.some((pa) => b.chaine.some((pb) => pa.sujet === pb.sujet && pa.relation === pb.relation && pa.cible === pb.cible));
      if (premisseCommune) {
        contradictions.push({
          faitA: { sujet: a.sujet, relation: a.relation, cible: a.cible, statut: "CONTRADICTOIRE", confiance: 0.5, chaine: a.chaine.map((p) => `${p.sujet}-${p.relation}-${p.cible}`) },
          faitB: { sujet: b.sujet, relation: b.relation, cible: b.cible, statut: "CONTRADICTOIRE", confiance: 0.5, chaine: b.chaine.map((p) => `${p.sujet}-${p.relation}-${p.cible}`) },
        });
      }
    }
  }
  return contradictions;
}

/** Statue les faits DÉDUITS d'un plan (réexport pratique avec statuts). */
export function statuerDeductions(deductions: readonly FaitDeduit[]): FaitStatue[] {
  return deductions.map((d) => ({
    sujet: d.sujet,
    relation: d.relation,
    cible: d.cible,
    statut: "DEDUIT" as const,
    confiance: 0.9,
    chaine: d.chaine.map((p) => `${p.sujet}-${p.relation}-${p.cible}`),
  }));
}

/** Type réexporté pour les modules consommateurs (faits du graphe). */
export type { FaitConceptuel };
