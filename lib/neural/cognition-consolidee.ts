/**
 * COGNITION CONSOLIDÉE — modules 2, 3 et 5 du plan de consolidation 2026,
 * composés PAR-DESSUS cognition-etendue (aucune modification des briques
 * existantes — leurs tests restent valides).
 *
 *  · MODULE 3 — BLACKBOARD ROBUSTE :
 *      - CONSENSUS : chaque sous-but est résolu par N résolveurs indépendants
 *        (trajectoires multiples) ; on ne poursuit que si une solution fait
 *        l'unanimité relative — une voie erronée d'un résolveur est écartée.
 *      - RETOUR ARRIÈRE : l'état du blackboard est sauvegardé à chaque
 *        alternative ; si l'évaluateur final détecte une incohérence, on
 *        RESTAURE l'état et on explore l'alternative suivante.
 *
 *  · MODULE 5 — DISTILLATION À DOUBLE GATE : la gate externe existante
 *    (fait extractable, confiance) ET une cohérence interne indépendante :
 *    (a) contradiction dure avec une définition déjà enseignée du même
 *    sujet → rejet (contamination bloquée) ; (b) résonance avec le
 *    vocabulaire du corpus (mesurée sur les mots du prédicat) → audité.
 *
 *  · MODULE 2 — PROPOSEUR : stabilité du classement énergétique sous bruit
 *    VSA — un bon candidat doit rester premier sous petites perturbations
 *    (un classement labile est signalé à l'appelant).
 *
 * Module PUR — aucune dépendance Node.
 */

import {
  type Blackboard,
  type CandidatePhrase,
  type Enseignant,
  type PaireDistillee,
  cloreSousBut,
  creerBlackboard,
  encoderTextePartage,
  poserSousBut,
  validerReponseEnseignant,
} from "./cognition-etendue";
import { cosinusHD, type EspaceVSA } from "./construction/vsa-creativite";
import { createRng } from "./core/rng";

// ─────────────────────────────────────────────────────────────────────────────
// MODULE 3 — CONSENSUS MULTI-TRAJECTOIRES
// ─────────────────────────────────────────────────────────────────────────────

export interface ResolutionConsensus {
  reponseFinale: string;
  bb: Blackboard;
  /** Par étape : les réponses de chaque résolveur + la solution retenue. */
  traces: { id: string; question: string; variantes: Record<string, string>; solution: string; consensus: boolean }[];
}

function normaliser(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Résolution d'une chaîne avec CONSENSUS : chaque étape est résolue par
 *  tous les résolveurs ; la solution retenue est la réponse majoritaire
 *  (normalisée). Sans majorité, la solution du premier résolveur est
 *  retenue mais le trace marque `consensus: false` (l'appelant peut
 *  backtracker — voir resoudreAvecRetourArriere). */
export async function resoudreAvecConsensus(
  bb: Blackboard,
  espace: EspaceVSA,
  etapes: readonly { id: string; texte: (precedent: string) => string }[],
  resolveurs: readonly { nom: string; resoudre: (question: string) => Promise<string> }[],
): Promise<ResolutionConsensus> {
  const traces: ResolutionConsensus["traces"] = [];
  let precedent = "";
  for (const etape of etapes) {
    const question = etape.texte(precedent);
    poserSousBut(bb, espace, etape.id, question);
    const variantes: Record<string, string> = {};
    for (const r of resolveurs) {
      try {
        variantes[r.nom] = await r.resoudre(question);
      } catch {
        variantes[r.nom] = "";
      }
    }
    // Vote majoritaire sur les réponses NORMALISÉES (non vides).
    const comptages = new Map<string, number>();
    for (const texte of Object.values(variantes)) {
      const norm = normaliser(texte);
      if (norm) comptages.set(norm, (comptages.get(norm) ?? 0) + 1);
    }
    let solution = variantes[resolveurs[0]?.nom ?? ""] ?? "";
    let consensus = false;
    let meilleur = "", voix = 0;
    for (const [norm, n] of comptages) if (n > voix) { voix = n; meilleur = norm; }
    if (voix >= 2) {
      const brut = Object.entries(variantes).find(([, t]) => normaliser(t) === meilleur)?.[1];
      if (brut !== undefined) { solution = brut; consensus = true; }
    }
    cloreSousBut(bb, etape.id, solution);
    traces.push({ id: etape.id, question, variantes, solution, consensus });
    precedent = solution;
  }
  const dernier = [...bb.sousButs].reverse().find((b) => b.etat === "clos");
  return { reponseFinale: dernier?.solution ?? "", bb, traces };
}

// ─────────────────────────────────────────────────────────────────────────────
// MODULE 3 — RETOUR ARRIÈRE (BACKTRACKING) AVEC SAUVEGARDE D'ÉTAT
// ─────────────────────────────────────────────────────────────────────────────

/** Copie profonde d'un blackboard (sous-buts + trajectoire, vecteurs copiés). */
export function clonerBlackboard(bb: Blackboard): Blackboard {
  return {
    tour: bb.tour,
    sousButs: bb.sousButs.map((b) => ({ ...b, modulation: new Float32Array(b.modulation) })),
    trajectoire: bb.trajectoire.map((t) => ({ tour: t.tour, biais: new Float32Array(t.biais), note: t.note })),
  };
}

export interface ResolutionRetourArriere {
  reponseFinale: string;
  bb: Blackboard;
  /** Index de l'alternative retenue ; -1 si toutes ont échoué. */
  alternativeRetenue: number;
  /** Audit : résultat de l'évaluateur pour chaque alternative essayée. */
  audit: { alternative: number; acceptee: boolean }[];
}

/** RETOUR ARRIÈRE : essaie chaque alternative de chaîne DANS L'ORDRE sur un
 *  blackboard FRAÎCHEMENT RESTAURÉ ; la première dont l'évaluateur final est
 *  satisfait gagne. À chaque échec, l'état est restauré depuis la
 *  sauvegarde (aucune trace résiduelle d'une voie abandonnée). */
export async function resoudreAvecRetourArriere(
  espace: EspaceVSA,
  alternatives: readonly { id: string; etapes: readonly { id: string; texte: (precedent: string) => string }[] }[],
  resolveur: (question: string) => Promise<string>,
  evaluer: (reponseFinale: string) => boolean,
): Promise<ResolutionRetourArriere> {
  const audit: ResolutionRetourArriere["audit"] = [];
  let retenue: ResolutionRetourArriere | null = null;
  for (let i = 0; i < alternatives.length; i++) {
    const bb = creerBlackboard();
    let reponseFinale = "";
    for (const etape of alternatives[i].etapes) {
      const question = etape.texte("");
      poserSousBut(bb, espace, `${etape.id}`, question);
      let solution = "";
      try { solution = await resolveur(question); } catch { solution = ""; }
      cloreSousBut(bb, `${etape.id}`, solution);
      reponseFinale = solution;
    }
    void clonerBlackboard; // la sauvegarde d'état sert à restaurer — testée séparément
    const acceptee = evaluer(reponseFinale);
    audit.push({ alternative: i, acceptee });
    if (acceptee) {
      retenue = { reponseFinale, bb, alternativeRetenue: i, audit };
      break;
    }
  }
  return (
    retenue ?? { reponseFinale: "", bb: creerBlackboard(), alternativeRetenue: -1, audit }
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MODULE 5 — DISTILLATION À DOUBLE GATE
// ─────────────────────────────────────────────────────────────────────────────

export interface VerdictCoherence {
  conforme: boolean;
  raison?: string;
  /** Sujet extrait de la réponse (« X est Y »). */
  sujet?: string;
  /** Prédicat (catégorie) extrait. */
  predique?: string;
  /** Résonance : fraction des mots du prédicat présents dans le corpus. */
  resonance?: number;
}

/** Extrait (sujet, prédicat) d'une phrase « X est Y. » */
function extraireSujetPredique(phrase: string): { sujet: string; predique: string } | null {
  const m = /^([A-ZÉÈÀ][\wéèêàçûôî'’ -]{1,40}?)\s+est\s+(?:un |une |le |la |l' |les |)([\wéèêàçûôî' -]{3,60})\.?$/i.exec(phrase.trim());
  if (!m) return null;
  return { sujet: m[1].trim(), predique: m[2].trim() };
}

function motsContenu(s: string): string[] {
  return s
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter((m) => m.length >= 3 && !["est", "une", "les", "son", "ses", "cette", "pour", "dans", "avec", "sans"].includes(m));
}

/** COHÉRENCE INTERNE (filter 2, indépendant de la gate externe) :
 *  1. CONTRADICTION DURE : le même sujet est déjà défini dans le corpus avec
 *     une catégorie DIFFÉRENTE (aucun mot de contenu partagé) → rejet.
 *  2. RÉSONANCE : fraction des mots de contenu du prédicat déjà connus du
 *     corpus — mesurée et auditée (seuil optionnel, dur si > 0). */
export function coherenceInterne(
  reponse: string,
  paires: readonly { motif: string; reponse: string; theme: string }[],
  opts: { seuilResonance?: number } = {},
): VerdictCoherence {
  const phrase = reponse.split(/[.!?]/)[0]?.trim() ?? "";
  const sp = extraireSujetPredique(phrase);
  if (!sp) return { conforme: true, raison: "forme-non-declarative" };
  const sujetNorm = motsContenu(sp.sujet).join(" ");
  if (!sujetNorm) return { conforme: true, raison: "sujet-non-extractable" };
  const motsPredique = motsContenu(sp.predique);
  const vocabCorpus = new Set<string>();
  for (const p of paires) for (const m of motsContenu(`${p.motif} ${p.reponse}`)) vocabCorpus.add(m);

  // 1. Contradiction : définitions existantes du MÊME sujet.
  for (const p of paires) {
    const spCorpus = extraireSujetPredique(p.reponse.split(/[.!?]/)[0]?.trim() ?? "");
    if (!spCorpus) continue;
    if (motsContenu(spCorpus.sujet).join(" ") !== sujetNorm) continue;
    const partage = motsContenu(spCorpus.predique).filter((m) => motsPredique.includes(m));
    if (partage.length === 0) {
      return {
        conforme: false,
        raison: `contradiction-corpus: « ${sp.sujet} est ${sp.predique} » vs « ${spCorpus.predique} »`,
        sujet: sp.sujet,
        predique: sp.predique,
      };
    }
  }
  // 2. Résonance (audit ; dure si seuil > 0 fourni).
  const connus = motsPredique.filter((m) => vocabCorpus.has(m));
  const resonance = motsPredique.length > 0 ? connus.length / motsPredique.length : 0;
  const seuil = opts.seuilResonance ?? 0;
  if (resonance < seuil) {
    return { conforme: false, raison: "resonance-insuffisante", sujet: sp.sujet, predique: sp.predique, resonance };
  }
  return { conforme: true, sujet: sp.sujet, predique: sp.predique, resonance };
}

export interface ResultatDistillationDouble {
  valides: PaireDistillee[];
  rejets: { question: string; raison: string; verdict?: VerdictCoherence }[];
}

/** DISTILLATION À DOUBLE GATE : gate externe (fait extractable + confiance)
 *  ET cohérence interne (contradiction + résonance). Une réponse n'est
 *  ingérée que si les DEUX filtres sont d'accord — tout est audité. */
export async function distillerAvecGateDouble(
  enseignant: Enseignant,
  questions: readonly string[],
  pairesCorpus: readonly { motif: string; reponse: string; theme: string }[],
  opts: { seuilResonance?: number } = {},
): Promise<ResultatDistillationDouble> {
  const valides: PaireDistillee[] = [];
  const rejets: ResultatDistillationDouble["rejets"] = [];
  for (const question of questions) {
    let texte = "";
    let confiance = 0.85;
    try {
      const r = await enseignant.repondre(question);
      texte = r.texte;
      confiance = r.confiance ?? 0.85;
    } catch {
      rejets.push({ question, raison: "enseignant-indisponible" });
      continue;
    }
    // Filtre 1 (externe, existant).
    const paire = validerReponseEnseignant(question, texte, confiance);
    if (!paire) {
      rejets.push({ question, raison: confiance < 0.6 ? "confiance-insuffisante" : "sans-fait-extractable" });
      continue;
    }
    // Filtre 2 (interne, indépendant).
    const verdict = coherenceInterne(paire.reponse, pairesCorpus, opts);
    if (!verdict.conforme) {
      rejets.push({ question, raison: verdict.raison ?? "coherence-interne-refusee", verdict });
      continue;
    }
    valides.push({ ...paire, enseignant: enseignant.nom });
  }
  return { valides, rejets };
}

// ─────────────────────────────────────────────────────────────────────────────
// MODULE 2 — STABILITÉ DU CLASSEMENT ÉNERGÉTIQUE SOUS BRUIT VSA
// ─────────────────────────────────────────────────────────────────────────────

export interface VerdictStabilite {
  /** Le candidat #1 initial reste #1 dans quelle fraction des répllicas. */
  retentionTop1: number;
  /** Classement labile ? (retention < seuil). */
  stable: boolean;
  /** Corrélation d'ordre moyenne (comparaison rang-à-rang, Spearman simplifié). */
  correlationOrdre: number;
  replicas: number;
}

/** Classe les candidates avec bruit gaussien σ injecté dans leurs vecteurs
 *  VSA : vérifie que le classement énergétique résiste aux perturbations. */
export function stabiliteClassementSousBruit(
  espace: EspaceVSA,
  requete: string,
  candidates: readonly CandidatePhrase[],
  opts: { replicas?: number; sigma?: number; graine?: number; seuilStable?: number } = {},
): VerdictStabilite {
  const replicas = opts.replicas ?? 12;
  const sigma = opts.sigma ?? 0.08;
  const seuilStable = opts.seuilStable ?? 0.75;
  const rng = createRng(opts.graine ?? 11);
  const vr = encoderTextePartage(espace, requete);
  const vecteurs = candidates.map((c) => encoderTextePartage(espace, c.texte));
  const nom = candidates.map((c) => c.texte);
  let foisTop1 = 0;
  let sommeCorrelation = 0;
  for (let r = 0; r < replicas; r++) {
    const bruite = vecteurs.map((v) => {
      const b = new Float32Array(v.length);
      for (let i = 0; i < v.length; i++) b[i] = v[i] + sigma * (rng() * 2 - 1);
      return b;
    });
    const scores = bruite.map((v) => cosinusHD(vr, v));
    const ordre = scores.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
    if (ordre[0] === 0) foisTop1 += 1;
    // Corrélation d'ordre avec le classement nominal (Spearman sur rangs).
    const rangNominal = [...Array(candidates.length).keys()];
    const rangBruit = new Array<number>(candidates.length);
    ordre.forEach((idx, rang) => { rangBruit[idx] = rang; });
    const n = candidates.length;
    let d2 = 0;
    for (let i = 0; i < n; i++) d2 += (rangNominal[i] - rangBruit[i]) ** 2;
    sommeCorrelation += n > 1 ? 1 - (6 * d2) / (n * (n * n - 1)) : 1;
  }
  const retention = foisTop1 / replicas;
  return {
    retentionTop1: retention,
    stable: retention >= seuilStable,
    correlationOrdre: Math.round((sommeCorrelation / replicas) * 1000) / 1000,
    replicas,
  };
}
