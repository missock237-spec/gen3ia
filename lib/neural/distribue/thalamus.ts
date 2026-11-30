/**
 * THALAMUS — routeur logique de la distribution des colonnes corticales
 * (Phase 3 du plan de migration distribué).
 *
 * Le cortex columnnaire existe (CortexColumnnaire, 262 144 colonnes) mais
 * tourne CENTRALISÉ dans le runtime. Ce module ajoute ce qui manque pour
 * la répartition :
 *   1. PARTITIONNEMENT de l'espace de neurones en colonnes (déterministe,
 *      couverture exacte sans chevauchement) ;
 *   2. PLACEMENT des colonnes sur des nœuds (essaim : lib/essaim-agents),
 *      pondéré par capacité, déterministe (seed) ;
 *   3. ROUTAGE sparse d'une requête : hash FNV du prompt → k colonnes
 *      activées (≪ total, activation sparse 0.01-0.1 % visée du plan)
 *      → nœuds porteurs ;
 *   4. RE-ROUTAGE déterministe en cas de panne (nœud absent → nœud
 *      suivant de la liste de placement, jamais de trou de service).
 *
 * Module PUR — aucune dépendance Node, aucun réseau, graine fixe.
 */

/** Hash FNV-1a 32 bits (même famille que l'encodage SNN du dépôt). */
export function hashFnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface Colonne {
  readonly id: number;
  /** Neurones [de, jusquExclusif) — couverture continue sans chevauchement. */
  readonly de: number;
  readonly jusquExclusif: number;
  readonly empreinte: string;
}

/** Partitionne [0, nbNeurones) en colonnes de `tailleColonne` neurones.
 *  Déterministe, couverture exacte. */
export function partitionnerEnColonnes(nbNeurones: number, tailleColonne: number): Colonne[] {
  if (tailleColonne <= 0 || nbNeurones <= 0) return [];
  const colonnes: Colonne[] = [];
  for (let de = 0; de < nbNeurones; de += tailleColonne) {
    const id = colonnes.length;
    colonnes.push({
      id,
      de,
      jusquExclusif: Math.min(de + tailleColonne, nbNeurones),
      empreinte: `col-${id.toString(16).padStart(4, "0")}-${(de * tailleColonne).toString(16)}`,
    });
  }
  return colonnes;
}

export interface NoeudPlacement {
  readonly id: string;
  /** Capacité relative (nombre de colonnes que le nœud peut porter). */
  readonly capaciteColonnes: number;
}

export interface Placement {
  /** colonne.id → nœud.id (déterministe). */
  readonly table: ReadonlyMap<number, string>;
  /** Ordre de secours par colonne (re-routage panne). */
  readonly secours: ReadonlyMap<number, readonly string[]>;
}

/** Place les colonnes sur les nœuds, round-robin pondéré par capacité,
 *  trié par empreinte (déterministe indépendant de l'ordre d'entrée).
 *  Chaque colonne garde une LISTE de secours (les autres nœuds, ordre
 *  déterministe) pour le re-routage en cas de panne. */
export function placerColonnes(colonnes: readonly Colonne[], noeuds: readonly NoeudPlacement[], graine = 42): Placement {
  if (noeuds.length === 0) return { table: new Map(), secours: new Map() };
  const triees = [...colonnes].sort((a, b) => (a.empreinte < b.empreinte ? -1 : 1));
  // File de placement : chaque nœud fournit `capaciteColonnes` jetons,
  // entrelacés de façon déterministe (graine → rotation initiale).
  const rotation = graine % noeuds.length;
  const files: string[][] = noeuds.map((n) => Array.from({ length: Math.max(0, n.capaciteColonnes) }, () => n.id));
  const file: string[] = [];
  let restant = true;
  while (restant) {
    restant = false;
    for (const f of files) {
      const jeton = f.pop();
      if (jeton !== undefined) { file.push(jeton); restant = true; }
    }
  }
  const table = new Map<number, string>();
  const secours = new Map<number, string[]>();
  triees.forEach((c, i) => {
    const porteur = file[i % file.length];
    table.set(c.id, porteur);
    const autres = noeuds.filter((n) => n.id !== porteur).map((n) => n.id);
    secours.set(c.id, autres.slice(rotation).concat(autres.slice(0, rotation)));
  });
  return { table, secours };
}

export interface RoutageRequete {
  readonly prompt: string;
  readonly colonnesActives: readonly number[];
  readonly noeudsCibles: readonly string[];
  /** Détail du re-routage éventuel (traçabilité des pannes gérées). */
  readonly reroutages: ReadonlyArray<{ colonne: number; de: string; vers: string }>;
}

/** Route une requête : hash du prompt → k colonnes (sparse) → nœuds.
 *  `noeudDisponible(id)` permet d'injecter l'état réel du maillage
 *  (batterie, surcharge, hors-ligne) ; panneau → re-routage de secours. */
export function routerRequete(
  prompt: string,
  colonnes: readonly Colonne[],
  placement: Placement,
  opts: { colonnesActivesK?: number; noeudDisponible?: (id: string) => boolean } = {},
): RoutageRequete {
  const k = Math.max(1, Math.min(opts.colonnesActivesK ?? 1, colonnes.length));
  const dispo = opts.noeudDisponible ?? (() => true);
  const h = hashFnv1a(prompt);
  const colonnesActives: number[] = [];
  const noeudsCibles = new Set<string>();
  const reroutages: Array<{ colonne: number; de: string; vers: string }> = [];
  for (let j = 0; j < k; j++) {
    // Colonnes sparse déterministes : pas de hash (h ⊕ j·gold) mod N.
    const idCol = Math.floor(((h ^ Math.imul(j + 1, 0x9e3779b1)) >>> 0) % colonnes.length);
    if (!colonnesActives.includes(idCol)) colonnesActives.push(idCol);
    const porteur = placement.table.get(idCol) ?? "";
    if (dispo(porteur)) {
      noeudsCibles.add(porteur);
      continue;
    }
    // Re-routage : premier secours disponible (déterministe).
    const secours = placement.secours.get(idCol) ?? [];
    const substitut = secours.find(dispo);
    if (substitut) {
      noeudsCibles.add(substitut);
      reroutages.push({ colonne: idCol, de: porteur, vers: substitut });
    }
    // Aucun secours : la colonne est portée par le central (dégradé assumé,
    // jamais de trou — le cerveau central reste actif tant qu'il vit).
  }
  return { prompt, colonnesActives, noeudsCibles: [...noeudsCibles].sort(), reroutages };
}
