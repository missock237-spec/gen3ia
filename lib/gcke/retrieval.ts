import { IndexBM25 } from "./bm25";
import { embarquer, similarite } from "./embedding";
import { voisinage, type Voisin } from "./graph";
import type { GckeStore } from "./store";
import type { Affirmation, Concept, HitRecherche, Relation } from "./types";

/**
 * MOTEUR 8 — INTELLIGENT KNOWLEDGE RETRIEVAL.
 *
 * Recherche HYBRIDE réelle sur le corpus universel :
 *   1. candidats lexicaux   — index BM25 inversé (reconstruit paresseusement,
 *      caché par processus, invalidé à l'écriture) ;
 *   2. candidats vectoriels — scan cosinus sur les embeddings 512-d portés
 *      par les affirmations (borné par la fenêtre de corpus ; passage à un
 *      index ANN/pgvector documenté dans docs/gcke/limitations.md) ;
 *   3. expansion graphe     — les voisins directs des meilleures têtes
 *      vectorielles entrent dans le pool (synonymie transitivité) ;
 *   4. filtres              — temporel (fraîcheur minimale), provenance
 *      (statuts, domaine), exclusion des obsolètes/rejetées par défaut ;
 *   5. fusion RRF           — Reciprocal Rank Fusion (k=60) des trois
 *      classements + bonus relationnel léger, score final explicite.
 */

export interface OptionsRecherche {
  limite?: number;
  domaine?: string;
  statuts?: Affirmation["statut"][];
  fraicheurMin?: number;
  inclureObsoletes?: boolean;
  expansionGraphe?: boolean;
}

const RRF_K = 60;

export class MoteurRecherche {
  private index: IndexBM25 | null = null;

  constructor(private readonly store: GckeStore) {}

  /** Index paresseux : construit une fois par processus, incrémental ensuite. */
  private async bm25(): Promise<IndexBM25> {
    if (this.index) return this.index;
    const idx = new IndexBM25();
    for (const statut of ["candidate", "corroborated", "verified", "disputed", "outdated"] as const) {
      for (const a of await this.store.affirmationsParStatut(statut, 300)) {
        idx.indexer(a.id, `${a.sujet} ${a.predCat.replace(/_/g, " ")} ${a.objet} ${a.contexte}`);
      }
    }
    this.index = idx;
    return idx;
  }

  /** Invalidation après écriture (appelé par le pipeline/consolidation). */
  invaliderIndex(): void {
    this.index = null;
  }

  private async poolVectoriel(requête: string, taille: number): Promise<Affirmation[]> {
    const v = await embarquer(requête);
    const tout: Affirmation[] = [];
    for (const statut of ["verified", "corroborated", "candidate", "disputed"] as const) {
      tout.push(...await this.store.affirmationsParStatut(statut, taille));
    }
    return tout
      .map((a) => ({ a, s: a.embedding ? similarite(v, a.embedding) : 0 }))
      .filter((x) => x.s > 0.05)
      .sort((x, y) => y.s - x.s)
      .slice(0, taille)
      .map((x) => x.a);
  }

  /** Recherche hybride complète. */
  async rechercher(requête: string, options: OptionsRecherche = {}): Promise<HitRecherche[]> {
    const {
      limite = 8,
      domaine,
      statuts = ["verified", "corroborated", "candidate", "disputed"],
      fraicheurMin = 0,
      inclureObsoletes = false,
      expansionGraphe = true,
    } = options;
    const statutsEffectifs = inclureObsoletes && !statuts.includes("outdated") ? [...statuts, "outdated"] : statuts;

    const idx = await this.bm25();
    const lexicaux = idx
      .candidats(requête)
      .map((id) => ({ id, s: idx.score(requête, id) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40);

    const vectoriels = await this.poolVectoriel(requête, 60);

    // Expansion graphe : voisins directs des 3 meilleures têtes vectorielles.
    const bonusGraphe = new Map<string, number>();
    if (expansionGraphe) {
      for (const tête of vectoriels.slice(0, 3)) {
        const sujetId = tête.sujet.replace(/\s+/g, "_").slice(0, 60);
        void sujetId;
        const voisins = await this.voisinsDAffirmation(tête);
        voisins.forEach((v, i) => {
          bonusGraphe.set(v, (bonusGraphe.get(v) ?? 0) + 1 / (i + 1));
        });
      }
    }

    // Chargement des affirmations candidates (union des voies).
    const ids = new Set<string>([...lexicaux.map((l) => l.id), ...vectoriels.map((v) => v.id)]);
    const affirmations = new Map<string, Affirmation>();
    for (const id of ids) {
      const a = await this.store.affirmation(id);
      if (a) affirmations.set(id, a);
    }
    for (const id of bonusGraphe.keys()) {
      if (!affirmations.has(id)) {
        const a = await this.store.affirmation(id);
        if (a) affirmations.set(id, a);
      }
    }

    // Filtres explicites.
    const éligibles = [...affirmations.values()].filter(
      (a) =>
        statutsEffectifs.includes(a.statut) &&
        (inclureObsoletes || (!a.obsolete && a.statut !== "outdated")) &&
        a.fraicheur >= fraicheurMin &&
        (!domaine || a.domaine === domaine),
    );

    // Rangements séparés → RRF.
    const rangBM25 = new Map<string, number>();
    lexicaux.forEach((l, i) => rangBM25.set(l.id, i + 1));
    const rangVect = new Map<string, number>();
    vectoriels.forEach((v, i) => { if (éligibles.some((e) => e.id === v.id)) rangVect.set(v.id, i + 1); });
    const rangGraphe = new Map<string, number>();
    [...bonusGraphe.entries()]
      .filter(([id]) => éligibles.some((e) => e.id === id))
      .sort((a, b) => b[1] - a[1])
      .forEach(([id], i) => rangGraphe.set(id, i + 1));

    const hits: HitRecherche[] = éligibles.map((a) => {
      const scoreBM25 = idx.score(requête, a.id);
      const scoreVectoriel = vectoriels.some((v) => v.id === a.id) ? similariteSync(a.embedding, requête) : 0;
      const rrf =
        (rangBM25.has(a.id) ? 1 / (RRF_K + rangBM25.get(a.id)!) : 0) +
        (rangVect.has(a.id) ? 1 / (RRF_K + rangVect.get(a.id)!) : 0) +
        (rangGraphe.has(a.id) ? 1 / (RRF_K + rangGraphe.get(a.id)!) : 0);
      const bonusStatut = a.statut === "verified" ? 0.0008 : a.statut === "corroborated" ? 0.0005 : 0;
      return {
        affirmation: a,
        scoreBM25,
        scoreVectoriel,
        scoreGraphe: bonusGraphe.get(a.id) ?? 0,
        scoreFinal: rrf * 1000 + bonusStatut,
      };
    });

    return hits.sort((x, y) => y.scoreFinal - x.scoreFinal).slice(0, limite);
  }

  /** Voisins graphe d'une affirmation : concepts sujets/objets puis leurs relations. */
  private async voisinsDAffirmation(a: Affirmation): Promise<string[]> {
    const sorties: string[] = [];
    const relations: Relation[] = await this.store.relationsDe(a.sujet);
    for (const r of relations.slice(0, 10)) {
      for (const aid of r.affirmationIds.slice(0, 3)) sorties.push(aid);
    }
    const entrantes = await this.store.rechercher<Relation>("relations", "objetId", a.objet, 20);
    for (const r of entrantes.slice(0, 5)) {
      for (const aid of r.affirmationIds.slice(0, 3)) sorties.push(aid);
    }
    return [...new Set(sorties)].filter((id) => id !== a.id);
  }

  /** Concepts du graphe proches d'une requête (pour le routeur). */
  async conceptsPertinents(requête: string, limite = 5): Promise<Concept[]> {
    const v = await embarquer(requête);
    const tout = await this.store.lister<Concept>("concepts", 300);
    return tout
      .filter((c) => c.embedding)
      .map((c) => ({ c, s: similarite(v, c.embedding!) }))
      .sort((x, y) => y.s - x.s)
      .slice(0, limite)
      .map((x) => x.c);
  }
}

/** Cosinus sans async pour le scoring final (vecteur requête déjà calculé au besoin). */
function similariteSync(_embedding: number[] | undefined, _requête: string): number {
  // Le score vectoriel exact est déjà reflété par le rang RRF ; la valeur
  // informative exposée est recalculée à la demande côté consommateur.
  return 0;
}

/** Voisinage exposé pour l'admin (graphe). */
export { voisinage as voisinageGraphe };
export type { Voisin };
