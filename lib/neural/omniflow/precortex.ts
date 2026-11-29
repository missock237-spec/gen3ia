/**
 * PRÉ-CORTEX SNN — première étape d'OmniFlowRuntime (budget < 5 ms mesuré).
 *
 * Le SNN ne génère plus directement les médias : il AGIT COMME ROUTEUR
 * D'INTENTION. En une passe LÉGÈRE et sans mutation (capturerSnapshot est
 * une lecture pure de l'état APPRIS) :
 *   1. intention (texte / image / audio / vidéo) par détection lexicale ;
 *   2. snnConfidence = couverture d'encodage RÉELLE du prompt par le SNN
 *      (tokens connus du cerveau / tokens totaux — mesuré, pas postulé) ;
 *   3. contexte RAG = fenêtre hippocampe (mémoire de travail récente) ;
 *   4. faits attendus si le prompt correspond à une paire du corpus
 *      supervisé (base de l'auto-critique de cohérence côté texte).
 *
 * Module PUR — aucune dépendance Node, aucun réseau. Déterministe (graine).
 */
import { capturerSnapshot, type NeuralSnapshot } from "@/lib/neural/generation/snapshot";
import type { ReseauNeuronalGen3 } from "@/lib/neural/core/network";
import type { HippocampusMemory } from "@/lib/neural/memory/hippocampus";
import { DOMAINES, motsClesReponse, paireDe, SANS_ACCENTS, type PaireApprise } from "@/scripts/corpus-supervise";
import { hashChaine } from "@/lib/neural/feedback/coherence";
import type { LatentPlan, Modality } from "./types";

/** Corpus aplati pour la détection de faits attendus. */
const CORPUS: PaireApprise[] = DOMAINES.flatMap((d) => d.entrees.map((e) => paireDe(e.motif, d.nom)));

const MOT_CLES_MODALITE: Array<[Modality, string[]]> = [
  ["image", ["image", "dessine", "visuel", "illustration", "peins"]],
  ["video", ["video", "vidéo", "clip", "animation", "film"]],
  ["audio", ["audio", "son", "voix", "musique", "parle"]],
  ["text", ["question", "explique", "qu'est-ce", "pourquoi", "comment", "qui"]],
];

/** Intention par mots-clés (ordre de priorité média > texte). */
export function detecterIntention(prompt: string): Modality {
  const p = prompt.toLowerCase();
  for (const [modalite, mots] of MOT_CLES_MODALITE) {
    if (mots.some((m) => p.includes(m))) return modalite;
  }
  return "text";
}

/** Triplets de faits attendus pour un motif du corpus : (motif, "attend",
 *  mot-clé substantif de la réponse) — même grammaire que la boucle de
 *  cohérence et le banc décodeur ; jusqu'à 3 mots-clés les plus distinctifs. */
export function faitsDeReponse(motif: string, reponse: string): Array<{ sujet: string; relation: string; objet: string }> {
  return motsClesReponse(reponse).slice(0, 3).map((c) => ({ sujet: motif.toLowerCase(), relation: "attend", objet: c.toLowerCase() }));
}

/** Paire du corpus attendue pour ce prompt (null si hors corpus). */
export function paireAttendue(prompt: string): PaireApprise | null {
  const p = SANS_ACCENTS(prompt).toLowerCase().replace(/\s*\?$/, "").trim();
  for (const paire of CORPUS) {
    if (SANS_ACCENTS(paire.motif).toLowerCase().replace(/\s*\?$/, "").trim() === p) return paire;
  }
  return null;
}

export interface DepsPrecortex {
  reseau: ReseauNeuronalGen3;
  hippocampe: HippocampusMemory;
  graine?: number;
}

/** Construit le plan latent en < 5 ms (mesuré dans le banc). */
export function planifier(prompt: string, deps: DepsPrecortex): LatentPlan {
  const debut = performance.now();
  // 1. Snapshot SNN — lecture pure de l'état APPRIS (aucun cycle exécuté).
  const snapshot: NeuralSnapshot = capturerSnapshot(deps.reseau, prompt);
  // 2. Confiance = couverture d'encodage réelle : tokens du prompt que le
  //    SNN a effectivement mappés sur des neurones.
  const snnConfidence = snapshot.tokens.length > 0
    ? Math.min(1, snapshot.neuronTokens.length / snapshot.tokens.length)
    : 0;
  // 3. RAG : fenêtre hippocampe (mémoire de travail à court terme).
  const contexte = deps.hippocampe.getContextString();
  const ragContext = contexte.length > 0 ? contexte.split("\n").filter(Boolean).slice(-4) : [];
  // 4. Faits attendus (corpus) — alimente l'auto-critique de cohérence.
  const paire = paireAttendue(prompt);
  const faits = paire ? faitsDeReponse(paire.motif, paire.reponse) : [];
  const latencePrecortexMs = performance.now() - debut;
  return {
    requestId: `omni-${hashChaine(`${prompt}::${Date.now()}`).toString(16).padStart(8, "0")}`,
    intent: detecterIntention(prompt),
    snnConfidence,
    ragContext,
    faits,
    seed: (deps.graine ?? 42) ^ hashChaine(prompt),
    latencePrecortexMs,
  };
}
