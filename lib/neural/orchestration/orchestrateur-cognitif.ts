/**
 * ORCHESTRATEUR COGNITIF — ÉTAPE B (Phase 2).
 *
 * Le moteur historique enchaînait ses organes dans une échelle de `??`
 * monolithique : l'ordre était correct mais INVISIBLE (aucune traçabilité,
 * aucun choix explicite, tous les organes scannés même quand la tâche ne
 * les concerne pas).
 *
 * L'orchestrateur transforme cette échelle en ROUTES COGNITIVES EXPLICITES :
 *
 *   ENTRÉE → SIGNAUX (intention, tâche, domaine, génératif ?)
 *          → PLAN (organes autorisés, dans l'ordre historique conservé)
 *          → EXÉCUTION (chaque organe tracé : exécuté / évité / échec / ms)
 *          → GAGNANT (premier organe qui répond, comme l'ancien `??`)
 *
 * GARANTIES :
 *  · l'ordre historique est PRÉSERVÉ (plan par défaut = échelle exacte) —
 *    la seule différence est que certains organes sont SAUTÉS à la planifie-
 *    ation quand les signaux les rendent manifestement hors-sujet (économie
 *    de calcul : un organe évité ne scanne pas le graphe ni le corpus) ;
 *  · AUCUNE dépendance circulaire : ce module ne connaît PAS le moteur —
 *    les organes lui sont fournis comme registre de fonctions ;
 *  · une erreur d'un organe est ISOLÉE (tracée « échec », la cascade
 *    continue — jamais de requête morte) ;
 *  · la traçabilité complète est retournée (phases + latences + raisons).
 */

/** Organes cognitifs du moteur (noms stables, miroir de l'échelle). */
export type NomOrgane =
  | "pilotage"
  | "connaissances"
  | "memoireUtilisateur"
  | "compartiments"
  | "corpusPrioritaire"
  | "devWeb"
  | "construction"
  | "vocation"
  | "composer";

/** Signaux de routage (déterminés par le moteur avant composition). */
export interface SignauxRoutage {
  /** Intention décodée par le noyau (decode.intention). */
  intention: string;
  /** Tâche déclarée (options.task : chat, video, image, audio...). */
  tache: string;
  /** Des connaissances ingérées sont-elles attachées au tour ? */
  aKnowledgeContext: boolean;
  /** La demande est-elle générative (image/son/vidéo/histoire) ? */
  estGeneratif: boolean;
  /** La demande est-elle un calcul/simulation/exécution ? */
  estCalcul: boolean;
}

/** Une étape du plan : organe + raison d'activation ou d'évitement. */
export interface RouteOrgane {
  organe: NomOrgane;
  autorise: boolean;
  raison: string;
}

/** Trace d'exécution d'un organe (traçabilité complète). */
export interface TraceOrgane {
  organe: NomOrgane;
  statut: "succes" | "succes-null" | "evite" | "echec";
  ms: number;
  detail?: string;
}

/** Contexte cognitif partagé de la fenêtre de composition. */
export interface ContexteCognitif {
  signaux: SignauxRoutage;
  /** Plan ordonné — miroir exact de l'échelle historique. */
  routes: RouteOrgane[];
  traces: TraceOrgane[];
}

/** ORDRE HISTORIQUE — NE PAS RÉORDONNER sans test de non-régression. */
const ORDRE_HISTORIQUE: NomOrgane[] = [
  "pilotage",
  "connaissances",
  "memoireUtilisateur",
  "compartiments",
  "corpusPrioritaire",
  "devWeb",
  "construction",
  "vocation",
  "composer",
];

/** Indicateur génératif lexical (aligné sur le refus du planificateur). */
export function estDemandeGenerative(message: string): boolean {
  return /\b(?:dessin|dessine|dessiner|genere|génère|generer|générer|creer|créer|image|photo|storyboard|chanson|chante|video|vidéo|film|musique|logo|illustration)\b/i.test(message);
}

/** Indicateur calcul/exécution (aligné sur l'organe compartiments). */
export function estDemandeCalcul(message: string): boolean {
  return /\b(?:calcule|calculer|combien font|combien fait|resultat|résultat de|simule|simuler|execute|exécuter|somme de|produit de|conversion|converti[sr])\b/i.test(message);
}

/**
 * PLANIFIE les routes : ordre historique conservé ; les organes manifestement
 * hors-sujet pour la tâche sont marqués AUTORISÉ = false avec leur raison
 * (économie de calcul réelle — ils ne seront jamais appelés).
 */
export function planifierRoutes(signaux: SignauxRoutage): ContexteCognitif {
  const routes: RouteOrgane[] = ORDRE_HISTORIQUE.map((organe) => ({ organe, autorise: true, raison: "ordre historique" }));

  const eviter = (organe: NomOrgane, raison: string): void => {
    const route = routes.find((r) => r.organe === organe);
    if (route) {
      route.autorise = false;
      route.raison = raison;
    }
  };

  // GÉNÉRATIF : la construction refuse déjà le génératif (garde P0-1) mais
  // APRÈS avoir scanné le graphe — on l'évite à la PLANIFICATION. Idem pour
  // le corpus prioritaire et devWeb (rappel de faits, hors demande créative)
  // et les compartiments (calcul). pilotage/connaissances/mémoire/vocation/
  // composer restent (le pont vocation porte la charte, le composer génère).
  if (signaux.estGeneratif) {
    eviter("construction", "demande générative : le planificateur refuserait (graphe non scanné)");
    eviter("corpusPrioritaire", "demande générative : rappel de faits hors sujet");
    eviter("devWeb", "demande générative : unités dev/DNS hors sujet");
    eviter("compartiments", "demande générative : aucun calcul demandé");
  }

  // CALCUL PUR : les compartiments répondent en tête de cascade — les
  // rappels de faits (corpus/devWeb/construction) sont économisés.
  if (signaux.estCalcul) {
    eviter("corpusPrioritaire", "calcul demandé : les compartiments répondent avant le rappel de faits");
    eviter("devWeb", "calcul demandé : unités dev hors sujet");
    eviter("construction", "calcul demandé : le graphe ne porte pas d'arithmétique");
  }

  // TÂCHE MULTIMODALE DÉCLARÉE (video/image/audio) : pilotage (moteurs locaux)
  // est l'organe voué — éviter le rappel de faits textuels.
  if (/^(?:video|image|audio)$/i.test(signaux.tache)) {
    eviter("construction", "tâche multimodale : pilotage multimodal voué");
    eviter("corpusPrioritaire", "tâche multimodale : rappel de faits textuels hors sujet");
    eviter("compartiments", "tâche multimodale : aucun calcul demandé");
  }

  return { signaux, routes, traces: [] };
}

/**
 * EXÉCUTE le plan : parcours ordonné, organes non autorisés = « évité »
 * (jamais appelés), erreurs isolées par organe, arrêt au premier succès.
 * Les organes sont fournis par le moteur — zéro dépendance circulaire.
 */
export async function executerRoutes<T>(
  contexte: ContexteCognitif,
  organes: Partial<Record<NomOrgane, () => Promise<T | null> | T | null>>,
): Promise<{ resultat: T | null; organeGagnant: NomOrgane | null }> {
  for (const route of contexte.routes) {
    // TRAÇABILITÉ D'ABORD : un organe évité par le PLAN est tracé même s'il
    // n'est pas câblé dans cette variante du moteur (l'évitement est une
    // décision du plan, pas une propriété du câblage).
    if (!route.autorise) {
      contexte.traces.push({ organe: route.organe, statut: "evite", ms: 0, detail: route.raison });
      continue;
    }
    const executer = organes[route.organe];
    if (!executer) continue; // organe autorisé mais non câblé (variante) — sans trace
    
    const debut = performance.now();
    let resultat: T | null = null;
    try {
      resultat = await executer();
    } catch (erreur) {
      contexte.traces.push({
        organe: route.organe,
        statut: "echec",
        ms: Math.round((performance.now() - debut) * 100) / 100,
        detail: erreur instanceof Error ? erreur.message : String(erreur),
      });
      continue; // GESTION D'ERREUR : un organe en échec ne tue pas la cascade
    }
    const ms = Math.round((performance.now() - debut) * 100) / 100;
    if (resultat !== null && resultat !== undefined) {
      contexte.traces.push({ organe: route.organe, statut: "succes", ms });
      return { resultat, organeGagnant: route.organe };
    }
    contexte.traces.push({ organe: route.organe, statut: "succes-null", ms });
  }
  return { resultat: null, organeGagnant: null };
}

/** Résumé compact pour la télémétrie `raw.orchestration`. */
export function resumeOrchestration(contexte: ContexteCognitif, organeGagnant: NomOrgane | null): Record<string, unknown> {
  const evites = contexte.traces.filter((t) => t.statut === "evite").map((t) => t.organe);
  return {
    signaux: contexte.signaux,
    organesEvites: evites,
    organeGagnant,
    traces: contexte.traces,
    msOrganes: Math.round(contexte.traces.reduce((a, t) => a + t.ms, 0) * 100) / 100,
  };
}
