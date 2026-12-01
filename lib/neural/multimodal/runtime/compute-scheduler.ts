/**
 * GEN3 RUNTIME — SCHEDULER DE CALCUL HYBRIDE (plan §5, Phase 1 P0).
 *
 * CPU + WebGPU + GPU cloud sont des RESSOURCES DE CALCUL, pas des
 * intelligences externes : le scheduler exécute les MODÈLES GEN3 sur la
 * ressource adaptée. Décision pilotée par NECE (coût des tâches) :
 *  - détection des capacités (cœurs, mémoire, WebGPU, GPU cloud) ;
 *  - estimation du coût d'une génération ;
 *  - trois profils : LIGHT / STANDARD / DEEP ;
 *  - escalade automatique si la ressource choisie échoue.
 *
 * Le noyau de décision est PUR (testable sans navigateur) ; la sonde
 * matérielle est un adaptateur injectable.
 */

import type { NiveauQualite, RessourceCalcul } from "./generation-contracts";

export type ProfilCalcul = "LIGHT" | "STANDARD" | "DEEP";

export interface Capacites {
  readonly coeursCpu: number;
  /** Mémoire disponible en Mo. */
  readonly memoireMo: number;
  readonly webgpuDisponible: boolean;
  /** GPU cloud configuré (workers Python/PyTorch dédiés, plan §5). */
  readonly gpuCloudDisponible: boolean;
}

/** Coûts normalisés d'une opération par ressource (1 = optimal local). */
const COUTS_PAR_RESSOURCE: Record<"cpu" | "webgpu" | "cloud_gpu", Record<string, number>> = {
  cpu: { tokenisation: 1, memoire: 1, texte_court: 2, image: 12, audio: 8, video: 40, entrainement: 60 },
  webgpu: { tokenisation: 4, memoire: 2, texte_court: 1.2, image: 5, audio: 4, video: 18, entrainement: 30 },
  cloud_gpu: { tokenisation: 9, memoire: 7, texte_court: 5, image: 1.5, audio: 2, video: 1, entrainement: 1 },
};

export type TacheGenerative = keyof typeof COUTS_PAR_RESSOURCE.cpu;

export interface DecisionCalcul {
  readonly ressource: Exclude<RessourceCalcul, "auto">;
  readonly profil: ProfilCalcul;
  readonly cout: number;
  /** Raison traçable de la décision (audit NECE). */
  readonly raison: string;
}

/** Capacités par défaut honnêtes (Node : pas de WebGPU natif). */
export function capacitesParDefaut(): Capacites {
  return {
    coeursCpu: typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2,
    memoireMo: 4096,
    webgpuDisponible: false,
    gpuCloudDisponible: Boolean(process.env.GEN3_GPU_CLOUD_URL?.trim()),
  };
}

/** Profil selon les capacités et la qualité demandée (plan §5.1). */
export function choisirProfil(capacites: Capacites, qualite: NiveauQualite): ProfilCalcul {
  if (qualite === "maximum" && capacites.gpuCloudDisponible) return "DEEP";
  if (qualite === "maximum") return "STANDARD"; // dégradé honnête : pas de cloud → hybride
  if (capacites.memoireMo < 2048 || capacites.coeursCpu <= 2) return "LIGHT";
  if (capacites.webgpuDisponible || capacites.gpuCloudDisponible) return "STANDARD";
  return capacites.memoireMo >= 4096 ? "STANDARD" : "LIGHT";
}

/**
 * Décision de placement — noyau PUR :
 * demande explicite > profil (DEEP → cloud si dispo) > coût minimal.
 */
export function deciderCalcul(params: {
  tache: TacheGenerative;
  qualite: NiveauQualite;
  demande: RessourceCalcul;
  capacites: Capacites;
}): DecisionCalcul {
  const profil = choisirProfil(params.capacites, params.qualite);
  if (params.demande !== "auto") {
    const dispo =
      (params.demande === "webgpu" && params.capacites.webgpuDisponible) ||
      (params.demande === "cloud_gpu" && params.capacites.gpuCloudDisponible) ||
      params.demande === "cpu";
    if (!dispo) {
      return { ressource: "cpu", profil, cout: COUTS_PAR_RESSOURCE.cpu[params.tache], raison: `${params.demande} demandé mais indisponible → repli CPU (fallback WASM/CPU, plan §5)` };
    }
    return { ressource: params.demande, profil, cout: COUTS_PAR_RESSOURCE[params.demande][params.tache], raison: "demande explicite honoree" };
  }
  // AUTO : DEEP préfère le cloud pour les tâches lourdes, sinon coût minimal
  // parmi les ressources DISPONIBLES (le coût par tâche décide — plan §5.1).
  const tachesLourdes = new Set<TacheGenerative>(["image", "video", "entrainement"]);
  if (profil === "DEEP" && params.capacites.gpuCloudDisponible && tachesLourdes.has(params.tache)) {
    return { ressource: "cloud_gpu", profil, cout: COUTS_PAR_RESSOURCE.cloud_gpu[params.tache], raison: "profil DEEP + tâche lourde → GPU cloud" };
  }
  const candidats: Array<Exclude<RessourceCalcul, "auto">> = ["cpu", "webgpu", "cloud_gpu"];
  let meilleure: DecisionCalcul | null = null;
  for (const ressource of candidats) {
    const dispo =
      ressource === "cpu" ||
      (ressource === "webgpu" && params.capacites.webgpuDisponible) ||
      (ressource === "cloud_gpu" && params.capacites.gpuCloudDisponible);
    if (!dispo) continue;
    const cout = COUTS_PAR_RESSOURCE[ressource][params.tache];
    if (!meilleure || cout < meilleure.cout) {
      meilleure = { ressource, profil, cout, raison: `coût minimal ${cout} pour « ${params.tache} »` };
    }
  }
  return meilleure ?? { ressource: "cpu", profil, cout: COUTS_PAR_RESSOURCE.cpu[params.tache], raison: "aucune accélération disponible → CPU" };
}

/**
 * ESCALADE (plan §5 : déplacer la tâche si nécessaire) : après N échecs
 * sur une ressource, remonter vers la suivante.
 */
export function escalader(ressource: Exclude<RessourceCalcul, "auto">, capacites: Capacites): { ressource: Exclude<RessourceCalcul, "auto">; raison: string } | null {
  const chain: Array<Exclude<RessourceCalcul, "auto">> = ["webgpu", "cloud_gpu"];
  const index = chain.indexOf(ressource);
  for (let i = index + 1; i < chain.length; i++) {
    const suivante = chain[i];
    const dispo = suivante === "cloud_gpu" ? capacites.gpuCloudDisponible : capacites.webgpuDisponible;
    if (dispo) return { ressource: suivante, raison: `escalade ${ressource} → ${suivante} après échecs` };
  }
  return null;
}
