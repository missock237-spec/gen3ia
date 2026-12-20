/* -------------------------------------------------------------------- */
/* BOUCLIER GEN3IA — COMPOSITEUR DU PÉRIMÈTRE (session 14)               */
/*                                                                       */
/* Un seul appel pour le middleware : ordre exact des couches             */
/*   1. l'émetteur est-il BANNI ? → 403 (avant tout travail) ;            */
/*   2. la requête porte-t-elle une signature d'attaque NON AMBIGUË ?     */
/*      → strike poids 2 + 400 ;                                          */
/*   3. empreintes suspectes ? → strike poids 1, la requête continue      */
/*      (les gardes applicatives répondent normalement).                  */
/* Chaque décision est journalisée (module 4).                            */
/* -------------------------------------------------------------------- */

import { depisterEntree } from "./depistage";
import { estInterdit, noterInfraction } from "./interdictions";
import { journaliserEvenement } from "./journal-securite";

export interface DecisionBouclier {
  /** Requête refusée au périmètre (l'appelant répond immédiatement). */
  readonly refuser: boolean;
  /** Statut à poser : 403 (banni) ou 400 (signature d'attaque). */
  readonly statut: 400 | 403;
  /** Raison UNIQUEMENT générique (aucune signature d'attaque divulguée). */
  readonly raison: string;
}

export function examinerBouclier(
  empreinte: string,
  chemin: string,
  recherche: string,
  enTetes: Readonly<Record<string, string | undefined>>,
  maintenant = Date.now(),
): DecisionBouclier {
  // 1. Ban actif ? (O(1) — hot path.)
  if (estInterdit(empreinte, maintenant)) {
    journaliserEvenement({ type: "bouclier.refus_banni", gravite: "info", cle: empreinte, chemin, horodatage: maintenant });
    return { refuser: true, statut: 403, raison: "Accès temporairement interdit." };
  }

  // 2. Signature d'attaque non ambiguë sur l'URL/en-têtes.
  const verdict = depisterEntree({ chemin, recherche, enTetes });
  if (verdict.bloquer) {
    const resultat = noterInfraction(empreinte, 2, maintenant);
    journaliserEvenement({
      type: "bouclier.attaque_bloquee",
      gravite: "critique",
      cle: empreinte,
      chemin: chemin.slice(0, 128),
      detail: `${verdict.motifs.join(",")}${resultat.bannie ? " ; BAN" : ""}`,
      horodatage: maintenant,
    });
    return { refuser: true, statut: 400, raison: "Requête refusée par le bouclier de périmètre." };
  }

  // 3. Empreintes suspectes : la requête continue, mais la source est
  //    comptabilisée — la répétition mènera au ban (module 1).
  if (verdict.suspects.length > 0) {
    const resultat = noterInfraction(empreinte, 1, maintenant);
    journaliserEvenement({
      type: "bouclier.suspect",
      gravite: "avertissement",
      cle: empreinte,
      chemin: chemin.slice(0, 128),
      detail: `${verdict.suspects.join(",")}${resultat.bannie ? " ; BAN" : ""}`,
      horodatage: maintenant,
    });
    // Pas de refus : le triage n'est pas un verdict de culpabilité.
  }

  return { refuser: false, statut: 400, raison: "" };
}
