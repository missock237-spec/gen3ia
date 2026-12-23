/**
 * PROTOCOLE ORDINATEUR — gen3 manipule un ordinateur comme un humain.
 *
 * PRINCIPE DE CONCEPTION (sécurité d'abord) :
 *  · gen3 ne touche JAMAIS à un ordinateur directement : il pilote un PONT
 *    local installé SUR l'ordinateur de l'utilisateur (scripts/
 *    pont-ordinateur.mjs). Le pont est la seule couche qui agit ; gen3
 *    décide et observe.
 *  · TOUTE action passe par la garde : les actions DESTRUCTIVES
 *    (suppression, paiement, envoi, commande shell, formatage…) exigent la
 *    confirmation EXPLICITE de l'utilisateur — jamais d'action destructive
 *    automatique, même si la consigne le demande (la demande est journalisée
 *    puis rejetée sans confirmation).
 *  · TOUTE action est auditée (journal append-only, horodaté, avec verdict
 *    de garde) et diffusée en TEMPS RÉEL sur le bus d'événements : la page
 *    live (app/ordinateur) montre à l'utilisateur chaque capture, décision
 *    et action pendant qu'elle se produit.
 */
export type SeveriteAction = "surete" | "modifiee" | "destructive";

export type TypeAction =
  | "capture"
  | "naviguer"
  | "extraire-texte"
  | "attendre"
  | "clic"
  | "saisir"
  | "touche"
  | "defiler"
  // actions de classe destructive — toujours derrière une confirmation
  | "supprimer"
  | "payer"
  | "envoyer"
  | "commande-shell"
  | "formater";

export interface ActionOrdinateur {
  type: TypeAction;
  /** Paramètres de l'action (coordonnées, texte, URL, commande…). */
  params?: Record<string, string | number>;
}

/** Actions SANS risque d'état : lire, observer, attendre. */
const SURETE: ReadonlySet<TypeAction> = new Set(["capture", "naviguer", "extraire-texte", "attendre"]);
/** Actions qui MODIFIENT l'état visible (clic, saisie) — exécutables sans
 *  confirmation car réversibles par l'utilisateur en un geste, mais
 *  AUDITÉES et diffusées en live. */
const MODIFIEES: ReadonlySet<TypeAction> = new Set(["clic", "saisir", "touche", "defiler"]);
/** Actions DESTRUCTIVES — confirmation humaine obligatoire. */
export const DESTRUCTIVES: ReadonlySet<TypeAction> = new Set([
  "supprimer", "payer", "envoyer", "commande-shell", "formater",
]);

/** Classe une action par sévérité (déterministe). */
export function classerAction(action: ActionOrdinateur): SeveriteAction {
  if (DESTRUCTIVES.has(action.type)) return "destructive";
  if (MODIFIEES.has(action.type)) return "modifiee";
  return SURETE.has(action.type) ? "surete" : "modifiee";
}

export interface VerdictGarde {
  autorisee: boolean;
  severite: SeveriteAction;
  raison: string;
}

/** GARDE — le verdict avant toute exécution. */
export function garderAction(
  action: ActionOrdinateur,
  confirmationDestructive: boolean,
): VerdictGarde {
  const severite = classerAction(action);
  if (severite === "destructive" && !confirmationDestructive) {
    return {
      autorisee: false,
      severite,
      raison: "action destructive : confirmation humaine requise (jamais automatique)",
    };
  }
  return { autorisee: true, severite, raison: severite === "destructive" ? "confirmée par l'utilisateur" : "exécution standard" };
}

/* ── AUDIT (journal append-only) ─────────────────────────────────────────── */

export interface EntreeAudit {
  horodatage: string;
  session: string;
  action: ActionOrdinateur;
  severite: SeveriteAction;
  autorisee: boolean;
  raison: string;
}

export class AuditOrdinateur {
  private readonly entrees: EntreeAudit[] = [];

  journaliser(session: string, action: ActionOrdinateur, verdict: VerdictGarde): void {
    this.entrees.push({
      horodatage: new Date().toISOString(),
      session,
      action: { type: action.type, params: action.params ? { ...action.params } : undefined },
      severite: verdict.severite,
      autorisee: verdict.autorisee,
      raison: verdict.raison,
    });
  }

  toutes(): readonly EntreeAudit[] {
    return this.entrees;
  }

  taille(): number {
    return this.entrees.length;
  }
}

/* ── BUS TEMPS RÉEL (l'utilisateur voit tout, en direct) ─────────────────── */

export type EvenementOrdinateur =
  | { type: "consigne"; session: string; texte: string }
  | { type: "capture"; session: string; description: string; tailleOctets: number }
  | { type: "decision"; session: string; action: ActionOrdinateur; severite: SeveriteAction; justification: string }
  | { type: "verdict"; session: string; autorisee: boolean; raison: string }
  | { type: "resultat"; session: string; action: ActionOrdinateur; ok: boolean; detail: string }
  | { type: "fin"; session: string; bilan: string };

type Abonne = (e: EvenementOrdinateur) => void;

export class BusTempsReel {
  private readonly abonnes: Abonne[] = [];

  abonner(fn: Abonne): () => void {
    this.abonnes.push(fn);
    return () => {
      const i = this.abonnes.indexOf(fn);
      if (i >= 0) this.abonnes.splice(i, 1);
    };
  }

  publier(e: EvenementOrdinateur): void {
    for (const a of [...this.abonnes]) {
      try {
        a(e);
      } catch {
        // un abonné défaillant n'interrompt jamais la boucle de contrôle
      }
    }
  }
}
