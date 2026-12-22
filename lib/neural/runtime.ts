import "server-only";

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createRng } from "./core/rng";
import { ReseauNeuronalGen3 } from "./core/network";
import { chargerDecodeurDistille, OmniFlowRuntime } from "./omniflow/runtime";
import { Synapse } from "./core/synapse";
import { EspaceFiltreResonant } from "./core/resonant-space";
import { GenerateurAutoOscillation } from "./core/auto-oscillation";
import { NoyauCentralGen3 } from "./core/central-core";
import {
  POOL_UTILISATEUR_IN,
  POOL_INTENTION_GENERALE,
  CANAL_UTILISATEUR_IN,
  CANAL_INTENTION_GENERALE,
  TAILLE_RESEAU_GEN3,
  ZONE_DOMAINES,
  SEUIL_POOL_DOMAINE,
} from "./core/types";
import { SystemeExploitationOutils } from "./effectors/tool-os";
import { MoteurSelectionCompetencesOutils } from "./effectors/skills-engine";
import { EffecteurGenerationAudio } from "./effectors/audio";
import type { GenerateurLocalMedia } from "./effectors/audio";
import { EffecteurGenerationVisuelle } from "./effectors/visual";
import { InterfaceVocaleTelephonique } from "./effectors/voice-phone";
// PONT MÉDIA (plan multimodal ondes) — organe de génération photoréaliste
// (SDXL / F5-TTS·Kokoro / LTX-Video) via le pont GPU auto-hébergé : module
// pur, configuration injectée depuis l'environnement (MEDIA_BRIDGE_URL/KEY).
import { EffecteurMediaBridge } from "./effectors/media-bridge";
import type { ConfigPontMedia } from "./effectors/media-bridge";
import { NeuralEngine } from "./engine";
// GARANTIE DE RÉPONSE : l'injecteur réel de recherche web (outil web.search
// de la plateforme — cascade provider cléé → DuckDuckGo → Wikipédia), câblé
// au moteur pour la réponse automatique en cas de savoir insuffisant.
import { searchWeb } from "@/lib/tools/web/search";
import type { ResultatRechercheWeb } from "./recherche-web-pont";
// it.114 — COMPARTIMENTS CALCULABLES : assemblage des quatre organes du
// cerveau (math, sciences, code, raisonnement) + passerelle IA utilisateurs.
import { creerCompartimentsGen3 } from "./compartiments/compartiments";
import type { CompartimentsGen3 } from "./compartiments/compartiments";
import {
  loadBrainState,
  deleteBrainState,
} from "./training/persistence";
import type { TrainingReport } from "./training/trainer";
import { CortexLangagierGen3 } from "./generation/language";
import type { EtatLangage } from "./generation/language";
import { CORPUS_GEN3 } from "./generation/corpus";
import { CORPUS_CODE_WEB_SOURCES_REELLES } from "./generation/corpus-code-web-it151";
import { CORPUS_IMAGE_AUDIO_OPEN_SOURCE } from "./generation/corpus-image-audio-it152";
import { CORPUS_MULTIDOMAINE_IT153 } from "./generation/corpus-multidomaine-it153";
import { CORPUS_ML_EXTERNES_IT154 } from "./generation/corpus-ml-externes-it154";
import { CORPUS_DATASETS_IMAGES_IT155 } from "./generation/corpus-datasets-images-it155";
import { CORPUS_VIE_QUOTIDIENNE } from "./generation/corpus-vie-quotidienne";
import { CORPUS_VISION } from "./generation/corpus-vision";
import { chargerPairesCollecte } from "./generation/chargeur-corpus-collecte";
import { resoudreCompositionnel as resoudreCompositionnelSolveur } from "./solveurs/repondeur-compositionnel";
// CORPUS DE QUESTIONS DE LA VOCATION (it.66) : les questions du cadre
// d'apprentissage (19 domaines de la charte) sont apprises par le cortex
// à CHAQUE démarrage — le SNN connaît les questions de son cadre.
import { CORPUS_QUESTIONS_VOCATION } from "../gen3/corpus-questions";
// ABRÉVIATIONS FR/EN : ingestion cortex one-shot au démarrage (demande
// utilisateur « entraîne gen3 à comprendre les abréviations ») — idempotent
// via marqueur var/neural, jamais bloquant.
import { ingérerAbréviationsDansCortex } from "./abbreviations";
// CONNAISSANCES PROFESSIONNELLES v5 (Job 478451) : ingestion cortex des
// datasets réels HF/Kaggle + corpus calculés (couleurs, math GSM8K, sciences
// ARC, raisonnement, vision CIFAR-10, parole LibriSpeech, texte). Idempotent,
// fire-and-forget — même contrat que l'ingestion des abréviations.
import { ingérerConnaissancesPro } from "./connaissances-pro";
import {
  exporterRegistreTokens,
  importerRegistreTokens,
  reinitialiserRegistreTokens,
} from "./encoding/text-encoder";
import { capturerSnapshot } from "./generation/snapshot";
import { genererVisuelNeural, visuelVersDataUri } from "./generation/visual-engine";
import { genererAudioNeural, audioVersDataUri } from "./generation/audio-engine";
import { GestionnaireOndesUnifie } from "./fusion/gestionnaire-ondes";
import { MemoirePermanente } from "./fusion/memoire-permanente";
import { CentralSupervisor, HippocampusMemory } from "./memory/hippocampus";
import { MoteurEvolutionGen3 } from "./evolution";
import { piloterPlateforme } from "./pilotage/gen3ia";
// STUDIO D'ENTRAÎNEMENT — MÉMOIRE DE DOMAINE PAR UTILISATEUR : câblée au
// moteur pour que l'IA entraînée par un utilisateur réponde depuis SA
// connaissance ingérée (consultation à chaque tour, cache process 60 s,
// dégradation honnête en « pas de mémoire » si le stockage est indisponible).
import { consulterMemoireUtilisateur } from "@/lib/studio/memoire-utilisateur";
import {
  enregistrerPoolsDomaines,
} from "./training/trainer";
import { CortexColumnnaire, CORTEX_CONFIG_DEFAUTS } from "./core/v2/cortex-columnnaire";
// it.73 — SOBRIÉTÉ ÉNERGÉTIQUE : profil d'énergie (eco/telephone → horloges
// u32 compactes sur le cortex de production, −8 Mo résidents à 2^20).
// it.74 — canal VERSIONNÉ : profilEnergieActif() honore aussi le fichier
// committé assets/config/profil-energie-production.json (env > fichier >
// plein) — l'activation éco du VPS arrive par le canal PULL standard.
import { profilEnergieActif } from "./core/v2/profil-production";
import { ChampCorticalGen3, TAILLE_CHAMP } from "./core/v2/champ-cortical";
import { EffecteurCortexV2 } from "./core/v2/effecteur-cortex";
import { CoucheOndesNeuronales } from "./core/couche-rpia";
import {
  ecrireArtefactV2,
  lireArtefactV2,
  supprimerArtefactV2,
} from "./core/v2/persistance-v2";

/**
 * RUNTIME NEURONAL — singleton caché sur globalThis (résiste au HMR de
 * Next.js dev : le cerveau n'est PAS reconstruit à chaque rechargement de
 * module).
 *
 * Assemblage complet du système Gen3 :
 *  - réseau seedé (42 par défaut), espace résonant, générateur de veille ;
 *  - corps sémantique : Tool OS, moteur de compétences, effecteurs audio /
 *    visuel / vidéo / vocal-téléphonique / pont média, tous enregistrés au noyau —
 *    les effecteurs média exécutent les MOTEURS LOCAUX RÉELS
 *    (lib/neural/generation/ — SVG, WAV, SVG animé calculés depuis
 *    l'état APPRIS du cerveau, aucune IA externe) ;
 *  - hippocampe (mémoire court terme) + superviseur central (boucle
 *    cognitive Capteurs → Hippocampe → Cortex → Action → Mémoire),
 *    portage du système de l'utilisateur (Inportateur.pdf) ;
 *  - pools d'entrée « utilisateur_in » et de sortie « INTENTION_GENERALE » ;
 *  - VRAIS outils fonctionnels dans le Tool OS (etat_reseau,
 *    lister_competences, rapport_sante, generer_visuel_neural,
 *    generer_signal_audio, generer_animation) — données réelles ;
 *  - au démarrage : tentative de chargement du cerveau persisté
 *    (var/neural/brain-v1.json) → importState si présent.
 */

/** Runtime complet du système neuronal (composants câblés). */
export interface NeuralRuntime {
  /** Le cerveau (réseau de neurones seedé/chargé). */
  reseau: ReseauNeuronalGen3;
  /** Espace d'entrée-sortie résonant (canaux ↔ pools). */
  espace: EspaceFiltreResonant;
  /** Générateur d'auto-oscillation (veille / rêve). */
  veille: GenerateurAutoOscillation;
  /** Tool OS (registre d'outils + sandbox). */
  toolOs: SystemeExploitationOutils;
  /** Moteur de sélection de compétences (catalogue réel). */
  moteurCompetences: MoteurSelectionCompetencesOutils;
  /** Effecteur audio (moteur local réel — synthèse WAV). */
  effecteurAudio: EffecteurGenerationAudio;
  /** Effecteur visuel (moteur local réel — composition SVG). */
  effecteurVisuel: EffecteurGenerationVisuelle;
  /** Interface vocale & téléphonique (moteurs externes déconnectés — honnête). */
  interfaceVocale: InterfaceVocaleTelephonique;
  /**
   * EFFECTEUR PONT MÉDIA — organe de génération photoréaliste (SDXL /
   * F5-TTS·Kokoro / LTX-Video) branché au pont GPU auto-hébergé
   * (training/gen3-media-pack/bridge). Honnête : PONT_NON_CONFIGURE tant
   * que MEDIA_BRIDGE_URL + MEDIA_BRIDGE_API_KEY sont absents du runtime —
   * jamais de faux média, jamais d'IA externe.
   */
  effecteurPontMedia: EffecteurMediaBridge;
  /** Noyau central (orchestration des cycles + horloge virtuelle `time`). */
  noyau: NoyauCentralGen3;
  /** Moteur adapté au contrat IA du projet (generate/generateStream). */
  engine: NeuralEngine;
  /** OMNIFLOWRUNTIME — pré-cortex SNN + décodeurs spécialisés sous feature
   *  flags GEN3_OMNIFLOW_* (plan 2026-11) ; fallback legacy sûr par défaut. */
  omniflow: OmniFlowRuntime;
  /** Hippocampe — mémoire de travail à court terme (fenêtre de discussion). */
  hippocampe: HippocampusMemory;
  /** Superviseur central — boucle cognitive complète. */
  superviseur: CentralSupervisor;
  /**
   * Cortex langagier — noyau de génération de langage (corpus appris +
   * paires personnalisées du Studio d'entraînement + plasticité d'usage).
   */
  cortex: CortexLangagierGen3;
  /** RÉPONDEUR COMPOSITIONNEL (it.154) — retrieval calibré → solveurs exacts
   *  avec preuve traçable → refus honnête. Garantie anti-hallucination :
   *  aucune réponse sans provenance vérifiable. */
  resoudreCompositionnel: (question: string) => ReturnType<typeof import("./solveurs/repondeur-compositionnel").resoudreCompositionnel>;
  /** Moteur d'évolution continue (observation + consolidation autonome). */
  evolution: MoteurEvolutionGen3;
  /**
   * CORTEX V2 — étage columnnaire (262 144 colonnes) + champ cortical
   * d'un milliard de neurones adressables, branchés à chaque cycle du
   * noyau via l'effecteur dédié. Null si désactivé (GEN3_CORTEX_V2=off).
   */
  cortexV2: EffecteurCortexV2 | null;
  /**
   * COUCHE RPIA — le pont d'ondes branché au flux du chat : chaque message
   * utilisateur est mis en résonance (lib/ondes/entrainement-rpia.ts) et
   * les énergies obtenues sont injectées dans les cycles du cerveau. Un
   * nœud d'onde par neurone (taille = config.size).
   */
  coucheRPIA: CoucheOndesNeuronales;
  /**
   * it.114 — COMPARTIMENTS CALCULABLES : les quatre organes branchés au
   * cerveau (math, sciences/monde virtuel, code/terminal virtuel,
   * raisonnement) + la passerelle à IA utilisatrices + la mémoire de
   * domaines (1 Go/compartiment) — câblés au moteur de chat.
   */
  compartiments: CompartimentsGen3;
  /** Historique des rapports d'entraînement persistés (données réelles). */
  historiqueEntrainement: TrainingReport[];
  /** Date ISO de création du runtime. */
  creeLe: string;
}

/** Emplacement du singleton sur globalThis (résiste au HMR). */
const globalAvecNeural = globalThis as typeof globalThis & {
  __gen3NeuralRuntime?: NeuralRuntime;
};

/** Graine par défaut du runtime (reproductibilité). */
export const SEED_RUNTIME = 42;

/** Plafond de temps de la recherche web automatique (garantie de réponse) :
 *  le tour de chat dispose d'un budget global (CHAT_BUDGET_MS = 35 s) — au-delà
 *  de ce plafond, la recherche est abandonnée et le moteur répond avec son
 *  repli honnête (jamais de silence, jamais de tour bloqué sur le réseau). */
export const RECHERCHE_WEB_AUTO_TIMEOUT_MS = 9_000;

/** Artefact PRÉ-ENTRAÎNÉ de la couche des 18 domaines (commité). */
export const BRAIN_DOMAINES_PRETRAIN_PATH = join(
  process.cwd(),
  "assets/neural-pretrained/brain-domaines-v1.json",
);

/** État sérialisé de la couche des domaines (pré-entraînée hors prod). */
export interface EtatDomainesPretrain {
  version: number;
  genereLe: string;
  /** Synapses de la couche domaine : [sourceId, targetId, weight]. */
  synapses: Array<[number, number, number]>;
  /** Métadonnées d'entraînement (honnêteté : provenance + accuracies). */
  entrainement: {
    samples: number;
    epochs: number;
    accuracyTrain: number;
    accuracyTest: number;
    parDomaine: Record<string, number>;
  };
}

/** Chemin de l'artefact Cortex v2 de l'installation (état appris local). */
export const CORTEX_V2_PATH = join(
  process.cwd(),
  "var/neural/cortex-v2.bin",
);

/** Chemin de l'artefact PRÉ-ENTRAÎNÉ livré avec le dépôt (amorçage). */
export const CORTEX_V2_PRETRAIN_PATH = join(
  process.cwd(),
  "assets/neural-pretrained/cortex-v2.bin",
);

/**
 * Lit la configuration v2 depuis l'environnement (défauts sûrs pour un
 * VPS 2 Go) : GEN3_CORTEX_COLUMNS (262 144), GEN3_CORTEX_V2 (=off pour
 * désactiver l'étage columnnaire).
 */
export function configCortexV2DepuisEnv(): {
  actif: boolean;
  colonnes: number;
} {
  const brut = process.env.GEN3_CORTEX_V2?.trim().toLowerCase();
  const actif = brut !== "off" && brut !== "0" && brut !== "false";
  const brutColonnes = Number.parseInt(
    process.env.GEN3_CORTEX_COLUMNS ?? "",
    10,
  );
  const colonnes = Number.isFinite(brutColonnes)
    ? Math.min(4_194_304, Math.max(1024, brutColonnes))
    : CORTEX_CONFIG_DEFAUTS.colonnes;
  return { actif, colonnes };
}

/**
 * Lit la configuration du PONT MÉDIA depuis l'environnement (cf.
 * docs/entrainement/plan-multimodal-ondes.md §4) : MEDIA_BRIDGE_URL +
 * MEDIA_BRIDGE_API_KEY. Les deux variables doivent être définies
 * ENSEMBLE — sans l'une des deux, la configuration est incomplète et
 * l'effecteur déclarera honnêtement PONT_NON_CONFIGURE. La clé n'est
 * jamais loggée (honnêteté : l'URL seule suffit au diagnostic).
 */
export function configPontMediaDepuisEnv(): ConfigPontMedia {
  const url = process.env.MEDIA_BRIDGE_URL?.trim();
  const cleApi = process.env.MEDIA_BRIDGE_API_KEY?.trim();
  return {
    ...(url ? { url } : {}),
    ...(cleApi ? { cleApi } : {}),
  };
}

/**
 * Retourne le runtime neuronal complet (singleton). Le premier appel
 * construit et câble tout le système, puis tente de restaurer le cerveau
 * persisté si présent.
 */
export function getNeuralRuntime(): NeuralRuntime {
  const existant = globalAvecNeural.__gen3NeuralRuntime;
  if (existant) return existant;

  // 1. Cerveau + espace résonant + veille (RNG seedé pour le bruit de fond).
  //    v4 (it.153) : 280 neurones — la couche 100-135 porte les 18 pools de
  //    domaine ; 140-279 sont des interneurones libres (capacité 2×).
  const reseau = new ReseauNeuronalGen3({
    seed: SEED_RUNTIME,
    size: TAILLE_RESEAU_GEN3,
  });
  const espace = new EspaceFiltreResonant();
  const veille = new GenerateurAutoOscillation(
    reseau,
    0.15,
    0.15,
    createRng(SEED_RUNTIME + 1),
  );

  // 1-bis. CORTEX V2 — étage columnnaire + champ cortical (1e9 neurones).
  //    Activé par défaut ; GEN3_CORTEX_V2=off retombe sur le noyau v1 seul.
  //    it.67 — HOMEOSTASIE SYNAPTIQUE activée sur le cortex VIF : il
  //    ré-apprend ses paires QA à chaque démarrage + la boucle auto — sans
  //    homéostasie, la plasticité sature les poids vers 1.0 (anomalie
  //    it.65 §3.4). La mise à l'échelle plafonne la somme des poids
  //    sortants (ratios préservés) : le substrat reste entraînable
  //    indéfiniment. La télémétrie (metabolisme.normalisations) le mesure.
  const configV2 = configCortexV2DepuisEnv();
  let cortexV2: EffecteurCortexV2 | null = null;
  if (configV2.actif) {
    // it.73 — horloges compactes u32 quand le profil d'énergie n'est pas
    // « plein » (exact < 2^32 — les horloges du runtime sont de petits
    // compteurs de fenêtres ; les campagnes massives restent en f64).
    const cortex = new CortexColumnnaire({
      colonnes: configV2.colonnes,
      normalisationHomeostatique: true,
      horlogesCompactes: profilEnergieActif().profil !== "plein",
    });
    const champ = new ChampCorticalGen3(SEED_RUNTIME);
    cortexV2 = new EffecteurCortexV2(reseau, cortex, champ, SEED_RUNTIME + 2);
  }

  // 2. Moteurs locaux RÉELS des effecteurs média : le contenu est calculé
  //    depuis l'état APPRIS du cerveau (poids synaptiques, histogramme) —
  //    déterministe, aucune IA externe, aucun simulacre.
  const moteurVisuelLocal: GenerateurLocalMedia = (args) => {
    const prompt =
      typeof args["prompt"] === "string" && args["prompt"].length > 0
        ? args["prompt"]
        : "Fractale neuronale abstraite";
    const ratio =
      typeof args["ratio"] === "string" ? args["ratio"] : args["resolution"] ?? "1:1";
    const snapshot = capturerSnapshot(reseau, prompt);
    const rendu = genererVisuelNeural(prompt, String(ratio), snapshot);
    return {
      statut_rendu: "TERMINE",
      mime: "image/svg+xml",
      data_uri: visuelVersDataUri(rendu.svg),
      resolution: `${rendu.width}x${rendu.height}`,
      meta: rendu.meta,
      prompt,
    };
  };

  const moteurAudioLocal: GenerateurLocalMedia = (args) => {
    const prompt =
      typeof args["prompt"] === "string" && args["prompt"].length > 0
        ? args["prompt"]
        : "Signal d'harmonique pure et pulsation fluide";
    const duree =
      typeof args["duree_secondes"] === "number" ? args["duree_secondes"] : 3;
    const frequence =
      typeof args["frequence_echantillonnage"] === "number"
        ? args["frequence_echantillonnage"]
        : 22050;
    const snapshot = capturerSnapshot(reseau, prompt);
    const rendu = genererAudioNeural(prompt, duree, frequence, snapshot);
    return {
      statut_rendu: "TERMINE",
      mime: "audio/wav",
      data_uri: audioVersDataUri(rendu.wav),
      duree: rendu.dureeSecondes,
      frequence: rendu.sampleRate,
      octets: rendu.wav.length,
      meta: rendu.meta,
      prompt,
    };
  };

  // 3. Corps sémantique (chaque effecteur enregistre ses pools de sortie).
  const toolOs = new SystemeExploitationOutils(espace);
  const moteurCompetences = new MoteurSelectionCompetencesOutils(espace);
  const effecteurAudio = new EffecteurGenerationAudio(espace, toolOs, moteurAudioLocal);
  const effecteurVisuel = new EffecteurGenerationVisuelle(espace, toolOs, moteurVisuelLocal);
  const interfaceVocale = new InterfaceVocaleTelephonique(espace);

  // 3-bis. PONT MÉDIA — organe de génération photoréaliste branché au
  //    pont GPU auto-hébergé (cf. docs/entrainement/plan-multimodal-ondes.md
  //    §4). La configuration vient de l'environnement (MEDIA_BRIDGE_URL +
  //    MEDIA_BRIDGE_API_KEY) ; SANS pont, l'effecteur est câblé quand même
  //    au noyau et déclare honnêtement PONT_NON_CONFIGURE — la mécanique
  //    (gating résonance ≥ 0.80, Tool OS, métriques) reste 100 % réelle.
  const configPontMedia = configPontMediaDepuisEnv();
  const effecteurPontMedia = new EffecteurMediaBridge(espace, toolOs, configPontMedia);
  if (configPontMedia.url && configPontMedia.cleApi) {
    console.log(
      `[NEURAL] Pont média configuré : ${configPontMedia.url} (SDXL / F5-Kokoro / LTX-Video auto-hébergés).`,
    );
  } else {
    console.log(
      "[NEURAL] Pont média NON configuré — generer_media_photoreal retournera PONT_NON_CONFIGURE (honnête).",
    );
  }

  // 4. Noyau central avec tous les effecteurs enregistrés — dont le CORTEX
  //    V2 (traitement interne de chaque cycle : colonnes + champ 1e9).
  const noyau = new NoyauCentralGen3(reseau, espace, veille);
  noyau.enregistrerEffecteur(toolOs);
  noyau.enregistrerEffecteur(moteurCompetences);
  noyau.enregistrerEffecteur(effecteurAudio);
  noyau.enregistrerEffecteur(effecteurVisuel);
  noyau.enregistrerEffecteur(interfaceVocale);
  noyau.enregistrerEffecteur(effecteurPontMedia);
  if (cortexV2) noyau.enregistrerEffecteur(cortexV2);

  // 5. Pools d'entrée/sortie du runtime (les pools média sont enregistrés
  //    par leurs effecteurs respectifs — cf. constructeurs ci-dessus) +
  //    les 18 pools de DOMAINE de la couche v3 (idempotent, neurones
  //    100-135 présents dans le réseau 140).
  espace.registerInputPool(CANAL_UTILISATEUR_IN, [...POOL_UTILISATEUR_IN]);
  espace.registerOutputPool(CANAL_INTENTION_GENERALE, [...POOL_INTENTION_GENERALE]);
  enregistrerPoolsDomaines(espace);

  // 6. VRAIS outils fonctionnels du Tool OS : données réelles du réseau +
  //    génération média locale réelle (contenu complet dans la réponse).
  toolOs.enregistrerOutil(
    "etat_reseau",
    () => ({
      stats: reseau.getStats(),
      sante: { ...noyau.metriquesSante },
      horlogeVirtuelle: noyau.time,
    }),
    "Statistiques complètes du réseau neuronal (compteurs, poids, histogramme, santé).",
  );
  toolOs.enregistrerOutil(
    "lister_competences",
    () =>
      Array.from(moteurCompetences.catalogueSkills.entries()).map(
        ([nom, meta]) => ({ nom, ...meta }),
      ),
    "Catalogue des compétences cibles indexées par le moteur de compétences.",
  );
  toolOs.enregistrerOutil(
    "rapport_sante",
    () => ({ ...noyau.metriquesSante }),
    "Rapport de santé du noyau central (cycles, énergie, homéostasie, mode).",
  );
  toolOs.enregistrerOutil(
    "generer_visuel_neural",
    moteurVisuelLocal,
    "Génère une composition visuelle SVG calculée depuis l'état réel du réseau (moteur local, aucune IA externe).",
  );
  toolOs.enregistrerOutil(
    "generer_signal_audio_neural",
    moteurAudioLocal,
    "Synthétise un signal WAV calculé depuis l'histogramme réel des poids synaptiques (moteur local).",
  );

  // 8. Hippocampe + Superviseur central (boucle cognitive de l'utilisateur).
  const hippocampe = new HippocampusMemory(10);
  const superviseur = new CentralSupervisor(noyau, reseau, 5);

  // 8-bis. COUCHE RPIA — 1 nœud d'onde PAR neurone (100), graine dédiée
  //    (45 : 42 réseau, 43 veille, 44 champ v2). La restauration depuis le
  //    cerveau persisté survient à l'étape 10 (après lecture du fichier).
  const coucheRPIA = new CoucheOndesNeuronales(reseau.config.size, {
    graine: SEED_RUNTIME + 3,
  });

  // 8. Cortex langagier : corpus d'amorçage canonique (réappris à chaque
  //    démarrage, pur et déterministe) — les paires personnalisées seront
  //    restaurées à l'étape 9 depuis la persistance du cerveau.
  const cortex = new CortexLangagierGen3();
  const statsCorpus = cortex.apprendre(CORPUS_GEN3);
  // it.151 → it.153 — GRANDE ÉCHELLE DURABLE : les corpus distillés des
  // sources réelles (code-web 22 langages, 6 dépôts open source image/audio,
  // gsm8k + sciq + ARC + code-web multi-domaines) sont réappris à CHAQUE
  // démarrage (pur, déterministe, idempotent) : la connaissance n'est plus
  // éphémère — elle fait partie du cerveau au boot.
  const statsIt151 = cortex.apprendre(CORPUS_CODE_WEB_SOURCES_REELLES);
  const statsIt152 = cortex.apprendre(CORPUS_IMAGE_AUDIO_OPEN_SOURCE);
  const statsIt153 = cortex.apprendre(CORPUS_MULTIDOMAINE_IT153);
  // it.154 — ENTRAÎNEMENT À GRANDE ÉCHELLE sur 9 dépôts ML open source
  // (kandinsky-5, diffusers, PixArt-alpha, litgpt, espnet, StyleTTS2,
  // audiocraft, torchtune, Megatron-LM) : le savoir réel de ces projets
  // (architectures, pipelines, recettes, APIs) est réappris à chaque boot —
  // le cortex répond avec précision sur la génération d'images/audio et
  // l'entraînement de LLM (qualité de contenu, demande propriétaire).
  const statsIt154 = cortex.apprendre(CORPUS_ML_EXTERNES_IT154);
  // it.155 — DATASETS IMAGES RÉELS (CIFAR-10, CelebA, COCO via Kaggle) :
  // les connaissances de l'entraînement à la génération d'images (datasets,
  // méthode DDPM, artefacts, limites honnêtes) sont réapprises à chaque boot.
  const statsIt155 = cortex.apprendre(CORPUS_DATASETS_IMAGES_IT155);
  // it.156 — VIE QUOTIDIENNE (demande utilisateur 2026-12-22 « test si le
  // corpus manque d'information puis entraîne-le ») : 11 domaines du
  // quotidien étaient à 0/2 couverture MESURÉE (banc-couverture-corpus —
  // cuisine, météo, sport, santé, droit FR, finances, bricolage, animaux,
  // voyages, musique, sécurité internet, administratif FR). Les 24 paires
  // canoniques comblent les trous mesurés ; réapprises à chaque boot.
  const statsIt156 = cortex.apprendre(CORPUS_VIE_QUOTIDIENNE);
  // it.157 — VISION (étape 2 du plan missions 2026-12-22) : la perception
  // est réelle (scene-analyzer + OCR local tesseract, banc-vision 7/7) ;
  // le CERVEAU apprend les patterns honnêtes d'interprétation d'écran —
  // mesuré avant : « que vois-tu à l'écran ? » avec contexte réel →
  // hors-sujet. Les 8 paires enseignent : citer ce qui est mesuré,
  // jamais inventer, déclarer l'indisponibilité.
  const statsIt157 = cortex.apprendre(CORPUS_VISION);
  // it.158 — CORPUS COLLECTÉ (grande échelle, mission 2026-12-22) :
  // chargé UNIQUEMENT si GEN3IA_CORPUS_COLLECTE=1 (production VPS, banc
  // dédié). Les CI/tests n'ont ni l'env ni var/ → aucun impact sur les
  // seuils calibrés ; le boot canonique reste déterministe.
  if (process.env.GEN3IA_CORPUS_COLLECTE === "1") {
    const dossierCollecte = process.env.GEN3IA_CORPUS_COLLECTE_DIR ?? "var/corpus/collecte";
    const pairesCollecte = chargerPairesCollecte(
      dossierCollecte,
      Number(process.env.GEN3IA_CORPUS_COLLECTE_LIMITE ?? 20_000),
    );
    if (pairesCollecte.length > 0) {
      const statsCollecte = cortex.apprendre(pairesCollecte);
      console.log(
        "[NEURAL] corpus collecté (grande échelle) : " + pairesCollecte.length +
        " paire(s) chargée(s), " + statsCollecte.pairesAjoutees + " nouvelle(s) apprise(s) depuis " +
        dossierCollecte,
      );
    } else {
      console.log("[NEURAL] corpus collecte activé mais aucun fichier paires-*.jsonl dans " + dossierCollecte);
    }
  }
  console.log(
    "[NEURAL] corpus durables apprissent au boot — it151:" + statsIt151.pairesAjoutees +
    " it152:" + statsIt152.pairesAjoutees + " it153:" + statsIt153.pairesAjoutees + " it154:" + statsIt154.pairesAjoutees + " it155:" + statsIt155.pairesAjoutees +
    " vie-quotidienne:" + statsIt156.pairesAjoutees + " vision:" + statsIt157.pairesAjoutees,
  );
  // Paires question→réponse de la vocation (déterministes, charte-source) :
  // mêmes règles que le corpus d'amorçage — réapprises au démarrage,
  // pur et déterministe. Les doublons éventuels sont ignorés par apprendre.
  const statsVocation = cortex.apprendre(
    CORPUS_QUESTIONS_VOCATION.map((paire) => ({
      motif: paire.question,
      reponse: paire.reponse,
      theme: `vocation:${paire.domaineId}`,
    })),
  );
  // Ingestion des abréviations (fire-and-forget : le démarrage ne l'attend
  // pas — la compréhension à l'encodage est immédiate, la réponse pédagogique
  // cortex arrive une fraction de seconde plus tard, une seule fois).
  void ingérerAbréviationsDansCortex((paires, opts) => cortex.apprendre(paires, opts));
  // Ingestion des connaissances professionnelles v5 (fire-and-forget,
  // idempotent) : le cortex gagne la couverture conversationnelle des
  // datasets réels ; les solveurs exacts (moteur-couleurs, moteur-calcul)
  // garantissent par ailleurs la précision computationnelle.
  void ingérerConnaissancesPro((paires) => cortex.apprendre(paires));

  // 9. Moteur IA adapté au contrat du projet (cortex + hippocampe câblés :
  //    conversation réelle + mémoire de reprise) — et ÉVOLUTION CONTINUE :
  //    chaque échange réussi est observé, périodiquement consolidé en
  //    mémoire longue, puis le cerveau est sauvegardé (fire-and-forget).
  const evolution = new MoteurEvolutionGen3(cortex);
  // it.114 — les compartiments calculables sont câblés au moteur : les
  // requêtes de calcul / simulation / exécution sont résolues PAR LE CERVEAU
  // (preuve calculée), le reste suit le chemin historique à l'identique.
  const compartiments = creerCompartimentsGen3();

  // GARANTIE DE RÉPONSE — injecteur réel de recherche web. Budget de temps
  // borné (le tour de chat a un budget global de 35 s) : au-delà du plafond
  // ou en cas d'échec réseau, null → le moteur passe au repli honnête.
  // JAMAIS de silence : soit réponse fondée sur les sources citées, soit
  // réponse honnête explicite.
  // HERMÉTICITÉ DES TESTS : en environnement de test (vitest), l'injecteur
  // réseau est neutre (null) — les tests valident la garantie via des
  // injecteurs INJECTÉS (engine-garantie-reponse.test.ts) et aucun appel
  // réseau réel ne ralentit ni ne fragilise la suite (7 000+ tests).
  const rechercheWebAuto = async (
    requete: string,
  ): Promise<ResultatRechercheWeb[] | null> => {
    if (process.env.VITEST || process.env.NODE_ENV === "test") return null;
    try {
      const recherche = await Promise.race([
        searchWeb(requete, 6),
        new Promise<null>((resoudre) =>
          setTimeout(() => resoudre(null), RECHERCHE_WEB_AUTO_TIMEOUT_MS),
        ),
      ]);
      if (!recherche?.length) return null;
      return recherche.map((resultat) => ({
        titre: resultat.title,
        url: resultat.url,
        extrait: resultat.snippet,
      }));
    } catch {
      return null;
    }
  };

  // SNOU — SYSTÈME NEURO-ONDES UNIFIÉ (recommandation du propriétaire) :
  // câblage PAR DÉFAUT dans le runtime réel — neurones + mémoire = un seul
  // système à ondes. Échec silencieux : la fusion ne doit jamais empêcher
  // le cerveau de démarrer.
  let gestionnaireOndes: GestionnaireOndesUnifie | undefined;
  try {
    gestionnaireOndes = new GestionnaireOndesUnifie();
  } catch (erreur) {
    console.warn("[SNOU] gestionnaire d'ondes non armé (non fatal) :", erreur instanceof Error ? erreur.message : String(erreur));
  }
  // MÉMOIRE PERMANENTE (mission « aucune conversation perdue ») : journal
  // durable sur disque, par compte — câblé PAR DÉFAUT, échec non fatal.
  let memoirePermanente: MemoirePermanente | undefined;
  try {
    memoirePermanente = new MemoirePermanente(join(process.cwd(), "var", "neural", "memoire-permanente"));
  } catch (erreur) {
    console.warn("[memoire-permanente] journal non armé (non fatal) :", erreur instanceof Error ? erreur.message : String(erreur));
  }

  // P0-2 — PERSISTANCE DE LA MÉMOIRE HIÉRARCHISÉE : l'état (connaissances à
  // statuts + épisodes) est ÉCRIT après chaque tour et CHARGÉ au boot
  // (best-effort : un disque indisponible dégrade la persistance, jamais le
  // cerveau — le moteur reste pur, l'I/O vit ici).
  const dossierMemoireHierarchisee = join(process.cwd(), "var", "neural", "memoire-hierarchisee");
  const fichierMemoireHierarchisee = join(dossierMemoireHierarchisee, "etat.json");
  try {
    mkdirSync(dossierMemoireHierarchisee, { recursive: true });
  } catch {
    // dossier déjà présent
  }
  const persisterMemoireHierarchisee = (): void => {
    try {
      writeFileSync(fichierMemoireHierarchisee, JSON.stringify(engine.memoireHierarchisee.exporterEtat()));
    } catch {
      // disque indisponible : la persistance est best-effort (non fatal)
    }
  };
  const engine = new NeuralEngine(noyau, espace, cortex, hippocampe, evolution, () => {
    void sauvegarderCerveauRuntime().catch(() => undefined);
  }, piloterPlateforme, coucheRPIA, compartiments, consulterMemoireUtilisateur, rechercheWebAuto, gestionnaireOndes, memoirePermanente, persisterMemoireHierarchisee);
  try {
    if (existsSync(fichierMemoireHierarchisee)) {
      const restaurees = engine.memoireHierarchisee.importerEtat(JSON.parse(readFileSync(fichierMemoireHierarchisee, "utf-8")));
      if (restaurees > 0) console.log(`[memoire-hierarchisee] état restauré : ${restaurees} connaissance(s)`);
    }
  } catch {
    // boot à froid : mémoire vide (non fatal)
  }

  // OMNIFLOWRUNTIME (plan 2026-11) : pré-cortex SNN (< 5 ms mesuré), décodeur
  // texte distillé (poids publiés si présents), médias via worker GPU si
  // TRAINING_WORKER_URL est configuré — sinon fallback legacy sûr partout.
  // Par défaut (aucun GEN3_OMNIFLOW_*=1) : chemins legacy inchangés.
  const omniflow = new OmniFlowRuntime({
    reseau,
    hippocampe,
    engineLegacy: engine,
    moteursMediaLegacy: {
      image: moteurVisuelLocal,
      audio: moteurAudioLocal,
    },
    decodeur: chargerDecodeurDistille() ?? undefined,
    workerUrl: process.env.TRAINING_WORKER_URL,
    fichierArchives: "models/omniflow/archives.jsonl",
    graine: SEED_RUNTIME,
  });

  const runtime: NeuralRuntime = {
    reseau,
    espace,
    veille,
    toolOs,
    moteurCompetences,
    effecteurAudio,
    effecteurVisuel,
    interfaceVocale,
    effecteurPontMedia,
    noyau,
    engine,
    omniflow,
    hippocampe,
    superviseur,
    cortex,
    resoudreCompositionnel: (question: string) => resoudreCompositionnelSolveur(question, cortex),
    evolution,
    compartiments,
    coucheRPIA,
    cortexV2,
    historiqueEntrainement: [],
    creeLe: new Date().toISOString(),
  };

  // 10. Démarrage : tente de restaurer le cerveau persisté (synchrone,
  //     unique) en le MIGRANT vers la taille v3 (140 — couche des domaines),
  //     puis fusionne l'artefact pré-entraîné des 18 domaines si le cerveau
  //     restauré n'a encore AUCUNE synapse dans la couche 100-135.
  const etat = loadBrainState();
  if (etat) {
    if (etat.config.size < TAILLE_RESEAU_GEN3) {
      reseau.importStateEtendu(etat, TAILLE_RESEAU_GEN3);
      console.log(
        `[NEURAL] Cerveau migré ${etat.config.size} → ${TAILLE_RESEAU_GEN3} neurones (couche des 18 domaines ajoutée, apprentissage historique conservé).`,
      );
    } else {
      reseau.importState(etat);
    }
    importerRegistreTokens(etat.tokenRegistry);
    runtime.historiqueEntrainement = [...etat.trainingHistory];
    // Paires langagières personnalisées + poids d'usage appris.
    if (etat.langage) {
      const statsLangage = cortex.importerEtat(etat.langage);
      console.log(
        `[NEURAL] Langage restauré : ${statsLangage.pairesAjoutees} paire(s) personnalisée(s), vocabulaire ${cortex.tailleVocabulaire} tokens.`,
      );
    }
    // Couche RPIA : l'état résonnant accumulé fait partie du cerveau — sans
    // restauration, la couche repartirait de son état seedé (reprise
    // dégradée). État invalide → repli silencieux (lireEtatRpiaDefensif).
    if (etat.rpia) {
      try {
        // Un ancien réseau peut avoir moins de neurones que la version courante.
        // Étendre le checkpoint préserve ses poids appris et initialise seulement
        // les nouveaux nœuds au lieu de réinitialiser toute la couche d'ondes.
        coucheRPIA.importerEtatEtendu(etat.rpia);
        console.log(
          `[NEURAL] Couche RPIA restaurée : ${etat.rpia.taille} → ${coucheRPIA.taille} nœuds d'onde, ${etat.rpia.pasTotaux} pas de résonance accumulés.`,
        );
      } catch (erreurRpia) {
        console.warn(
          `[NEURAL] État RPIA incompatible (taille ${etat.rpia.taille} ≠ ${reseau.config.size}) — couche seedée.`,
          erreurRpia instanceof Error ? erreurRpia.message : erreurRpia,
        );
      }
    }
    console.log(
      `[NEURAL] Cerveau persisté restauré : ${etat.synapses.length} synapses, ${Object.keys(etat.tokenRegistry).length} neurones lexicaux (sauvegardé le ${etat.sauvegardeLe}).`,
    );
    // AMORÇAGE DOMAINE : si le cerveau restauré n'a jamais été entraîné sur
    // les 18 domaines (aucune synapse dans la couche 100-135), l'artefact
    // pré-entraîné commité est fusionné (additif, idempotent) — gen3 arrive
    // en production DÉJÀ entraîné sur ses domaines ; un entraînement Studio
    // ultérieur reprend depuis cet état.
    const synapsesDomaineLocales = reseau.synapses.some(
      (s) =>
        s.sourceId >= ZONE_DOMAINES.debut || s.targetId >= ZONE_DOMAINES.debut,
    );
    if (!synapsesDomaineLocales) {
      const fusion = fusionnerSynapsesDomainesPretrain(reseau);
      if (fusion > 0) {
        console.log(
          `[NEURAL] Couche des 18 domaines amorcée depuis l'artefact pré-entraîné : ${fusion} synapse(s) fusionnée(s).`,
        );
      }
    }
  } else {
    // Cerveau neuf : l'artefact des domaines fournit l'amorçage de la couche.
    const fusion = fusionnerSynapsesDomainesPretrain(reseau);
    if (fusion > 0) {
      console.log(
        `[NEURAL] Cerveau neuf + couche des 18 domaines pré-entraînée : ${fusion} synapse(s) fusionnée(s).`,
      );
    }
    console.log(
      `[NEURAL] Cortex langagier amorcé : ${statsCorpus.pairesAjoutees} paires, vocabulaire ${statsCorpus.vocabulaire} tokens ; vocation : ${statsVocation.pairesAjoutees} paires question→réponse (19 domaines).`,
    );
  }

  // 11. CORTEX V2 — restauration de l'état columnnaire appris (artefact
  //     local), sinon amorçage sur l'artefact PRÉ-ENTRAÎNÉ livré avec le
  //     dépôt (entraîné hors production — cf. scripts/pretrain-cortex-v2.ts).
  if (cortexV2) {
    let etatV2 = lireArtefactV2(CORTEX_V2_PATH);
    let source = "installation";
    if (!etatV2) {
      etatV2 = lireArtefactV2(CORTEX_V2_PRETRAIN_PATH);
      source = "pré-entraîné";
    }
    if (
      etatV2 &&
      etatV2.colonnes === cortexV2.cortex.config.colonnes &&
      etatV2.voisins === cortexV2.cortex.config.voisins
    ) {
      cortexV2.cortex.importerPoids(etatV2.poids);
      cortexV2.champ.seedEntrainement = etatV2.seedEntrainement;
      cortexV2.champ.importerModulation(etatV2.modulationRegionale);
      // Compteurs d'expérience restaurés sans re-consolidation (la graine
      // du champ est déjà celle de l'artefact).
      cortexV2.restaurerCompteurs(
        etatV2.epochsConsolides,
        etatV2.samplesConsolides,
      );
      console.log(
        `[NEURAL-V2] Cortex columnnaire restauré (${source}) : ${etatV2.colonnes} colonnes, ${etatV2.poids.length} arêtes, champ 1e9 neurones (seed ${etatV2.seedEntrainement}), ${etatV2.epochsConsolides} époque(s) consolidée(s).`,
      );
    } else if (etatV2) {
      console.warn(
        `[NEURAL-V2] Artefact incompatible (colonnes ${etatV2.colonnes} ≠ ${cortexV2.cortex.config.colonnes}) — cortex neuf seedé.`,
      );
    } else {
      console.log(
        `[NEURAL-V2] Cortex columnnaire amorcé à neuf : ${cortexV2.cortex.config.colonnes} colonnes + champ de ${TAILLE_CHAMP.toLocaleString("fr-FR")} neurones adressables.`,
      );
    }
  }

  // 12. COUCHE DOMAINE — accorde les seuils des neurones 100-135 (après
  //     toute restauration : les neurones recréés reprennent le seuil
  //     global). Sans cet accord, un token de domaine renforcé (poids 1.0,
  //     décadé 0.9) ne déclencherait jamais ses pools.
  appliquerSeuilsDomaines(reseau);

  globalAvecNeural.__gen3NeuralRuntime = runtime;
  return runtime;
}

/**
 * Reset complet du cerveau : purge du fichier persisté, remise à zéro du
 * registre lexical, reconstruction intégrale du runtime (nouveau réseau
 * seedé + cortex langagier réamorcé sur le corpus canonique). Retourne le
 * nouveau runtime.
 */
export function resetBrain(): NeuralRuntime {
  deleteBrainState();
  supprimerArtefactV2(CORTEX_V2_PATH);
  reinitialiserRegistreTokens();
  globalAvecNeural.__gen3NeuralRuntime = undefined;
  return getNeuralRuntime();
}

/**
 * SEUILS DE LA COUCHE DOMAINE — abaisse le seuil des neurones 100-135 à
 * SEUIL_POOL_DOMAINE (0.75). Idempotent, appelé à chaque construction du
 * runtime (les neurones recréés par importState reprennent le seuil global
 * 1.0 — la couche doit être ré-accordée après chaque restauration).
 */
export function appliquerSeuilsDomaines(reseau: ReseauNeuronalGen3): void {
  for (let id = ZONE_DOMAINES.debut; id <= ZONE_DOMAINES.fin; id++) {
    const neurone = reseau.neurones.get(id);
    if (neurone) neurone.threshold = SEUIL_POOL_DOMAINE;
  }
}

/**
 * FUSION DE L'ARTEFACT PRÉ-ENTRAÎNÉ DES 18 DOMAINES — lit
 * assets/neural-pretrained/brain-domaines-v1.json et fusionne ADDITIVEMENT
 * ses synapses de la couche domaine (100-135) dans le réseau courant :
 *  - seules les synapses VALIDES sont reprises (ids < taille du réseau,
 *    poids fini) ;
 *  - une synapse déjà présente garde son poids LOCAL (le cerveau courant
 *    prime — jamais d'écrasement d'un apprentissage plus récent) ;
 *  - échec non fatal (fichier absent/corrompu → 0 fusion, log d'avertissement).
 * @returns le nombre de synapses réellement ajoutées.
 */
export function fusionnerSynapsesDomainesPretrain(
  reseau: ReseauNeuronalGen3,
): number {
  try {
    if (!existsSync(BRAIN_DOMAINES_PRETRAIN_PATH)) return 0;
    const brut = readFileSync(BRAIN_DOMAINES_PRETRAIN_PATH, "utf8");
    const etat = JSON.parse(brut) as Partial<EtatDomainesPretrain>;
    if (!Array.isArray(etat.synapses)) return 0;

    const existantes = new Set(
      reseau.synapses.map((s) => `${s.sourceId}->${s.targetId}`),
    );
    let ajoutees = 0;
    for (const entree of etat.synapses) {
      if (!Array.isArray(entree) || entree.length < 3) continue;
      const [sourceId, targetId, weight] = entree;
      if (
        !Number.isInteger(sourceId) ||
        !Number.isInteger(targetId) ||
        sourceId < 0 ||
        targetId < 0 ||
        sourceId >= reseau.config.size ||
        targetId >= reseau.config.size ||
        typeof weight !== "number" ||
        !Number.isFinite(weight)
      ) {
        continue;
      }
      const cle = `${sourceId}->${targetId}`;
      if (existantes.has(cle)) continue;
      reseau.synapses.push(new Synapse(sourceId, targetId, weight));
      existantes.add(cle);
      ajoutees += 1;
    }
    return ajoutees;
  } catch (erreur: unknown) {
    console.warn(
      "[NEURAL] Artefact des domaines illisible (non fatal) :",
      erreur instanceof Error ? erreur.message : String(erreur),
    );
    return 0;
  }
}

/**
 * Sauvegarde le cerveau courant (réseau + registre lexical + état du cortex
 * langagier + historique d'entraînement du runtime) — commodité serveur.
 */
export async function sauvegarderCerveauRuntime(): Promise<boolean> {
  const runtime = getNeuralRuntime();
  const { saveBrainState } = await import("./training/persistence");
  const langage: EtatLangage = runtime.cortex.exporterEtat();
  const okV1 = await saveBrainState(
    runtime.reseau,
    exporterRegistreTokens(),
    runtime.historiqueEntrainement,
    langage,
    runtime.coucheRPIA.exporterEtat(),
  );
  // CORTEX V2 — artefact columnnaire (poids CSR + champ) sauvegardé en
  // parallèle ; échec non fatal (comme v1).
  let okV2 = true;
  if (runtime.cortexV2) {
    const cortex = runtime.cortexV2.cortex;
    okV2 = await ecrireArtefactV2(CORTEX_V2_PATH, {
      colonnes: cortex.config.colonnes,
      voisins: cortex.config.voisins,
      bandes: cortex.config.bandes,
      seed: cortex.config.seed,
      seedEntrainement: runtime.cortexV2.champ.seedEntrainement,
      epochsConsolides: runtime.cortexV2.etatPourApi().consolidation.epochs,
      samplesConsolides:
        runtime.cortexV2.etatPourApi().consolidation.samples,
      poids: cortex.exporterPoids(),
      modulationRegionale: runtime.cortexV2.champ.modulationRegionale(),
    });
  }
  return okV1 && okV2;
}
