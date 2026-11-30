/**
 * DÉCOMPOSEUR DE REQUÊTES — Phase 1 du plan de migration distribué
 * (le gap identifié par l'audit : le transport fiable existe déjà
 * (lib/essaim-agents/noeud-agents — messages riches ordonnés), la
 * signalisation aussi (salles `agents-*`), mais AUCUN module ne décompose
 * une requête utilisateur en étapes distribuable).
 *
 * Protocole : une requête entrante devient un PLAN (étapes canoniques
 * numérotées, déterministes), puis des `MessageAgent` au schéma RÉEL du
 * dépôt (v=1, type "tache" / "fragment" / "requete", ttl anti-boucle).
 * L'assemblage inverse recolle les résultats dans l'ordre des étapes.
 *
 * Le sous-agent (PC/Android) embarque ce module : il décompose localement,
 * envoie les étapes au cerveau central (ou aux nœuds d'essaim), assemble.
 *
 * Module PUR — aucune dépendance Node, aucun réseau.
 */
import { hashFnv1a } from "./thalamus";

/** Étapes canoniques d'un plan distribué. */
export type TypeEtape = "encodage" | "recuperation" | "calcul" | "assemblage";

export interface Etape {
  readonly index: number;
  readonly type: TypeEtape;
  /** Descriptif déterministe de l'étape (traçabilité + journalisation). */
  readonly libelle: string;
  /** Charge relative estimée ∈ [0, 1] (ordonnancement des nœuds). */
  readonly charge: number;
}

export interface PlanRequete {
  readonly requestId: string;
  /** Texte source décomposé (les fragments en portent des tranches). */
  readonly prompt: string;
  readonly etapes: readonly Etape[];
  /** Fragmentation de la charge de calcul en tranches (nœuds). */
  readonly tranchesCalcul: number;
}

/** Décompose une requête en plan canonique déterministe :
 *  encodage (1) → récupération (contexte) → calcul (tranches selon la
 *  taille) → assemblage (1). Même requête → même plan (hash inclut l'id). */
export function decomposer(prompt: string, opts: { requestId?: string; trancheCaracteres?: number } = {}): PlanRequete {
  const tranche = Math.max(64, opts.trancheCaracteres ?? 512);
  const requestId = opts.requestId ?? `req-${hashFnv1a(prompt).toString(16).padStart(8, "0")}`;
  const etapes: Etape[] = [
    { index: 0, type: "encodage", libelle: "encodage du prompt (SNN déterministe)", charge: 0.1 },
    { index: 1, type: "recuperation", libelle: "récupération du contexte (hippocampe / RAG)", charge: 0.15 },
  ];
  const tranches = Math.max(1, Math.ceil(prompt.length / tranche));
  for (let t = 0; t < tranches; t++) {
    etapes.push({
      index: etapes.length,
      type: "calcul",
      libelle: `calcul tranche ${t + 1}/${tranches} (${Math.min(tranche, prompt.length - t * tranche)} car.)`,
      charge: Math.min(0.7, 0.7 / tranches),
    });
  }
  etapes.push({ index: etapes.length, type: "assemblage", libelle: "assemblage des résultats dans l'ordre des étapes", charge: 0.05 });
  return { requestId, prompt, etapes, tranchesCalcul: tranches };
}

/** Charge typée des messages produits (schéma réel de types.ts). */
export interface ChargeTache {
  readonly etapeIndex: number;
  readonly type: TypeEtape;
  readonly prompt: string;
  readonly tranchesCalcul: number;
}

export interface ChargeFragment {
  readonly etapeIndex: number;
  readonly texte: string;
}

/** Convertit un plan en messages `MessageAgent` (schéma réel v=1) :
 *  · "requete" vers le cerveau central (sous-agent → cerveau) ;
 *  · "tache" par étape de calcul (distribuée aux nœuds, `vers` défini) ;
 *  · "fragment" pour chaque tranche de prompt (contenu transporté). */
export function versMessagesAgent(
  plan: PlanRequete,
  opts: { de: string; vers: string; ciblesCalcul?: readonly string[]; horloge?: () => number },
): Array<{ mid: string; de: string; vers?: string; type: "requete" | "tache" | "fragment"; charge: unknown; ttl: number; ts: number }> {
  const maintenant = opts.horloge ?? (() => Date.now());
  const messages: Array<{ mid: string; de: string; vers?: string; type: "requete" | "tache" | "fragment"; charge: unknown; ttl: number; ts: number }> = [];
  const base = hashFnv1a(plan.requestId);
  // 1. Requête globale vers le cerveau central.
  messages.push({
    mid: `${plan.requestId}-req`,
    de: opts.de,
    vers: opts.vers,
    type: "requete",
    charge: { requestId: plan.requestId, etapes: plan.etapes.length, tranches: plan.tranchesCalcul },
    ttl: 8,
    ts: maintenant(),
  });
  // 2. Une tâche par étape de calcul (cible = nœud tournant déterministe).
  const cibles = opts.ciblesCalcul ?? [];
  for (const etape of plan.etapes.filter((e) => e.type === "calcul")) {
    messages.push({
      mid: `${plan.requestId}-t${etape.index}`,
      de: opts.de,
      vers: cibles.length > 0 ? cibles[(etape.index + base) % cibles.length] : opts.vers,
      type: "tache",
      charge: { etapeIndex: etape.index, type: etape.type, prompt: plan.prompt, tranchesCalcul: plan.tranchesCalcul } satisfies ChargeTache,
      ttl: 6,
      ts: maintenant(),
    });
  }
  // 3. Fragments de contenu (une tranche → un fragment).
  const tranche = Math.max(64, Math.ceil(plan.prompt.length / Math.max(1, plan.tranchesCalcul)));
  for (let t = 0; t < plan.tranchesCalcul; t++) {
    messages.push({
      mid: `${plan.requestId}-f${t}`,
      de: opts.de,
      vers: opts.vers,
      type: "fragment",
      charge: { etapeIndex: 2 + t, texte: plan.prompt.slice(t * tranche, (t + 1) * tranche) } satisfies ChargeFragment,
      ttl: 6,
      ts: maintenant(),
    });
  }
  return messages;
}

/** ASSEMBLAGE (sous-agent) : recolle les fragments dans l'ordre des étapes.
 *  Déterministe : l'ordre des étapes est l'ordre du texte reconstitué. */
export function assembler(fragments: ReadonlyArray<{ etapeIndex: number; texte: string }>, plan: PlanRequete): string {
  const parEtape = new Map<number, string>();
  for (const f of fragments) parEtape.set(f.etapeIndex, f.texte);
  const indicesCalcul = plan.etapes.filter((e) => e.type === "calcul").map((e) => e.index);
  return indicesCalcul.map((i) => parEtape.get(i) ?? "").join("");
}
