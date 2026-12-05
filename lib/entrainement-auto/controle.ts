import "server-only";

/**
 * CONTRÔLE DE LA BOUCLE AUTO (audit AUTONOMIE) — supervision de la boucle
 * d'auto-apprentissage continue : pause, reprise et annulation PROPRE du
 * cycle en cours.
 *
 * L'état de contrôle vit sur globalThis (résiste au HMR comme la garde
 * d'unicité de la boucle — lib/entrainement-auto/boucle.ts) :
 *  - demanderPause()      : la boucle ne DÉMARRE plus de cycle ; un cycle
 *                           en cours s'arrête PROPREMENT entre deux étapes
 *                           (point de contrôle suivant) ;
 *  - demanderAnnulation() : le cycle EN COURS s'arrête PROPREMENT entre
 *                           deux étapes (aucune écriture d'état, cerveau
 *                           non commité) — sans armer la pause ;
 *  - reprendre()          : lève pause ET annulation ;
 *  - interruptionDemandee(): lu par la boucle à chaque point de contrôle
 *                           (avant démarrage, après DÉCOUVRIR/CHOISIR,
 *                           après INGÉRER).
 *
 * RÉPERTOIRE HONNÊTE : aucune de ces fonctions ne tue un process —
 * l'interruption est COOPÉRATIVE (vérifiée par la boucle), ce qui garantit
 * qu'un cycle interrompu ne laisse NI état incohérent ni verrou mort.
 */

/** Une action de contrôle demandée par la supervision. */
export type ActionControle = "pause" | "reprise" | "annulation";

/** État de contrôle de la boucle auto (globalThis, résiste au HMR). */
export interface EtatControleBoucle {
  /** true entre demanderPause() et reprise() : aucun nouveau cycle. */
  pause: boolean;
  /** true entre demanderAnnulation() et la fin (propre) du cycle en cours. */
  annulationDemandee: boolean;
  /** Date ISO de la dernière action de contrôle (diagnostic). */
  majA: string;
  /** Dernière action de contrôle (diagnostic). */
  derniereAction: ActionControle | null;
}

const globalAvecControle = globalThis as typeof globalThis & {
  __gen3iaControleBoucle?: EtatControleBoucle;
};

function etatControle(): EtatControleBoucle {
  globalAvecControle.__gen3iaControleBoucle ??= {
    pause: false,
    annulationDemandee: false,
    majA: new Date(0).toISOString(),
    derniereAction: null,
  };
  return globalAvecControle.__gen3iaControleBoucle;
}

function noter(action: ActionControle): EtatControleBoucle {
  const e = etatControle();
  e.majA = new Date().toISOString();
  e.derniereAction = action;
  return { ...e };
}

/** Met la boucle en pause : plus AUCUN nouveau cycle ne démarre ; le cycle
 *  en cours s'arrête proprement au prochain point de contrôle. */
export function demanderPause(): EtatControleBoucle {
  const e = etatControle();
  e.pause = true;
  return noter("pause");
}

/** Lève la pause et toute annulation en attente : les cycles reprennent. */
export function reprendre(): EtatControleBoucle {
  const e = etatControle();
  e.pause = false;
  e.annulationDemandee = false;
  return noter("reprise");
}

/** Demande l'annulation du cycle EN COURS (sortie propre entre deux étapes)
 *  — n'arme pas la pause : le cycle suivant repart normalement. */
export function demanderAnnulation(): EtatControleBoucle {
  const e = etatControle();
  e.annulationDemandee = true;
  return noter("annulation");
}

/** Lecture instantanée de l'état de contrôle (route de supervision). */
export function statut(): EtatControleBoucle {
  return { ...etatControle() };
}

/** Le cycle en cours doit-il s'interrompre (pause OU annulation) ?
 *  Lu par la boucle à chaque point de contrôle. */
export function interruptionDemandee(): boolean {
  const e = etatControle();
  return e.pause || e.annulationDemandee;
}

/** Consomme le drapeau d'annulation en fin de cycle (il ne doit pas
 *  rester armé au-delà du cycle qu'il ciblait). */
export function consommerAnnulation(): void {
  etatControle().annulationDemandee = false;
}

/** Raison lisible de l'interruption courante (journalisation honnête). */
export function raisonInterruption(): string {
  const e = etatControle();
  if (e.pause && e.annulationDemandee) return "pause + annulation demandées";
  if (e.pause) return "pause demandée";
  if (e.annulationDemandee) return "annulation demandée";
  return "aucune";
}
