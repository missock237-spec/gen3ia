/**
 * GUNCA — PHASE 2 : CONTRATS D'ÉVÉNEMENTS (v1, versionnés) +
 * NTSE (Neural Temporal Synchronization Engine).
 *
 * Règle NTSE fondamentale : deux événements reçus au même moment ne sont
 * JAMAIS supposés liés — la synchronisation n'utilise que horodatages,
 * sessions, sources et fenêtres explicites. Gère doublons (hash),
 * hors-ordre (tri), retards (fenêtres séparées) et flux incomplets.
 */

export const VERSION_CONTRAT = 1;

export type Modalite = "texte" | "image" | "audio" | "video" | "structure" | "action";

export interface EvenementCognitif {
  readonly version: typeof VERSION_CONTRAT;
  readonly id: string;
  readonly modalite: Modalite;
  /** Horodatage SOURCE (ms epoch) — peut être ancien (hors-ordre accepté). */
  readonly horodatage: number;
  readonly source: string;
  readonly session: string;
  /** Confiance 0..1 si disponible (sinon 1 par défaut à la perception). */
  readonly confiance?: number;
  /** Référence de stockage (jamais de binaire dans l'événement). */
  readonly ref?: string;
  /** Texte du message ou transcription associée. */
  readonly contenu?: string;
  readonly metadonnees?: Record<string, unknown>;
}

export function creerEvenement(partial: Omit<EvenementCognitif, "version">): EvenementCognitif {
  return { version: VERSION_CONTRAT, ...partial };
}

function hash32(texte: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < texte.length; i++) { h ^= texte.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/** Empreinte de déduplication (modalité + contenu/ref + seconde). */
function empreinte(e: EvenementCognitif): string {
  return hash32(`${e.modalite}|${e.contenu ?? e.ref ?? ""}|${Math.floor(e.horodatage / 1000)}`).toString(16);
}

export interface FenetreTemporelle {
  readonly debut: number;
  readonly fin: number;
  readonly evenements: ReadonlyArray<EvenementCognitif>;
}

export interface RapportSynchronisation {
  readonly fenetres: ReadonlyArray<FenetreTemporelle>;
  readonly doublons: number;
  readonly horsOrdreCorriges: number;
  readonly retards: ReadonlyArray<string>; // ids des événements en retard (fenêtre isolée)
  readonly fluxIncomplets: ReadonlyArray<string>; // ids sans contenu ni ref
}

/** NTSE : fenêtres temporelles explicites, dédup, tri, détection retards. */
export function synchroniser(evenements: ReadonlyArray<EvenementCognitif>, options: { fenetreMs?: number; toleranceRetardMs?: number } = {}): RapportSynchronisation {
  const fenetreMs = options.fenetreMs ?? 5000;
  const tolerance = options.toleranceRetardMs ?? 15000;
  const vus = new Set<string>();
  const uniques: EvenementCognitif[] = [];
  let doublons = 0, horsOrdre = 0;
  const incomplets: string[] = [];
  for (const e of evenements) {
    const cle = empreinte(e);
    if (vus.has(cle)) { doublons++; continue; }
    vus.add(cle);
    uniques.push(e);
    if (!e.contenu && !e.ref) incomplets.push(e.id);
  }
  // Ordre causal connu par horodatage source → tri (compte les corrections).
  for (let i = 1; i < uniques.length; i++) if (uniques[i].horodatage < uniques[i - 1].horodatage) horsOrdre++;
  uniques.sort((a, b) => a.horodatage - b.horodatage);
  // Fenêtres : un événement écarté de plus de tolerance du suivant marque un retard.
  const retards: string[] = [];
  const fenetres: FenetreTemporelle[] = [];
  let groupe: EvenementCognitif[] = [];
  const fermer = (): void => {
    if (groupe.length === 0) return;
    fenetres.push({ debut: groupe[0].horodatage, fin: groupe[groupe.length - 1].horodatage, evenements: groupe });
    groupe = [];
  };
  for (let i = 0; i < uniques.length; i++) {
    if (groupe.length > 0 && uniques[i].horodatage - groupe[groupe.length - 1].horodatage > fenetreMs) {
      const ecart = uniques[i].horodatage - groupe[groupe.length - 1].horodatage;
      if (ecart > tolerance) retards.push(uniques[i].id);
      fermer();
    }
    groupe.push(uniques[i]);
  }
  fermer();
  return { fenetres, doublons, horsOrdreCorriges: horsOrdre, retards, fluxIncomplets: incomplets };
}
