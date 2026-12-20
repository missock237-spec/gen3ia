/* -------------------------------------------------------------------- */
/* BOUCLIER GEN3IA — MODULE 4 : JOURNAL DE SÉCURITÉ                      */
/* (session 14)                                                          */
/*                                                                       */
/* Vue opérationnelle unifiée de ce que le bouclier voit : bannissements, */
/* dépistages, verrouillages brute-force, refus d'origine. Ring buffer en */
/* mémoire (par instance, capacité bornée — jamais gonflable par un       */
/* attaquant), agrégations O(n) bornées, AUCUNE donnée personnelle : les  */
/* clés passées ici sont déjà des empreintes (sel tournant).              */
/*                                                                       */
/* Le journal durable et conforme (qui a fait quoi, RGPD) reste           */
/* audit-events (Firestore) ; ce module répond à la question opérationnelle*/
/* « que se passe-t-il en ce moment sur ce nœud ? » et alimente le rapport */
/* d'instantané du bouclier.                                             */
/* -------------------------------------------------------------------- */

export type GraviteEvenement = "info" | "avertissement" | "critique";

export interface EvenementSecurite {
  readonly type: string;
  readonly gravite: GraviteEvenement;
  /** Empreinte de la source (déjà hachée — jamais d'IP brute). */
  readonly cle: string;
  readonly chemin?: string;
  readonly detail?: string;
  readonly horodatage: number;
}

const CAPACITE = 500;
const file: EvenementSecurite[] = [];

/** Journalise un événement — ne lève JAMAIS (le bouclier ne peut pas
 *  tomber parce que le journal échoue). */
export function journaliserEvenement(params: {
  type: string;
  gravite: GraviteEvenement;
  cle: string;
  chemin?: string;
  detail?: string;
  horodatage?: number;
}): void {
  try {
    const evenement: EvenementSecurite = {
      type: params.type.slice(0, 64),
      gravite: params.gravite,
      cle: params.cle.slice(0, 64),
      chemin: params.chemin?.slice(0, 256),
      detail: params.detail?.slice(0, 256),
      horodatage: params.horodatage ?? Date.now(),
    };
    file.push(evenement);
    if (file.length > CAPACITE) file.shift();
  } catch {
    /* journal en panne : la protection continue */
  }
}

/** Instantané opérationnel : agrégats + dernières entrées critiques. */
export function instantaneSecurite(
  maintenant = Date.now(),
  fenetreMs = 60 * 60_000,
): {
  totalFenetre: number;
  parType: Record<string, number>;
  critiquesFenetre: number;
  recentes: EvenementSecurite[];
} {
  const depuis = maintenant - fenetreMs;
  const parType: Record<string, number> = {};
  let critiquesFenetre = 0;
  let totalFenetre = 0;
  for (const evenement of file) {
    if (evenement.horodatage < depuis) continue;
    totalFenetre += 1;
    parType[evenement.type] = (parType[evenement.type] ?? 0) + 1;
    if (evenement.gravite === "critique") critiquesFenetre += 1;
  }
  return {
    totalFenetre,
    parType,
    critiquesFenetre,
    recentes: file.slice(-20).reverse(),
  };
}

/** Tests uniquement. */
export function reinitialiserJournal(): void {
  file.length = 0;
}
