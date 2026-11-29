/**
 * BOUCLE DE RÉTROACTION SNN (socle commun 5.3).
 *
 * Après chaque génération (vidéo, image, audio, texte), l'artefact est
 * réinjecté dans le SNN sous la MÊME grammaire de faits que le plan
 * sémantique (entités + triplets sujet ⊛ relation ⊛ objet ⊛ position) et
 * comparé à lui :
 *
 *   Requête → [SNN : plan sémantique VSA] → décodeur étudiant → artefact
 *                                                   ↓
 *            [faits extraits de l'artefact] → énergie de cohérence →
 *            accepté / rejeté (seuil calé PAR MESURE, pas postulé).
 *
 * L'énergie combine :
 *  · la similarité plan ↔ signature (ressemblance globale) ;
 *  · le taux de récupération des triplets par débinder du rôle positionnel
 *    puis cleanup (argmax) parmi les triplets du plan (contenu).
 *
 * Module PUR — aucune dépendance Node, aucun réseau. Graine fixe :
 * reproductible. Famille VSA paramétrable (HRR par défaut ; l'étude
 * comparative recommande FHRR redondant à SNR difficile — le choix est
 * mesuré, laissé au client).
 */
import { type FamilleVsa, HRR } from "@/lib/neural/vsa-comparatif";

/** Hash FNV-1a déterministe (seed des vecteurs de concepts, traceId). */
export function hashChaine(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface Triplet {
  sujet: string;
  relation: string;
  objet: string;
}

export interface PlanSemantique {
  readonly entites: readonly string[];
  readonly relations: readonly Triplet[];
  readonly vecteur: Float32Array;
  readonly dimension: number;
  readonly famille: string;
}

/** Un artefact est réinjecté sous forme de faits — le parseur
 *  (texte, image, audio) est de la responsabilité de la modalité. */
export interface ArtefactFait {
  readonly type: string;
  readonly entites: readonly string[];
  readonly relations: readonly Triplet[];
}

export interface OptsVsa {
  d?: number;
  graine?: number;
  famille?: FamilleVsa;
}

interface OptsComplètes extends Required<OptsVsa> {}

function optsCompletes(opts: OptsVsa = {}): OptsComplètes {
  return { d: opts.d ?? 256, graine: opts.graine ?? 42, famille: opts.famille ?? HRR };
}

function normaliser(v: Float32Array): Float32Array {
  const norme = Math.hypot(...v) || 1;
  const out = new Float32Array(v.length);
  for (let k = 0; k < v.length; k++) out[k] = v[k] / norme;
  return out;
}

/** Vecteur d'un concept — déterministe (hash du nom ⊕ graine). */
function vecteurConcept(nom: string, o: OptsComplètes): Float32Array {
  return o.famille.aleatoire(o.d, (hashChaine(nom.toLowerCase()) ^ o.graine) >>> 0);
}

/** Rôle positionnel de l'action i (ordre des actions). */
function vecteurPosition(i: number, o: OptsComplètes): Float32Array {
  return o.famille.aleatoire(o.d, (o.graine ^ (0x9e3779b9 + Math.imul(i + 1, 0x85ebca6b))) >>> 0);
}

/** Vecteur du triplet sujet ⊛ relation ⊛ objet (normalisé). */
function vecteurTriplet(t: Triplet, o: OptsComplètes): Float32Array {
  return normaliser(o.famille.lier(o.famille.lier(vecteurConcept(t.sujet, o), vecteurConcept(t.relation, o)), vecteurConcept(t.objet, o)));
}

const MEME_PLAN = new WeakMap<PlanSemantique, OptsComplètes>();

/** Encode un plan sémantique OU une signature d'artefact : superposition des
 *  entités + des triplets liés à leur position. Même grammaire pour les deux. */
export function encoderFaits(
  entites: readonly string[],
  relations: readonly Triplet[],
  opts: OptsVsa = {},
): PlanSemantique {
  const o = optsCompletes(opts);
  const v = new Float32Array(o.d);
  for (const e of entites) {
    const ve = normaliser(vecteurConcept(e, o));
    for (let k = 0; k < o.d; k++) v[k] += ve[k];
  }
  relations.forEach((t, i) => {
    const positionnee = normaliser(o.famille.lier(vecteurTriplet(t, o), vecteurPosition(i, o)));
    for (let k = 0; k < o.d; k++) v[k] += positionnee[k];
  });
  const plan: PlanSemantique = {
    entites, relations, vecteur: normaliser(v), dimension: o.d, famille: o.famille.nom,
  };
  MEME_PLAN.set(plan, o);
  return plan;
}

/** Alias sémantique : le plan sémantique SNN de la requête. */
export const encoderPlan = encoderFaits;

/** Signature de spikes d'un artefact : mêmes faits, même encodeur. */
export function signatureSpikesArtefact(artefact: ArtefactFait, opts: OptsVsa = {}): Float32Array {
  return encoderFaits(artefact.entites, artefact.relations, opts).vecteur;
}

export interface MesureCoherence {
  /** Énergie de cohérence ∈ [0, 1] — 0 = parfaitement cohérent. */
  energie: number;
  /** Similarité normalisée plan ↔ signature ∈ [0, 1]. */
  similarite: number;
  /** Taux de triplets du plan récupérés dans la signature ∈ [0, 1]. */
  recuperation: number;
}

/** Énergie de cohérence : ressemblance globale + récupération du contenu
 *  (débinder du rôle positionnel, cleanup par argmax parmi les triplets du
 *  plan — la position i doit ramener le triplet i). */
export function energieCoherence(plan: PlanSemantique, signature: Float32Array, opts: OptsVsa = {}): MesureCoherence {
  const o = MEME_PLAN.get(plan) ?? optsCompletes(opts);
  const famille = o.famille;
  const similarite = Math.max(0, Math.min(1, famille.similarite(plan.vecteur, signature)));
  let retrouvees = 0;
  for (let i = 0; i < plan.relations.length; i++) {
    const proj = famille.lier(signature, famille.inverser(vecteurPosition(i, o)));
    let meilleurIdx = 0;
    let meilleur = -Infinity;
    for (let j = 0; j < plan.relations.length; j++) {
      const s = famille.similarite(proj, vecteurTriplet(plan.relations[j], o));
      if (s > meilleur) { meilleur = s; meilleurIdx = j; }
    }
    if (meilleurIdx === i) retrouvees++;
  }
  const recuperation = plan.relations.length > 0 ? retrouvees / plan.relations.length : similarite;
  const energie = Math.max(0, Math.min(1, 1 - (similarite + recuperation) / 2));
  return { energie, similarite, recuperation };
}

export interface VerdictArtefact extends MesureCoherence {
  accepte: boolean;
  raison: "coherent" | "energie-trop-haute";
  /** Identifiant de traçabilité — relie l'artefact à son plan (reproductible). */
  traceId: string;
}

/** Vérification finale : l'artefact est accepté si son énergie de cohérence
 *  reste sous le seuil (calé par mesure sur les deux distributions). */
export function verifierArtefact(
  plan: PlanSemantique,
  artefact: ArtefactFait,
  opts: OptsVsa & { seuil?: number } = {},
): VerdictArtefact {
  const signature = signatureSpikesArtefact(artefact, opts);
  const m = energieCoherence(plan, signature, opts);
  const seuil = opts.seuil ?? 0.5;
  const accepte = m.energie <= seuil;
  const empreinte = hashChaine(`${JSON.stringify(plan.relations)}::${artefact.type}::${JSON.stringify(artefact.relations)}`);
  const traceId = `${empreinte.toString(16).padStart(8, "0")}-${Math.round(m.energie * 1000).toString(16).padStart(3, "0")}`;
  return { ...m, accepte, raison: accepte ? "coherent" : "energie-trop-haute", traceId };
}
