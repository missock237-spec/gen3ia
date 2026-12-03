import "server-only";

/**
 * GEN3IA — FABRIQUE DE SOUS-AGENTS (tâches longues et générations complexes).
 *
 * Demande propriétaire : « gen3 doit pouvoir créer des SOUS-AGENTS IA qui
 * l'aident pour des tâches longues et des générations multimodales longues
 * ou complexes ». Constat d'audit : le dépôt n'a qu'un wrapper vidéo borné
 * (lib/video/sub-agents.ts) et un essaim orienté OS (lib/essaim-agents/) —
 * il manque la PIÈCE CENTRALE : décomposer une mission longue en tâches
 * dépendantes, puis exécuter chaque tâche par un sous-agent spécialisé en
 * VAGUES PARALLÈLES bornées, avec checkpoints honnêtes.
 *
 * Contrats (hérités des règles d'or du dépôt) :
 *  - AUCUNE écriture Firestore depuis ce module : l'appelant consolide SON
 *    checkpoint (règle Task 106-fix) ;
 *  - un sous-agent en échec n'interrompt JAMAIS la vague (échec isolé) ;
 *  - une tâche dont une dépendance a échoué est REPORTÉE (cascade honnête,
 *    jamais un faux succès) ;
 *  - budget temps honoré via deadlineMs (deadline serverless) ;
 *  - journalisation sommaire : une ligne par vague, pas par tâche.
 */

/** Types de sous-agents spécialisés (les métiers d'une mission multimodale). */
export type TypeSousAgent =
  | "analyse"
  | "recherche"
  | "generation_image"
  | "generation_audio"
  | "generation_video"
  | "transcription"
  | "assemblage"
  | "qc";

/** Libellés français pour la journalisation honnête. */
const LIBELLES: Record<TypeSousAgent, string> = {
  analyse: "sous-agent d'analyse",
  recherche: "sous-agent de recherche",
  generation_image: "sous-agent de génération d'images",
  generation_audio: "sous-agent de génération audio/voix",
  generation_video: "sous-agent de génération vidéo",
  transcription: "sous-agent de transcription",
  assemblage: "sous-agent d'assemblage",
  qc: "sous-agent de contrôle qualité",
};

/** Tâche d'un plan de sous-agents (graphe de dépendances plat). */
export interface TacheSousAgent {
  readonly id: string;
  readonly titre: string;
  readonly type: TypeSousAgent;
  /** IDs des tâches à réussir AVANT celle-ci. */
  readonly dependances: readonly string[];
  /** Charge utile libre (prompt, scènes, chemins d'assets…). */
  readonly charge?: Readonly<Record<string, unknown>>;
}

/** Plan complet : mission + tâches + vagues topologiques (ordre d'exécution). */
export interface PlanSousAgents {
  readonly mission: string;
  readonly taches: readonly TacheSousAgent[];
  /** Niveaux topologiques : la vague i ne démarre qu'après la vague i-1. */
  readonly vagues: ReadonlyArray<readonly string[]>;
}

/** Indices de mission → tâches (heuristique FR/EN, transparente). */
const MOTIFS: Array<{ type: TypeSousAgent; motif: RegExp }> = [
  { type: "generation_video", motif: /(vid[eé]o|video|clip|film|animation)/u },
  { type: "generation_audio", motif: /(audio|voix|narration|musique|son|speech)/u },
  { type: "generation_image", motif: /(image|illustration|affiche|visuel|photo|sc[eè]ne)/u },
  { type: "transcription", motif: /(transcription|sous[- ]titres|stt|asr)/u },
  { type: "recherche", motif: /(recherche|document|sources|web|documentation)/u },
];

/**
 * Décompose une mission longue en tâches dépendantes. DÉTERMINISTE :
 * même mission → même plan. La chaîne standard multimodale est :
 * analyse → (recherche?) → générations (parallèles) → transcription →
 * assemblage → qc. Les types non mentionnés par la mission ne sont PAS
 * planifiés (honnêteté : pas de tâches décoratives).
 */
export function decomposerMission(mission: string): PlanSousAgents {
  const bas = mission.toLowerCase();
  const veut = (type: TypeSousAgent): boolean =>
    MOTIFS.some((m) => m.type === type && m.motif.test(bas));

  const taches: TacheSousAgent[] = [];
  taches.push({ id: "analyse", titre: "Analyser la mission et fixer le cahier des charges", type: "analyse", dependances: [] });

  if (veut("recherche")) {
    taches.push({ id: "recherche", titre: "Rassembler les sources et références", type: "recherche", dependances: ["analyse"] });
  }

  const racine = veut("recherche") ? "recherche" : "analyse";
  const generations: string[] = [];
  if (veut("generation_image")) {
    taches.push({ id: "generation_image", titre: "Générer les visuels de scènes (photoréalisme)", type: "generation_image", dependances: [racine] });
    generations.push("generation_image");
  }
  if (veut("generation_audio")) {
    taches.push({ id: "generation_audio", titre: "Générer la voix adaptative et la piste audio", type: "generation_audio", dependances: [racine] });
    generations.push("generation_audio");
  }
  if (veut("transcription") && veut("generation_audio")) {
    taches.push({ id: "transcription", titre: "Transcrire et dater la narration (sous-titres)", type: "transcription", dependances: ["generation_audio"] });
  }

  const veutVideo = veut("generation_video");
  if (veutVideo) {
    // La vidéo dépend des visuels ET de l'audio quand ils existent.
    const deps = generations.length > 0 ? generations : [racine];
    taches.push({ id: "generation_video", titre: "Générer les scènes vidéo (cohérence + lip-sync)", type: "generation_video", dependances: deps });
    const depsAssemblage = ["generation_video", ...(veut("transcription") && veut("generation_audio") ? ["transcription"] : [])];
    taches.push({ id: "assemblage", titre: "Assembler les scènes et exporter les formats dérivés", type: "assemblage", dependances: depsAssemblage });
  } else if (generations.length > 1) {
    taches.push({ id: "assemblage", titre: "Assembler les livrables générés", type: "assemblage", dependances: [...generations] });
  }

  const dernier = taches[taches.length - 1]?.id ?? racine;
  taches.push({ id: "qc", titre: "Contrôle qualité et rapport final", type: "qc", dependances: [dernier] });

  return { mission, taches, vagues: niveauxTopologiques(taches) };
}

/** Niveaux topologiques (Kahn par niveaux) — détection de cycle honnête. */
export function niveauxTopologiques(taches: readonly TacheSousAgent[]): ReadonlyArray<readonly string[]> {
  const connus = new Set(taches.map((t) => t.id));
  const restants = new Map(taches.map((t) => [t.id, new Set(t.dependances.filter((d) => connus.has(d)))] as const));
  const vagues: string[][] = [];
  const fait = new Set<string>();
  while (restants.size > 0 && vagues.length < 24) {
    const vague: string[] = [];
    for (const [id, deps] of restants) {
      let prets = true;
      for (const d of deps) {
        if (!fait.has(d)) {
          prets = false;
          break;
        }
      }
      if (prets) vague.push(id);
    }
    if (vague.length === 0) break; // cycle → stop honnête
    vague.sort((a, b) => a.localeCompare(b));
    vagues.push(vague);
    for (const id of vague) {
      fait.add(id);
      restants.delete(id);
    }
  }
  if (restants.size > 0) vagues.push([...restants.keys()].sort((a, b) => a.localeCompare(b)));
  return vagues;
}

/** Résultat individuel d'un sous-agent (honnête, durée incluse). */
export interface ResultatTache {
  readonly statut: "fulfilled" | "rejected" | "skipped";
  readonly valeur?: unknown;
  readonly raison?: string;
  readonly dureeMs: number;
}

/** Rapport d'exécution complet du plan (télémétrie honnête). */
export interface ResultatSousAgents {
  readonly statut: "complete" | "partiel" | "echec";
  readonly resultats: Readonly<Record<string, ResultatTache>>;
  readonly telemetrie: {
    readonly nbTaches: number;
    readonly nbReussies: number;
    readonly nbEchecs: number;
    readonly nbReportees: number;
    readonly dureeMs: number;
    readonly nbVagues: number;
  };
}

/** Exécutants : un worker par type de sous-agent (injecté par l'appelant). */
export type Executants = Partial<
  Record<TypeSousAgent, (tache: TacheSousAgent, contexte: ExecContexteSousAgents) => Promise<unknown>>
>;

export interface ExecContexteSousAgents {
  readonly mission: string;
  /** Résultats des dépendances déjà réussies (id → valeur). */
  readonly dependances: Readonly<Record<string, unknown>>;
}

export interface OptionsExecutionSousAgents {
  /** Sous-agents simultanés max par vague (défaut 3 — RAM VPS 2 Go). */
  readonly concurrence?: number;
  /** Budget temps total en ms (défaut illimité). */
  readonly deadlineMs?: number;
  /** Journal sommaire (une ligne par vague). */
  readonly log?: (message: string) => void | Promise<void>;
}

/**
 * Exécute un plan : chaque vague en parallèle bornée, cascades honnêtes,
 * checkpoint laissé à l'appelant (aucune écriture Firestore ici).
 */
export async function executerPlanSousAgents(
  plan: PlanSousAgents,
  executants: Executants,
  options: OptionsExecutionSousAgents = {},
): Promise<ResultatSousAgents> {
  const concurrence = Math.max(1, Math.min(options.concurrence ?? 3, 12));
  const debut = Date.now();
  const limite = options.deadlineMs ? debut + options.deadlineMs : Number.POSITIVE_INFINITY;
  const resultats: Record<string, ResultatTache> = {};
  const valeurs: Record<string, unknown> = {};

  for (let i = 0; i < plan.vagues.length; i++) {
    const vague = plan.vagues[i]!;
    const tachesVague = vague
      .map((id) => plan.taches.find((t) => t.id === id))
      .filter((t): t is TacheSousAgent => Boolean(t))
      .filter((t) => resultats[t.id] === undefined);

    // Cascade : dépendance en échec/report → tâche reportée sans worker.
    const jouables: TacheSousAgent[] = [];
    for (const tache of tachesVague) {
      const depBloquee = tache.dependances.some((d) => {
        const r = resultats[d];
        return r && r.statut !== "fulfilled";
      });
      if (depBloquee) {
        resultats[tache.id] = { statut: "skipped", raison: "dépendance non remplie", dureeMs: 0 };
      } else {
        jouables.push(tache);
      }
    }
    if (jouables.length === 0) continue;

    // Vague parallèle bornée (pool maison, cf. video/concurrency).
    let curseur = 0;
    const worker = async (): Promise<void> => {
      while (curseur < jouables.length) {
        const index = curseur;
        curseur += 1;
        const tache = jouables[index]!;
        if (Date.now() > limite) {
          resultats[tache.id] = { statut: "skipped", raison: "budget temps épuisé", dureeMs: 0 };
          continue;
        }
        const executant = executants[tache.type];
        const t0 = Date.now();
        if (!executant) {
          resultats[tache.id] = { statut: "rejected", raison: `aucun exécutant pour ${tache.type}`, dureeMs: 0 };
          continue;
        }
        const dependances: Record<string, unknown> = {};
        for (const d of tache.dependances) {
          if (valeurs[d] !== undefined) dependances[d] = valeurs[d];
        }
        try {
          const valeur = await executant(tache, { mission: plan.mission, dependances });
          valeurs[tache.id] = valeur;
          resultats[tache.id] = { statut: "fulfilled", valeur, dureeMs: Date.now() - t0 };
        } catch (raison) {
          resultats[tache.id] = {
            statut: "rejected",
            raison: raison instanceof Error ? raison.message : String(raison),
            dureeMs: Date.now() - t0,
          };
        }
      }
    };
    const workers: Promise<void>[] = [];
    for (let w = 0; w < Math.min(concurrence, jouables.length); w++) workers.push(worker());
    await Promise.all(workers);

    const reussiesVague = jouables.filter((t) => resultats[t.id]?.statut === "fulfilled").length;
    if (options.log) {
      await options.log(
        `Vague ${i + 1}/${plan.vagues.length} : ${reussiesVague}/${jouables.length} sous-agent(s) terminé(s) — ${jouables.map((t) => `${LIBELLES[t.type]} (${t.id})`).join(", ")}`,
      );
    }
  }

  const tous = Object.values(resultats);
  const reussies = tous.filter((r) => r.statut === "fulfilled").length;
  const echecs = tous.filter((r) => r.statut === "rejected").length;
  const reportees = tous.filter((r) => r.statut === "skipped").length;
  const statut: ResultatSousAgents["statut"] =
    reussies === plan.taches.length ? "complete" : reussies === 0 ? "echec" : "partiel";
  return {
    statut,
    resultats,
    telemetrie: {
      nbTaches: plan.taches.length,
      nbReussies: reussies,
      nbEchecs: echecs,
      nbReportees: reportees,
      dureeMs: Date.now() - debut,
      nbVagues: plan.vagues.length,
    },
  };
}

/**
 * Vrai si la mission mérite des sous-agents (au-delà d'une action simple) :
 * longueur significative OU plusieurs livrables multimodaux OU complexité
 * explicite. Les petites demandes restent single-thread (zéro overhead).
 */
export function missionMeriteSousAgents(mission: string, seuilCaracteres = 160): boolean {
  const bas = mission.toLowerCase();
  const multimodaux = MOTIFS.filter((m) => m.motif.test(bas)).length;
  if (multimodaux >= 2) return true;
  if (/(complexe|complet|longue|long|int[eé]gral|toute la)/u.test(bas)) return true;
  return mission.length >= seuilCaracteres;
}
