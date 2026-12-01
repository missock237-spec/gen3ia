import "server-only";

/**
 * GEN3 RUNTIME — MULTIMODAL NEURAL RUNTIME (plan §2.2, Phase 1 P0).
 *
 * Le point d'entrée commun des quatre générateurs : le cerveau (GUNCA)
 * émet une GenerationRequest, le runtime :
 *  1. décide du calcul via le scheduler NECE (CPU/WebGPU/cloud) ;
 *  2. exécute le générateur GEN3-NATIF de la modalité ;
 *  3. en cas d'échec : escalade puis repli STRUCTUREL (moteurs legacy
 *     conservés, provenance « secours-structurel » — plan §1) ;
 *  4. renvoie un GenerationResult avec métriques MESURÉES.
 *
 * Aucun appel obligatoire à un générateur IA externe (§10).
 */

import { logger } from "@/lib/observability/logger";
import type {
  GenerationRequest,
  GenerationResult,
  GenerateurMultimodal,
  Modalite,
} from "./generation-contracts";
import { capacitesParDefaut, deciderCalcul, escalader, type Capacites } from "./compute-scheduler";

export interface OptionsRuntime {
  /** Capacités injectées (tests) — sinon détection honnête. */
  readonly capacites?: Capacites;
  /** Catalogue des générateurs (priorité aux GEN3 natifs « prêts »). */
  readonly generateurs: readonly GenerateurMultimodal[];
  /** Repli structurel par modalité (moteurs legacy). */
  readonly replis: Partial<Record<Modalite, (requete: GenerationRequest) => Promise<GenerationResult>>>;
}

const ECHEC_AVANT_ESCALADE = 2;

export class GenerationRuntime {
  private readonly echecs = new Map<string, number>();

  constructor(private readonly options: OptionsRuntime) {}

  private generateurPour(modality: Modalite, qualite: string): GenerateurMultimodal | null {
    const candidats = this.options.generateurs.filter((g) => g.modality === modality);
    // Priorité : natif prêt ; sinon natif non prêt sera évité (repli structurel).
    const pret = candidats.find((g) => g.pret);
    if (pret) return pret;
    return null;
  }

  /**
   * Exécute une génération complète. N'échoue QUE si aucun chemin
   * (natif + repli) n'est disponible.
   */
  async executer(requete: GenerationRequest): Promise<GenerationResult> {
    const debut = Date.now();
    const capacites = this.options.capacites ?? capacitesParDefaut();
    const tache = requete.modality === "text" ? "texte_court" : requete.modality === "image" ? "image" : requete.modality === "audio" ? "audio" : "video";
    let decision = deciderCalcul({ tache, qualite: requete.quality, demande: requete.compute, capacites });

    let tentatives = 0;
    let dernierErreur: string | null = null;
    while (tentatives <= 1) {
      const generateur = this.generateurPour(requete.modality, requete.quality);
      const cle = `${requete.modality}:${decision.ressource}`;
      if (generateur?.pret) {
        try {
          const resultat = await generateur.generer(requete);
          this.echecs.set(cle, 0);
          logger.info({ event: "gen3-runtime-ok", modality: requete.modality, ressource: decision.ressource, dureeMs: Date.now() - debut });
          return resultat;
        } catch (err) {
          dernierErreur = String(err);
          const echecs = (this.echecs.get(cle) ?? 0) + 1;
          this.echecs.set(cle, echecs);
          // ESCALADE après échecs répétés (plan §5).
          if (echecs >= ECHEC_AVANT_ESCALADE) {
            const cible = escalader(decision.ressource, capacites);
            if (cible && cible.ressource !== decision.ressource) {
              decision = { ...deciderCalcul({ tache, qualite: requete.quality, demande: "auto", capacites }), ressource: cible.ressource, raison: cible.raison };
              tentatives += 1;
              continue;
            }
          }
        }
      }
      break;
    }

    // Repli STRUCTUREL (plan §1 : moteurs conservés pendant la transition).
    const repli = this.options.replis[requete.modality];
    if (repli) {
      const resultat = await repli(requete);
      logger.warn({ event: "gen3-runtime-repli", modality: requete.modality, raison: dernierErreur ?? "natif non prêt" });
      return {
        ...resultat,
        provenance: resultat.provenance || "secours-structurel",
        durationMs: Date.now() - debut,
      };
    }
    throw new Error(`aucun chemin de génération pour « ${requete.modality} » (${dernierErreur ?? "natif non prêt, aucun repli"})`);
  }
}
