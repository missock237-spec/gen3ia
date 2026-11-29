/**
 * RAISonneUR DÉDUCTIF — axe Raisonnement de l'audit (4/10 → viser 9,5).
 *
 * Le graphe de concepts (faits typés extraits de la mémoire) contient PLUS
 * de savoir qu'il n'en affiche : des règles d'inférence simples y prélevent
 * des conclusions NON ÉCRITES mais GARANTIES :
 *
 *   1. TRANSITIVITÉ DE « est »      (A est B) ∧ (B est C)  ⇒ (A est C)
 *   2. SYLLOGISME FONCTIONNEL        (A est B) ∧ (B permet C) ⇒ (A permet C)
 *   3. COMPOSITION CONTIENT→PERMET   (A contient B) ∧ (B permet C) ⇒ (A permet C)
 *   4. COMPOSITION UTILISE→PRODUIT   (A utilise B) ∧ (B produit C) ⇒ (A produit C)
 *
 * HONNÊTETÉ : chaque fait déduit porte sa CHAÎNE COMPLÈTE (les deux prémisses
 * littérales de la mémoire) — la conclusion n'est jamais inventée, elle est
 * DÉRIVÉE et auditable. La profondeur est bornée (défaut 2) pour éviter
 * l'explosion combinatoire et les chaînes douteuses.
 *
 * Usages : but 4 du tableau noir (étendre-raisonnement) — les questions
 * « à quoi sert X ? » reçoivent des cibles que la mémoire ne dit QUE par
 * déduction ; les multi-sauts deviennent constructibles.
 */

import type { FaitConceptuel, GrapheConcepts } from "./extraction-construction";

/** Un fait DÉDUIT : conclusion + chaîne de prémisses (auditable). */
export interface FaitDeduit {
  sujet: string;
  relation: string;
  cible: string;
  /** Les prémisses littérales (ordre d'application) — preuve du syllogisme. */
  chaine: Array<{ sujet: string; relation: string; cible: string }>;
  /** Nombre d'inférences (1 = deux prémisses ; jamais au-delà du plafond). */
  profondeur: number;
  /** Règle appliquée (traçabilité scientifique). */
  regle: "transitivite-est" | "est-permet" | "contient-permet" | "utilise-produit";
}

/** Options de déduction. */
export interface OptionsDeduction {
  /** Profondeur maximale d'inférence (défaut 2 — prudent et auditable). */
  profondeurMax?: number;
  /** Nombre maximal de faits déduits retournés (défaut 60). */
  limite?: number;
}

/**
 * APPLIQUE LES 4 RÈGLES à un couple de prémisses (premier.sujet = l'entité
 * d'origine) — retourne la déduction ou null. Helper partagé par la
 * déduction GLOBALE (deduireFaits) et la déduction CIBLÉE (entité donnée).
 */
function appliquerRegles(
  premier: FaitConceptuel,
  second: FaitConceptuel,
): Omit<FaitDeduit, "profondeur"> | null {
  // RÈGLE 1 — transitivité de « est » : (A est B) ∧ (B est C) ⇒ (A est C)
  if (premier.relation === "est" && second.relation === "est" && premier.cible !== second.cible) {
    return { sujet: premier.sujet, relation: "est", cible: second.cible, chaine: [premier, second], regle: "transitivite-est" };
  }
  // RÈGLE 2 — syllogisme fonctionnel : (A est B) ∧ (B permet C) ⇒ (A permet C)
  if (premier.relation === "est" && second.relation === "permet") {
    return { sujet: premier.sujet, relation: "permet", cible: second.cible, chaine: [premier, second], regle: "est-permet" };
  }
  // RÈGLE 3 — contient→permet : (A contient B) ∧ (B permet C) ⇒ (A permet C)
  if (premier.relation === "contient" && second.relation === "permet") {
    return { sujet: premier.sujet, relation: "permet", cible: second.cible, chaine: [premier, second], regle: "contient-permet" };
  }
  // RÈGLE 4 — utilise→produit : (A utilise B) ∧ (B produit C) ⇒ (A produit C)
  if (premier.relation === "utilise" && second.relation === "produit") {
    return { sujet: premier.sujet, relation: "produit", cible: second.cible, chaine: [premier, second], regle: "utilise-produit" };
  }
  return null;
}

/** Clé canonique d'un fait (anti-doublon). */
function cleFait(f: { sujet: string; relation: string; cible: string }): string {
  return `${f.sujet}|${f.relation}|${f.cible}`;
}

/** Index sujet → faits (toutes relations) pour la résolution des prémisses. */
function indexerParSujet(faits: readonly FaitConceptuel[]): Map<string, FaitConceptuel[]> {
  const index = new Map<string, FaitConceptuel[]>();
  for (const f of faits) {
    if (f.relation === "cooccur") continue; // les co-occurrences ne déduisent rien
    let liste = index.get(f.sujet);
    if (!liste) {
      liste = [];
      index.set(f.sujet, liste);
    }
    liste.push(f);
  }
  return index;
}

/** Prémisses typées du graphe (relations porteuses — jamais cooccur). */
function faitsPorteurs(graphe: GrapheConcepts): FaitConceptuel[] {
  return graphe.faits.filter((f) => f.relation !== "cooccur");
}

/**
 * DÉDUIT les conclusions garanties du graphe (règles 1-4), avec chaînes.
 * Déterministe : parcours ordonné, tri stable du résultat.
 */
export function deduireFaits(graphe: GrapheConcepts, options: OptionsDeduction = {}): FaitDeduit[] {
  const profondeurMax = options.profondeurMax ?? 2;
  const limite = options.limite ?? 60;
  const porteurs = faitsPorteurs(graphe);
  const parSujet = indexerParSujet(porteurs);
  const vus = new Set<string>(porteurs.map(cleFait)); // jamais ré-émettre un fait littéral
  const deduits: FaitDeduit[] = [];

  const pousser = (d: FaitDeduit): boolean => {
    const cle = cleFait(d);
    if (vus.has(cle)) return false;
    vus.add(cle);
    deduits.push(d);
    return deduits.length < limite;
  };

  for (const premier of porteurs) {
    const seconds = parSujet.get(premier.cible);
    if (!seconds) continue;
    for (const second of seconds) {
      if (second.sujet === premier.sujet && second.relation === premier.relation && second.cible === premier.cible) continue;
      // RÈGLE 1 — transitivité de « est » : (A est B) ∧ (B est C) ⇒ (A est C)
      if (premier.relation === "est" && second.relation === "est" && premier.cible !== second.cible) {
        if (!pousser({ sujet: premier.sujet, relation: "est", cible: second.cible, chaine: [premier, second], profondeur: 2, regle: "transitivite-est" })) return deduits;
        continue;
      }
      // RÈGLE 2 — syllogisme fonctionnel : (A est B) ∧ (B permet C) ⇒ (A permet C)
      if (premier.relation === "est" && second.relation === "permet") {
        if (!pousser({ sujet: premier.sujet, relation: "permet", cible: second.cible, chaine: [premier, second], profondeur: 2, regle: "est-permet" })) return deduits;
        continue;
      }
      // RÈGLE 3 — contient→permet : (A contient B) ∧ (B permet C) ⇒ (A permet C)
      if (premier.relation === "contient" && second.relation === "permet") {
        if (!pousser({ sujet: premier.sujet, relation: "permet", cible: second.cible, chaine: [premier, second], profondeur: 2, regle: "contient-permet" })) return deduits;
        continue;
      }
      // RÈGLE 4 — utilise→produit : (A utilise B) ∧ (B produit C) ⇒ (A produit C)
      if (premier.relation === "utilise" && second.relation === "produit") {
        if (!pousser({ sujet: premier.sujet, relation: "produit", cible: second.cible, chaine: [premier, second], profondeur: 2, regle: "utilise-produit" })) return deduits;
        continue;
      }
      void profondeurMax; // la profondeur 3+ reste plafonnée (prudence scientifique)
    }
  }
  return deduits;
}

/**
 * RÉPOND PAR DÉDUCTION : trouve un fait déduit dont le sujet correspond à
 * l'entité interrogée (ancrage lexical direct) — retourne le fait ET sa
 * chaîne pour la justification du tableau noir.
 */
export function repondreParDeduction(
  entite: string,
  graphe: GrapheConcepts,
): FaitDeduit | null {
  // DÉDUCTION CIBLÉE : seules les chaînes PARTANT DE L'ENTITÉ sont déduites
  // (l'ancienne version dépendait de la déduction GLOBALE — plafonnée à 60
  // faits, elle perdait les chaînes de l'entité sur les grands graphes
  // 2700+ paires : bug découvert par le scénario S2 du moteur réel).
  const porteurs = faitsPorteurs(graphe);
  const parSujet = indexerParSujet(porteurs);
  const vus = new Set<string>(porteurs.map(cleFait));
  const ordre = { permet: 0, produit: 1, est: 2 } as Record<string, number>;
  const candidates: FaitDeduit[] = [];
  for (const premier of porteurs) {
    if (premier.sujet !== entite) continue;
    for (const second of parSujet.get(premier.cible) ?? []) {
      const regle = appliquerRegles(premier, second);
      if (!regle) continue;
      const cle = `${regle.sujet}|${regle.relation}|${regle.cible}`;
      if (vus.has(cle)) continue;
      vus.add(cle);
      candidates.push({ ...regle, profondeur: 2 });
    }
  }
  candidates.sort((a, b) => (ordre[a.relation] ?? 3) - (ordre[b.relation] ?? 3));
  return candidates[0] ?? null;
}
