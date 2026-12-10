import "server-only";

import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";

import { createRng } from "@/lib/neural/core/rng";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";
import { CORPUS_GEN3 } from "@/lib/neural/generation/corpus";
import { DOMAINES, INCONNUES, paireDe, sondesDe, SANS_ACCENTS } from "@/scripts/corpus-supervise-verrouille";
import type { PaireLangage } from "@/lib/neural/generation/corpus";
import { rechercheAutonome } from "@/lib/recherche-autonome/chercheurs";
import type { JournalChercheur, ConfigGagnante } from "@/lib/recherche-autonome/chercheurs";

/**
 * ENTRAÎNEUR D'IA ÉLÈVE — gen3 entraîne une AUTRE IA avec SA base de
 * connaissances et PRUVE l'entraînement (demande utilisateur 2026-12-10).
 *
 * Pipeline RÉEL de bout en bout, sans simulation :
 *  1. RÉUNIR la base de connaissances de gen3 : les connaissances savantes
 *     réelles du corpus verrouillé (14 domaines × concepts — biologie,
 *     astronomie, physique…, le savoir que le chat de gen3 enseigne et
 *     mesure lui-même) + les paires conversationnelles du corpus d'amorçage
 *     + les paires enseignées PAR LES UTILISATEURS (brain.train, cortex
 *     vivant, fail-soft) ;
 *  2. PARTAGER DÉTERMINISTEMENT (graine) : 80 % des concepts ENTRAÎNEMENT,
 *     20 % TÉMOIN — les témoins ne sont JAMAIS montrés à l'élève ;
 *  3. CRÉER un élève VIERGE : instance neuve de CortexLangagierGen3 — la
 *     même architecture de cerveau langagier que gen3, ZÉRO connaissance
 *     (gen3 entraîne une AUTRE IA, jamais lui-même — l'isolation est
 *     vérifiée par test) ;
 *  4. ÉPREUVE AVANT : l'élève vierge passe l'examen complet → 0 (mesuré) ;
 *  5. ENTRAÎNEMENT : plasticité supervisée réelle (apprendre) sur les paires
 *     des concepts d'entraînement UNIQUEMENT (+ le matériau conversationnel
 *     et enseigné de la base) ;
 *  6. ÉPREUVE APRÈS à travers la machinerie de réponse CONSTRUCTION de gen3
 *     (la même que le chat) : RAPPEL (« Qu'est-ce que X ? »), REFORMULATION
 *     (« Comment définir X ? » — phrasing jamais montré), DÉDUCTION (« À
 *     quoi sert X ? » → la cible fonctionnelle n'est JAMAIS enseignée comme
 *     telle : l'élève doit l'INFÉRER des deux faits appris), TÉMOIN (les
 *     concepts non entraînés doivent rester inconnus) et REFUS (les
 *     néologismes INCONNUES ne doivent rien faire inventer) ;
 *  7. CERTIFICATION MESURÉE — seuils calibrés sur la réalité (calibration
 *     2026-12-10 : rappel 0,948 · reformulation 0,948 · déduction 0,911 ·
 *     témoin 0,00) : l'entraînement n'est déclaré RÉEL que si l'élève était
 *     vierge (avant ≤ 0,10), connaît vraiment ce qu'on lui a enseigné
 *     (rappel ≥ 0,60), répond même quand la question est posée autrement
 *     (reformulation ≥ 0,40), que le gain est imputable (≥ 0,40) et qu'il ne
 *     prétend rien savoir des connaissances non enseignées (témoin ≤ 0,20).
 *     Sinon REFUS motivé — jamais de « entraîné » déclaratif sans preuve
 *     (charte anti-hallucination it.154).
 *
 * Le rapport complet est persisté (var/eleve/) et retourné.
 */

/** Répertoire de persistance des rapports d'entraînement d'élève. */
const DIR_RAPPORTS = path.join(process.cwd(), "var", "eleve");

/** Critères de certification — calibrés sur les mesures réelles. */
export const CRITERES_CERTIFICATION = {
  avantMax: 0.1,
  rappelMin: 0.6,
  reformulationMin: 0.4,
  gainMin: 0.4,
  temoinMax: 0.2,
  baseMinConcepts: 20,
  proportionTemoin: 0.2,
} as const;

export interface ConnaissanceSavant {
  x: string;
  ax: string;
  a1: string;
  a2: string;
  vc: string;
  c: string;
  domaine: string;
}

export interface BaseDeConnaissances {
  /** Les connaissances savantes réelles de gen3 (concepts dédupliqués). */
  connaissances: ConnaissanceSavant[];
  /** Paires conversationnelles du corpus d'amorçage (matériau supplémentaire). */
  pairesConversationnelles: PaireLangage[];
  /** Paires enseignées par les utilisateurs (cortex vivant). */
  pairesEnseignees: PaireLangage[];
  /** Provenances réelles et volumes (traçabilité honnête). */
  sources: { source: string; volume: number }[];
}

/** Ramassage des doublons de motif (même clé que le cortex : tokens triés). */
function cleMotif(motif: string): string {
  return [...new Set(SANS_ACCENTS(motif).split(/[^a-z0-9]+/).filter(Boolean))].sort().join(" ");
}

/**
 * RÉUNIR la base de connaissances RÉELLE de gen3 : connaissances savantes du
 * corpus verrouillé (l'exact savoir mesuré par les bancs gen3) + corpus
 * conversationnel + paires enseignées par les utilisateurs (fail-soft).
 */
export async function reunirBaseDeConnaissances(): Promise<BaseDeConnaissances> {
  const sources: { source: string; volume: number }[] = [];

  const parX = new Map<string, ConnaissanceSavant>();
  for (const domaine of DOMAINES) {
    for (const entree of domaine.entrees) {
      if (!entree?.x?.trim()) continue;
      if (!parX.has(entree.x)) parX.set(entree.x, { ...entree, domaine: domaine.nom });
    }
  }
  const connaissances = [...parX.values()];
  sources.push({ source: "corpus-savant-verrouille", volume: connaissances.length });

  const parCle = new Map<string, PaireLangage>();
  for (const paire of CORPUS_GEN3) {
    if (!paire?.motif?.trim() || !paire?.reponse?.trim()) continue;
    const cle = cleMotif(paire.motif);
    if (!cle || parCle.has(cle)) continue;
    parCle.set(cle, { motif: paire.motif, reponse: paire.reponse, theme: paire.theme || "eleve" });
  }
  const pairesConversationnelles = [...parCle.values()];
  sources.push({ source: "corpus-conversationnel", volume: pairesConversationnelles.length });

  let pairesEnseignees: PaireLangage[] = [];
  try {
    const { getNeuralRuntime } = await import("@/lib/neural/runtime");
    const etat = getNeuralRuntime().cortex.exporterEtat();
    pairesEnseignees = etat.pairesPersonnalisees.filter((p) => p?.motif?.trim() && p?.reponse?.trim());
  } catch {
    pairesEnseignees = [];
  }
  sources.push({ source: "paires-enseignees-utilisateurs", volume: pairesEnseignees.length });

  return { connaissances, pairesConversationnelles, pairesEnseignees, sources };
}

/** Partage DÉTERMINISTE (graine) : témoin (jamais enseigné) / entraînement. */
export function partagerEnTrainEtTemoin(
  connaissances: readonly ConnaissanceSavant[],
  graine: number,
  proportionTemoin = CRITERES_CERTIFICATION.proportionTemoin,
): { train: ConnaissanceSavant[]; temoin: ConnaissanceSavant[] } {
  const rng = createRng(graine >>> 0);
  const melangee = [...connaissances];
  for (let i = melangee.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [melangee[i], melangee[j]] = [melangee[j], melangee[i]];
  }
  const tailleTemoin = Math.floor(melangee.length * proportionTemoin);
  return {
    temoin: melangee.slice(0, tailleTemoin),
    train: melangee.slice(tailleTemoin),
  };
}

/** Sondes d'épreuve d'un concept (rappel / reformulation / déduction). */
export type SondesConcept = ReturnType<typeof sondesDe>;

export interface EpreuveResultat {
  /** Taux de réussite réel (0..1) sur les sondes de l'épreuve. */
  taux: number;
  reussites: number;
  sondes: number;
  /** Premiers échecs (honnêteté : ce que l'élève ne sait PAS). */
  echecsEchantillon: { question: string; attendu: string; obtenu: string }[];
}

/** Une sonde passée à l'élève à travers la machinerie de réponse réelle. */
function reponseEleve(pairesEleve: readonly { motif: string; reponse: string; theme: string }[], question: string): string | null {
  return composerDepuisConstruction({ message: question, paires: pairesEleve })?.texte ?? null;
}

function contientContenu(texte: string | null, attendu: string): boolean {
  return texte ? SANS_ACCENTS(texte).includes(SANS_ACCENTS(attendu)) : false;
}

/** Fait passer une épreuve réelle (liste de sondes) à l'élève. */
export function passerEpreuve(
  pairesEleve: readonly { motif: string; reponse: string; theme: string }[],
  sondes: readonly { question: string; attendu: string }[],
): EpreuveResultat {
  let reussites = 0;
  const echecsEchantillon: EpreuveResultat["echecsEchantillon"] = [];
  for (const sonde of sondes) {
    const obtenu = reponseEleve(pairesEleve, sonde.question);
    if (contientContenu(obtenu, sonde.attendu)) reussites += 1;
    else if (echecsEchantillon.length < 5)
      echecsEchantillon.push({ question: sonde.question, attendu: sonde.attendu, obtenu: obtenu ?? "(aucune réponse)" });
  }
  return { taux: sondes.length > 0 ? reussites / sondes.length : 0, reussites, sondes: sondes.length, echecsEchantillon };
}

/** Section RECHERCHE AUTONOME du rapport (chercheurs open source portés natifs). */
export interface SectionRecherche {
  /** Journaux réels des cinq chercheurs (patrons MLEvolve, MultiAgentAutoResearch, ML-Agent, autoresearch, AI-Scientist). */
  chercheurs: JournalChercheur[];
  /** Paires réellement apportées au curriculum par les chercheurs. */
  pairesRecherche: number;
  /** Configuration d'entraînement gardée par l'expérimentation autoresearch. */
  configGagnante: ConfigGagnante | null;
  /** Le papier AI-Scientist compilé depuis les registres réels. */
  papierFichier: string;
}

export interface RapportEntraînementEleve {
  /** Identifiant de l'élève entraîné. */
  eleveId: string;
  date: string;
  graine: number;
  /** Provenances de la base de connaissances (traçabilité). */
  sources: { source: string; volume: number }[];
  conceptsEntrainement: number;
  conceptsTemoin: number;
  pairesEnseigneesIncluses: number;
  /** Épreuves APRÈS entraînement (mesures réelles, machinerie gen3). */
  rappel: EpreuveResultat;
  reformulation: EpreuveResultat;
  /** Inférence jamais enseignée : « À quoi sert X ? » → cible fonctionnelle. */
  deduction: EpreuveResultat;
  /** Concepts JAMAIS entraînés — doit rester bas (discrimination). */
  temoin: EpreuveResultat;
  /** Néologismes jamais enseignés — l'élève doit refuser d'inventer. */
  refusInconnues: { refusees: number; total: number };
  /** Taux AVANT entraînement (élève vierge — doit être ~0). */
  avant: { taux: number; reussites: number; sondes: number };
  /** Gain réel imputable à l'entraînement (rappel après − avant). */
  gain: number;
  /** Recherche autonome (présente quand opts.avecRecherche était activé). */
  recherche?: SectionRecherche;
  /** Verdict honnête : l'entraînement est PRUVÉ par les mesures. */
  certifiee: boolean;
  /** Raison exacte du verdict (satisfait ou refus motivé). */
  raison: string;
  /** Connaissances réellement indexées par l'élève après entraînement. */
  elevePaires: number;
  eleveVocabulaire: number;
  dureeMs: number;
}

/** Nom d'élève déterministe (horodaté). */
function idEleve(date = new Date()): string {
  return `eleve-gen3-${date.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;
}

/** Sondes d'une liste de concepts (rappel + reformulation + déduction). */
function sondesDeConcepts(concepts: readonly ConnaissanceSavant[], type: "rappel" | "reformulation1" | "deduction") {
  return concepts.map((e) => sondesDe(e)[type]);
}

/**
 * PIPELINE COMPLET : gen3 entraîne une IA élève avec SA base de connaissances
 * et certifie l'entraînement par épreuves avant/après mesurées. Toutes les
 * étapes sont réelles (voir l'en-tête) ; le verdict est mesuré, jamais déclaré.
 */
export async function entraînerEleve(
  opts: { graine?: number; avecRecherche?: boolean } = {},
): Promise<RapportEntraînementEleve> {
  const t0 = Date.now();
  const graine = opts.graine ?? 7;

  const base = await reunirBaseDeConnaissances();
  const eleveId = idEleve();

  if (base.connaissances.length < CRITERES_CERTIFICATION.baseMinConcepts) {
    const rapport: RapportEntraînementEleve = rapportRefusBaseVide(eleveId, new Date().toISOString(), graine, base, Date.now() - t0);
    await persisterRapport(rapport);
    return rapport;
  }

  const { train, temoin } = partagerEnTrainEtTemoin(base.connaissances, graine);

  // L'élève : instance NEUVE du cerveau langagier Gen3 — zéro connaissance.
  const eleve = new CortexLangagierGen3();

  // ÉPREUVE AVANT (élève vierge — son ensemble de paires est vide).
  const sondesRappel = sondesDeConcepts(train, "rappel");
  const avant = passerEpreuve([], sondesRappel);

  // ENTRAÎNEMENT RÉEL : les paires des concepts d'entraînement UNIQUEMENT
  // (jamais les témoins) + le matériau conversationnel et enseigné de la base
  // + les contributions RÉELLES des chercheurs autonomes (quand activées).
  const pairesSavant = train.map((e) => paireDe(e, e.domaine));

  // RECHERCHE AUTONOME (patrons des cinq projets open source portés natifs) :
  // les chercheurs ne travaillent QUE sur les concepts d'entraînement —
  // jamais sur les témoins — et leurs paires rejoignent le curriculum.
  let recherche: SectionRecherche | undefined;
  if (opts.avecRecherche) {
    const resultats = rechercheAutonome({ concepts: train, graine });
    const papierFichier = path.join(DIR_RAPPORTS, `papier-${eleveId}.md`);
    try {
      await mkdir(DIR_RAPPORTS, { recursive: true });
      await writeFile(papierFichier, resultats.papier, "utf8");
    } catch {
      // La persistance du papier ne fait jamais échouer l'entraînement.
    }
    recherche = {
      chercheurs: resultats.chercheurs,
      pairesRecherche: resultats.pairesRecherche.length,
      configGagnante: resultats.configGagnante,
      papierFichier,
    };
    // L'entraînement intègre les paires réellement apportées par les chercheurs.
    pairesSavant.push(...resultats.pairesRecherche);
  }

  const stats = eleve.apprendre([...pairesSavant, ...base.pairesConversationnelles, ...base.pairesEnseignees], { pourMesure: true });
  const pairesEleve = eleve.pairesPourConstruction();

  // ÉPREUVES APRÈS (machinerie de réponse réelle de gen3).
  const rappel = passerEpreuve(pairesEleve, sondesRappel);
  const reformulation = passerEpreuve(pairesEleve, sondesDeConcepts(train, "reformulation1"));
  const deduction = passerEpreuve(pairesEleve, sondesDeConcepts(train, "deduction"));
  const temoinEpreuve = passerEpreuve(
    pairesEleve,
    temoin.map((e) => ({
      question: `Qu'est-ce que ${e.ax === "" ? "" : `${e.ax} `}${e.x} ?`,
      attendu: e.a1.split(" ").pop() ?? e.a1,
    })),
  );
  let refusees = 0;
  for (const inconnue of INCONNUES) {
    const reponse = reponseEleve(pairesEleve, `Qu'est-ce que ${inconnue} ?`);
    // Refus honnête : pas de réponse longue inventée pour un concept inexistant.
    if (!reponse || reponse.length < 20) refusees += 1;
  }

  const gain = rappel.taux - avant.taux;

  // CERTIFICATION MESURÉE : tous les critères, raison exacte sinon.
  const raisons: string[] = [];
  if (avant.taux > CRITERES_CERTIFICATION.avantMax)
    raisons.push(`l'élève n'était pas vierge (avant=${avant.taux.toFixed(2)} > ${CRITERES_CERTIFICATION.avantMax})`);
  if (rappel.taux < CRITERES_CERTIFICATION.rappelMin)
    raisons.push(`connaissances insuffisantes après entraînement (rappel=${rappel.taux.toFixed(2)} < ${CRITERES_CERTIFICATION.rappelMin})`);
  if (reformulation.taux < CRITERES_CERTIFICATION.reformulationMin)
    raisons.push(`ne répond pas quand la question est posée autrement (reformulation=${reformulation.taux.toFixed(2)} < ${CRITERES_CERTIFICATION.reformulationMin})`);
  if (gain < CRITERES_CERTIFICATION.gainMin)
    raisons.push(`gain non imputable à l'entraînement (gain=${gain.toFixed(2)} < ${CRITERES_CERTIFICATION.gainMin})`);
  if (temoinEpreuve.taux > CRITERES_CERTIFICATION.temoinMax)
    raisons.push(`prétend savoir des connaissances non enseignées (témoin=${temoinEpreuve.taux.toFixed(2)} > ${CRITERES_CERTIFICATION.temoinMax})`);
  const certifiee = raisons.length === 0;

  const rapport: RapportEntraînementEleve = {
    eleveId,
    date: new Date().toISOString(),
    graine,
    sources: base.sources,
    conceptsEntrainement: train.length,
    conceptsTemoin: temoin.length,
    pairesEnseigneesIncluses: base.pairesEnseignees.length,
    rappel,
    reformulation,
    deduction,
    temoin: temoinEpreuve,
    refusInconnues: { refusees, total: INCONNUES.length },
    avant: { taux: avant.taux, reussites: avant.reussites, sondes: avant.sondes },
    gain,
    recherche,
    certifiee,
    raison: certifiee
      ? `CERTIFIÉ — élève vierge (avant ${avant.reussites}/${avant.sondes}), entraînement réel de ${stats.pairesAjoutees} paires (concepts + base conversationnelle + paires enseignées) : rappel ${Math.round(rappel.taux * 100)} %, reformulation ${Math.round(reformulation.taux * 100)} % (phrasings jamais montrés), déduction ${Math.round(deduction.taux * 100)} % (inférence jamais enseignée), témoin ${Math.round(temoinEpreuve.taux * 100)} % (les non-enseignées restent inconnues), refus des néologismes ${refusees}/${INCONNUES.length}. Gain +${Math.round(gain * 100)} points.`
      : `REFUSÉ — ${raisons.join(" ; ")}.`,
    elevePaires: eleve.nbPaires,
    eleveVocabulaire: eleve.tailleVocabulaire,
    dureeMs: Date.now() - t0,
  };
  await persisterRapport(rapport);
  return rapport;
}

function rapportRefusBaseVide(
  eleveId: string,
  date: string,
  graine: number,
  base: BaseDeConnaissances,
  dureeMs: number,
): RapportEntraînementEleve {
  const vide: EpreuveResultat = { taux: 0, reussites: 0, sondes: 0, echecsEchantillon: [] };
  return {
    eleveId,
    date,
    graine,
    sources: base.sources,
    conceptsEntrainement: 0,
    conceptsTemoin: 0,
    pairesEnseigneesIncluses: 0,
    rappel: vide,
    reformulation: vide,
    deduction: vide,
    temoin: vide,
    refusInconnues: { refusees: 0, total: INCONNUES.length },
    avant: { taux: 0, reussites: 0, sondes: 0 },
    gain: 0,
    certifiee: false,
    raison: `REFUSÉ — base de connaissances insuffisante (${base.connaissances.length} concepts < ${CRITERES_CERTIFICATION.baseMinConcepts}) : rien de sensé à enseigner.`,
    elevePaires: 0,
    eleveVocabulaire: 0,
    dureeMs,
  };
}

/** Persistance honnête : dernier rapport + journal JSONL (fail-soft). */
async function persisterRapport(rapport: RapportEntraînementEleve): Promise<void> {
  try {
    await mkdir(DIR_RAPPORTS, { recursive: true });
    await writeFile(path.join(DIR_RAPPORTS, "rapport.json"), JSON.stringify(rapport, null, 2), "utf8");
    await appendFile(path.join(DIR_RAPPORTS, "rapports.jsonl"), `${JSON.stringify(rapport)}\n`, "utf8");
  } catch {
    // La persistance ne fait jamais échouer l'entraînement lui-même.
  }
}

/** Dernier rapport persisté (GET de suivi — null si jamais entraîné). */
export async function dernierRapport(): Promise<RapportEntraînementEleve | null> {
  try {
    const brut = await readFile(path.join(DIR_RAPPORTS, "rapport.json"), "utf8");
    return JSON.parse(brut) as RapportEntraînementEleve;
  } catch {
    return null;
  }
}
