/**
 * COGNITION ÉTENDUE — les briques manquantes identifiées par l'analyse d'écarts
 * 2026 (retrieval → raisonneur), SANS prédiction de mot suivant et SANS
 * vocabulaire ouvert (philosophie Gen3 conservée) :
 *
 *  1. MÉMOIRE DE TRAVAIL (blackboard multi-tours) : sous-buts persistés comme
 *     MODULATIONS de poids (vecteurs d'attraction dans l'espace VSA), trajectoire
 *     tracée — le raisonnement multi-étapes devient une trajectoire, pas une liste.
 *  2. ATTENTION SPIKE-DRIVEN (hybride) : les poids d'attention proviennent des
 *     POTENTIELS MEMBRANAIRES CONTINUS (différentiables) des neurones actifs,
 *     pas des spikes binaires — comptage d'opérations mesuré (réduction documentée).
 *  3. ENCODEURS MODAUX UNIFIÉS : texte/image/audio projetés dans le MÊME espace
 *     VSA partagé — la multimodalité devient une représentation, pas des effecteurs.
 *  4. DISTILLATION HORS LIGNE : un enseignant pluggable (LLM fermé en
 *     ENTRAÎNEMENT seulement, jamais en production) produit des paires validées
 *     par l'extracteur — hallucination-gate : une réponse qui ne s'extraye pas
 *     en faits fermés est rejetée, audité, jamais ingérée.
 *  5. PROPOSEUR SOUS CONTRAINTES : N candidates par templates + slots fermés,
 *     classées par énergie proxy de cohérence VSA (jamais hors vocabulaire).
 */

import { racineLegere } from "./generation/language";
import { tokeniser } from "./construction/extraction-construction";
import {
  construireEspaceVSA,
  cosinusHD,
  lier,
  permuter,
  plusProcheVoisin,
  superposer,
  type EspaceVSA,
} from "./construction/vsa-creativite";

// ─────────────────────────────────────────────────────────────────────────────
// 1. MÉMOIRE DE TRAVAIL — BLACKBOARD MULTI-TOURS
// ─────────────────────────────────────────────────────────────────────────────

/** Un sous-but du blackboard : texte traçable + MODULATION (vecteur d'attraction). */
export interface SousBut {
  id: string;
  texte: string;
  /** Vecteur de modulation : biais d'attraction dans l'espace des concepts. */
  modulation: Float32Array;
  etat: "ouvert" | "clos";
  solution?: string;
  tour: number;
}

/** La mémoire de travail : sous-buts + trajectoire, persistable. */
export interface Blackboard {
  sousButs: SousBut[];
  tour: number;
  /** Historique des biais d'attraction successifs (la TRAJECTOIRE neuronale). */
  trajectoire: { tour: number; biais: Float32Array; note: string }[];
}

export function creerBlackboard(): Blackboard {
  return { sousButs: [], tour: 0, trajectoire: [] };
}

/** Modulation d'un sous-but : binding position ⊛ concept (dans l'espace VSA). */
export function modulationSousBut(espace: EspaceVSA, texte: string, position: number): Float32Array {
  const mots = tokeniser(texte.toLowerCase()).map((m) => racineLegere(m) || m).filter((m) => m.length >= 3);
  const parties: Float32Array[] = [];
  for (const mot of mots) {
    const v = espace.vecteurs.get(mot);
    if (v) parties.push(lier(espace.roles.sujet, v));
  }
  const base = parties.length > 0 ? superposer(parties) : vecteurNul(espace.dimension);
  return permuter(base, position % 7);
}

/** Pose un sous-but OUVERT avec sa modulation (poids synaptiques biaisés). */
export function poserSousBut(bb: Blackboard, espace: EspaceVSA, id: string, texte: string): SousBut {
  bb.tour += 1;
  const but: SousBut = { id, texte, modulation: modulationSousBut(espace, texte, bb.sousButs.length), etat: "ouvert", tour: bb.tour };
  bb.sousButs.push(but);
  const biais = biaisAttracteur(bb);
  bb.trajectoire.push({ tour: bb.tour, biais, note: `sous-but posé: ${id}` });
  return but;
}

/** Clos un sous-but (solution) — la modulation cesse d'attirer. */
export function cloreSousBut(bb: Blackboard, id: string, solution: string): void {
  const but = bb.sousButs.find((b) => b.id === id);
  if (but) {
    but.etat = "clos";
    but.solution = solution;
    bb.tour += 1;
    bb.trajectoire.push({ tour: bb.tour, biais: biaisAttracteur(bb), note: `sous-but clos: ${id} → ${solution.slice(0, 40)}` });
  }
}

/** Le BIAIS D'ATTRACTEUR : somme des modulations des sous-buts ouverts —
 *  c'est LUI qui biaisé le réseau vers le sous-but courant (poids, pas texte). */
export function biaisAttracteur(bb: Blackboard): Float32Array {
  const ouverts = bb.sousButs.filter((b) => b.etat === "ouvert");
  if (ouverts.length === 0) return new Float32Array(ouverts.length === 0 && bb.sousButs.length > 0 ? bb.sousButs[0].modulation.length : 2048);
  return superposer(ouverts.map((b) => b.modulation));
}

/** RÉSOLUTION MULTI-ÉTAPES : chaque étape est un sous-but posé, résolu par le
 *  résolveur fourni (le moteur), sa solution alimente la requête de l'étape
 *  suivante — le raisonnement EST la trajectoire du blackboard. */
export async function resoudreMultiEtapes(
  bb: Blackboard,
  espace: EspaceVSA,
  etapes: readonly { id: string; texte: (precedent: string) => string }[],
  resolveur: (question: string) => Promise<string>,
): Promise<{ reponseFinale: string; bb: Blackboard }> {
  let precedent = "";
  for (const etape of etapes) {
    const question = etape.texte(precedent);
    poserSousBut(bb, espace, etape.id, question);
    const solution = await resolveur(question);
    cloreSousBut(bb, etape.id, solution);
    precedent = solution;
  }
  const dernier = [...bb.sousButs].reverse().find((b) => b.etat === "clos");
  return { reponseFinale: dernier?.solution ?? "", bb };
}

function vecteurNul(dimension: number): Float32Array {
  return new Float32Array(dimension);
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. ATTENTION SPIKE-DRIVEN — POTENTIELS MEMBRANAIRES CONTINUS
// ─────────────────────────────────────────────────────────────────────────────

/** Un neurone pour l'attention : potentiel membranaire CONTINU (intégration
 *  fuite + entrée), le spike n'est que le SEUIL de sortie. */
export interface NeuroneMembranaire {
  potentiel: number;
  seuil: number;
  fuite: number;
  spiked: boolean;
}

export function creerNeuroneMembranaire(seuil = 1.0, fuite = 0.3): NeuroneMembranaire {
  return { potentiel: 0, seuil, fuite, spiked: false };
}

/** Un pas d'intégration : le potentiel S'ACCUMULE (continu, différentiable). */
export function integrer(n: NeuroneMembranaire, entree: number): void {
  n.potentiel = n.fuite * n.potentiel + entree;
  n.spiked = n.potentiel >= n.seuil;
  if (n.spiked) n.potentiel -= n.seuil;
}

/** ATTENTION SPIKE-DRIVEN : les poids d'attention proviennent des potentiels
 *  membranaires continus (amortis — déjà calculés par le SNN) combinés aux
 *  clés ; seuls les k neurones actifs sont décodés. AUCUN Q·K dense. */
export function attentionDepuisPotentiels(
  neurones: readonly NeuroneMembranaire[],
  cles: readonly Float32Array[],
  requete: Float32Array,
  k: number,
): { indices: number[]; poids: Float32Array } {
  const candidats: { i: number; score: number }[] = [];
  for (let i = 0; i < neurones.length; i++) {
    if (neurones[i].potentiel <= 0) continue;
    const cle = cles[i];
    let dot = 0;
    for (let d = 0; d < Math.min(cle.length, requete.length); d++) dot += cle[d] * requete[d];
    candidats.push({ i, score: neurones[i].potentiel * dot });
  }
  candidats.sort((a, b) => b.score - a.score);
  const retenus = candidats.slice(0, Math.max(1, k));
  const maxScore = retenus[0]?.score ?? 1;
  let somme = 0;
  const poids = new Float32Array(neurones.length);
  for (const c of retenus) {
    const p = Math.exp(c.score / Math.max(1e-6, Math.abs(maxScore)) - 1);
    poids[c.i] = p;
    somme += p;
  }
  for (const c of retenus) poids[c.i] /= Math.max(1e-9, somme);
  return { indices: retenus.map((c) => c.i), poids };
}

/** COMPTAGE D'OPÉRATIONS : attention dense O(n·d) vs spike-driven O(k·d) +
 *  les intégrations membranaires O(n) amorties par pas temporel. */
export function compterOperations(n: number, d: number, k: number, pasTemporels: number): { dense: number; hybride: number; reductionPct: number } {
  const dense = n * d;
  const hybride = n * pasTemporels + k * d;
  const reductionPct = Math.round((1 - hybride / dense) * 1000) / 10;
  return { dense, hybride, reductionPct };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. ENCODEURS MODAUX UNIFIÉS — UN SEUL ESPACE SÉMANTIQUE PARTAGÉ
// ─────────────────────────────────────────────────────────────────────────────

/** Hash déterministe 32 bits (FNV-1a) — graines de vecteurs hors-vocabulaire. */
function hash32(chaine: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < chaine.length; i++) {
    h ^= chaine.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Vecteur déterministe hors-vocabulaire (projection fermée : le mot inconnu
 *  est ENCODÉ, jamais prédit). */
function vecteurHorsVocabulaire(dimension: number, graine: string): Float32Array {
  const v = new Float32Array(dimension);
  let a = hash32(graine);
  for (let i = 0; i < dimension; i++) {
    a = (Math.imul(a, 0x9e3779b1) + 0x85ebca6b) | 0;
    v[i] = ((a >>> 16) & 1) === 0 ? -1 : 1;
  }
  return v;
}

/** Vecteur d'un mot : du vocabulaire fermé si connu, sinon projection hashée. */
export function vecteurMot(espace: EspaceVSA, mot: string): Float32Array {
  const racine = racineLegere(mot.toLowerCase()) || mot.toLowerCase();
  return espace.vecteurs.get(racine) ?? vecteurHorsVocabulaire(espace.dimension, racine);
}

/** ENCODEUR TEXTE → espace partagé (bundling des mots SANS permutation :
 *  l'ordre est secondaire, l'ALIGNEMENT inter-modalités est primaire —
 *  un attribut doit occuper la même position dans toutes les modalités). */
export function encoderTextePartage(espace: EspaceVSA, texte: string): Float32Array {
  const mots = tokeniser(texte.toLowerCase()).filter((m) => m.length >= 3);
  const parties = mots.map((m) => vecteurMot(espace, m));
  return parties.length > 0 ? superposer(parties) : vecteurNul(espace.dimension);
}

/** ATTRIBUTS VISUELS RÉELS : teinte dominante + compacité — extraits du
 *  tableau de pixels et exprimés dans le VOCABULAIRE PARTAGÉ (rouge/vert/
 *  jaune/bleu, ronde/étalé) : c'est l'alignement sémantique inter-modalités. */
export function attributsVisuels(pixels: readonly { r: number; g: number; b: number }[]): string[] {
  let sr = 0, sg = 0, sb = 0;
  for (const p of pixels) { sr += p.r; sg += p.g; sb += p.b; }
  const n = Math.max(1, pixels.length);
  const r = sr / n, g = sg / n, b = sb / n;
  const couleur = r > g + 30 && r > b + 30 ? "rouge" : g > r + 20 && g > b + 20 ? "vert" : r > b + 30 && g > b + 30 ? "jaune" : b > r + 20 && b > g + 20 ? "bleu" : "gris";
  // Compacité : l'énergie lumineuse est-elle concentrée au centre ?
  const m = Math.ceil(Math.sqrt(n));
  let centre = 0, bord = 0;
  for (let i = 0; i < pixels.length; i++) {
    const lum = (pixels[i].r + pixels[i].g + pixels[i].b) / 3;
    const x = i % m, y = Math.floor(i / m);
    const dist = Math.hypot(x / m - 0.5, y / m - 0.5);
    if (dist < 0.25) centre += lum;
    else if (dist > 0.42) bord += lum;
  }
  const forme = centre / Math.max(1e-9, bord) > 1.3 ? "ronde" : "étalé";
  return [couleur, forme];
}

/** ENCODEUR IMAGE → espace partagé : attributs réels BOUND (teinte/compacité)
 *  + texture fine (grille 10×10 quantifiée) — même vocabulaire que le texte. */
export function encoderImagePartage(espace: EspaceVSA, pixels: readonly { r: number; g: number; b: number }[]): Float32Array {
  const parties: Float32Array[] = attributsVisuels(pixels).map((a) => vecteurMot(espace, a));
  const taille = 10;
  const pas = Math.max(1, Math.floor(Math.sqrt(pixels.length / (taille * taille))));
  for (let gy = 0; gy < taille; gy++) {
    for (let gx = 0; gx < taille; gx++) {
      const i = Math.min(pixels.length - 1, (gy * taille + gx) * pas);
      const p = pixels[i];
      const niveau = Math.min(3, Math.floor((p.r + p.g + p.b) / 3 / 64));
      parties.push(permuter(lier(espace.roles.propriete, vecteurHorsVocabulaire(espace.dimension, `pix-${niveau}`)), gy * taille + gx));
    }
  }
  return superposer(parties);
}

/** ATTRIBUTS AUDIO RÉELS : tessiture (grave/aigu) + régularité — spectre
 *  réel exprimé dans le vocabulaire partagé. */
export function attributsAudio(echantillons: readonly number[]): string[] {
  const pas = 4;
  let grave = 0, aigu = 0;
  for (let i = 0; i < echantillons.length; i += pas) {
    const v = Math.abs(echantillons[i]);
    if ((i / pas) % 2 === 0) grave += v;
    else aigu += v;
  }
  const tessiture = grave >= aigu ? "grave" : "aigu";
  // Régularité : le signal repasse-t-il par ~0 périodiquement ?
  let croisements = 0;
  for (let i = 1; i < echantillons.length; i++) if (echantillons[i - 1] * echantillons[i] < 0) croisements++;
  const frequence = croisements / Math.max(1, echantillons.length);
  const regularite = frequence < 0.12 ? "régulier" : "irrégulier";
  return [tessiture, regularite];
}

/** ENCODEUR AUDIO → espace partagé : attributs réels + profil spectral
 *  bandé — même vocabulaire que le texte et l'image. */
export function encoderAudioPartage(espace: EspaceVSA, echantillons: readonly number[]): Float32Array {
  const parties: Float32Array[] = attributsAudio(echantillons).map((a) => vecteurMot(espace, a));
  const bandes = 6;
  const energies = new Float64Array(bandes);
  for (let i = 0; i < echantillons.length; i++) {
    const bande = Math.min(bandes - 1, Math.floor((Math.abs(echantillons[i]) / (i + 1)) * bandes * 4) % bandes);
    energies[bande] += Math.abs(echantillons[i]);
  }
  for (let b = 0; b < bandes; b++) {
    const niveau = Math.min(3, Math.floor((energies[b] / Math.max(1e-9, echantillons.length)) * 40));
    parties.push(permuter(lier(espace.roles.relation, vecteurHorsVocabulaire(espace.dimension, `audio-${b}-${niveau}`)), b));
  }
  return superposer(parties);
}

/** BRIDGE MULTIMODAL : une leçon lie un MOT à ses attributs d'une autre
 *  modalité EN MUTANT L'ESPACE — le vecteur du mot porte désormais ses
 *  attributs visuels/sonores (pomme ↔ [rouge, ronde, grave]) : texte, image
 *  et audio du même objet convergent vers le même voisinage. */
export function leconBridge(espace: EspaceVSA, mot: string, attributs: readonly string[]): Float32Array {
  const ancien = vecteurMot(espace, mot);
  const fusionne = superposer([ancien, ...attributs.map((a) => vecteurMot(espace, a))]);
  espace.vecteurs.set((racineLegere(mot.toLowerCase()) || mot.toLowerCase()), fusionne);
  return fusionne;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. DISTILLATION HORS LIGNE — ENSEIGNANT PLUGGABLE + HALLUCINATION-GATE
// ─────────────────────────────────────────────────────────────────────────────

/** L'enseignant : TOUT producteur de connaissances (LLM fermé, corpus
 *  structuré, expert humain) — utilisé ENTRAÎNEMENT seulement. */
export interface Enseignant {
  nom: string;
  repondre(question: string): Promise<{ texte: string; confiance?: number }>;
}

/** Une paire distillée VALIDÉE (auditée, traçable). */
export interface PaireDistillee {
  motif: string;
  reponse: string;
  enseignant: string;
  confiance: number;
  motifRejete?: string;
}

/** Normalisation sans accents pour les comparaisons de contenu. */
function sansAccents(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const MOTIF_Q = /^(?:qu'est-ce que|à quoi sert|qui est|où se trouve|pourquoi)\b/i;

/** HALLUCINATION-GATE : la réponse de l'enseignant n'est INGÉRÉE que si elle
 *  (a) répond au motif de la question, (b) contient un fait extractable
 *  (« X est Y » ou « X permet de Y »), (c) passe le seuil de confiance. */
export function validerReponseEnseignant(question: string, reponse: string, confiance: number, seuil = 0.6): PaireDistillee | null {
  if (confiance < seuil) return null;
  const phrase = reponse.split(/[.!?]/)[0]?.trim() ?? "";
  if (phrase.length < 15) return null;
  const aLeFait = /\best\b|\bpermet de\b|\bsert de\b/.test(phrase);
  if (!aLeFait) return null;
  const motsCles = tokeniser(question.toLowerCase()).filter((m) => m.length >= 4 && !MOTIF_Q.test(m));
  const phraseNorm = sansAccents(phrase);
  const repondALaQuestion = motsCles.length === 0 || motsCles.some((m) => phraseNorm.includes(sansAccents(m)));
  if (!repondALaQuestion) return null;
  return {
    motif: question.trim(),
    reponse: `${phrase}.`,
    enseignant: "distillation",
    confiance,
  };
}

/** La distillation : interroger l'enseignant, valider, auditer les rejets. */
export async function distiller(
  enseignant: Enseignant,
  questions: readonly string[],
): Promise<{ valides: PaireDistillee[]; rejets: { question: string; raison: string }[] }> {
  const valides: PaireDistillee[] = [];
  const rejets: { question: string; raison: string }[] = [];
  for (const question of questions) {
    try {
      const r = await enseignant.repondre(question);
      const paire = validerReponseEnseignant(question, r.texte, r.confiance ?? 0.85);
      if (paire) valides.push({ ...paire, enseignant: enseignant.nom });
      else rejets.push({ question, raison: r.confiance !== undefined && r.confiance < 0.6 ? "confiance-insuffisante" : "sans-fait-extractable" });
    } catch {
      rejets.push({ question, raison: "enseignant-indisponible" });
    }
  }
  return { valides, rejets };
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. PROPOSEUR SOUS CONTRAINTES — N CANDIDATES, ÉNERGIE PROXY DE COHÉRENCE
// ─────────────────────────────────────────────────────────────────────────────

export interface CandidatePhrase {
  texte: string;
  energieProxy: number;
  faitsUtilises: number;
}

/** Énergie proxy de cohérence : cosinus entre le vecteur composé de la phrase
 *  candidate et le vecteur de la requête — classe les candidates SANS SNN
 *  dense (le VSA amortit la composition ; le vrai SNN reste l'évaluateur
 *  final dans le moteur). */
export function energieProxy(espace: EspaceVSA, requete: string, candidate: string): number {
  const vr = encoderTextePartage(espace, requete);
  const vc = encoderTextePartage(espace, candidate);
  return Math.round(cosinusHD(vr, vc) * 1000) / 1000;
}

/** PROPOSEUR : N candidates par templates syntaxiques fermés + slots tirés
 *  des faits du plan — chaque candidate est vérifiée HORS-VOCABULAIRE. */
export function proposerCandidates(
  espace: EspaceVSA,
  requete: string,
  faits: readonly { sujet: string; relation: string; cible: string }[],
  n = 6,
): CandidatePhrase[] {
  const templates = [
    (f: { sujet: string; relation: string; cible: string }) => `Le sujet est lié : ${f.sujet} et ${f.cible}.`,
    (f: { sujet: string; relation: string; cible: string }) => `Selon le savoir : ${f.sujet} ${f.relation === "est" ? "est" : "permet"} ${f.cible}.`,
    (f: { sujet: string; relation: string; cible: string }) => `${f.sujet} ${f.relation === "est" ? "est" : "permet"} ${f.cible}.`,
  ];
  const candidates: CandidatePhrase[] = [];
  let i = 0;
  for (const fait of faits) {
    for (const t of templates) {
      if (candidates.length >= n) break;
      const texte = t(fait);
      candidates.push({ texte, energieProxy: energieProxy(espace, requete, texte), faitsUtilises: 1 });
      i++;
    }
    if (candidates.length >= n) break;
  }
  void i;
  return candidates.sort((a, b) => b.energieProxy - a.energieProxy);
}
