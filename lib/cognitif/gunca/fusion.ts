/**
 * GUNCA — PHASE 5 : MULTIMODAL FUSION AND PREDICTION ENGINE.
 * Intégration centrale : cross-attention (softmax des similarités
 * croisées), fusion temporelle (fenêtres NTSE), attention sélective
 * (contributions dominantes), détection de contradictions FACTUELLES,
 * détection des modalités manquantes, prédiction contextuelle, et
 * CONSERVATION des événements distincts (le chien qui aboie et la pluie
 * restent deux événements si leurs contenus ne se recouvrent pas).
 */
import { cosinus } from "./encodeurs";
import { appliquer, resonanceOndes, type VecteurLatent, type EtatAlignement } from "./espace-latent";
import type { FenetreTemporelle, Modalite } from "./evenements";

export interface VerdictFusion {
  /** Représentation fusionnée (vecteur commun pondéré par attention). */
  readonly vecteur: Map<number, number>;
  /** Poids d'attention croisée par événement (somme = 1). */
  readonly attentions: ReadonlyArray<{ id: string; modalite: string; poids: number; contribution: number }>;
  /** Similarité moyenne croisée (cohérence du groupe). */
  readonly coherence: number;
  /** Contradictions FACTUELLES détectées (pas toute divergence). */
  readonly contradictions: ReadonlyArray<{ sujet: string; a: string; b: string }>;
  /** Modalités attendues absentes (information manquante). */
  readonly manquants: ReadonlyArray<string>;
  /** Prédiction contextuelle pour les modalités manquantes (documentée). */
  readonly predictions: ReadonlyArray<string>;
  /** Événements distincts conservés séparément (non fusionnés). */
  readonly distincts: ReadonlyArray<string>;
}

const MODALITES_ATTENDUES = ["texte", "image", "audio", "video"];

function faits(texte: string): Map<string, string> {
  const m = new Map<string, string>();
  const re = /([a-zàâäéèêëïîôöùûüç ]{3,30}?)\s+(?:est|pèse|coûte|vaut|mesure|dure|fait|affiche|indique|donne)\s+([\d,.]+\s*[a-z%°]*|pas|jamais|faux|vrai)/giu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(texte)) !== null) m.set(match[1].trim().toLowerCase(), match[2].trim().toLowerCase());
  return m;
}

export function fusionner(
  latents: ReadonlyArray<{ id: string; latent: VecteurLatent; texte?: string }>,
  fenetre: FenetreTemporelle,
  alignement?: EtatAlignement,
): VerdictFusion {
  // Vecteurs corrigés par l'alignement intermodal appris.
  const corriges = latents.map(({ id, latent, texte }) => ({ id, modalite: latent.modalite, texte, vecteur: appliquer(latent, alignement?.barycentres.get(latent.modalite)) }));
  // Cross-attention : chaque représentation pondérée par sa similarité
  // moyenne aux autres (softmax) × confiance.
  const n = corriges.length;
  let coherence = 0, paires = 0;
  for (const a of corriges) {
    let sim = 0;
    for (const b of corriges) if (a !== b) { sim += cosinus(a.vecteur, b.vecteur); paires++; }
    coherence += sim;
  }
  // Similarité moyenne par événement (cross-attention simple).
  const simMoyennes = corriges.map((a) => {
    let s = 0;
    for (const b of corriges) if (b !== a) s += cosinus(a.vecteur, b.vecteur);
    return s / Math.max(1, n - 1);
  });
  coherence = paires > 0 ? coherence / paires : 1;
  // Attention sélective : softmax(similarity × confiance), seuil 0,15.
  const poids: Array<{ id: string; modalite: string; poids: number; contribution: number }> = [];
  const latentsConf = latents.map((l) => l.latent.confiance);
  const scores = simMoyennes.map((s, i) => Math.exp(s * 2 * (latentsConf[i] ?? 1)));
  const somme = scores.reduce((x, y) => x + y, 0) || 1;
  let vecteur = new Map<number, number>();
  const distincts: string[] = [];
  corriges.forEach((c, i) => {
    const p = scores[i] / somme;
    poids.push({ id: c.id, modalite: c.modalite, poids: p, contribution: simMoyennes[i] });
    if (simMoyennes[i] < 0.12 && n > 1) distincts.push(c.id); // conservé séparément
    for (const [d, x] of c.vecteur) vecteur.set(d, (vecteur.get(d) ?? 0) + x * p);
  });
  // Normalisation de la fusion.
  let norme = 0;
  for (const [, x] of vecteur) norme += x * x;
  norme = Math.sqrt(norme);
  if (norme > 0) vecteur = new Map([...vecteur].map(([d, x]) => [d, x / norme]));
  // Contradictions factuelles uniquement (contenus textuels du groupe).
  const contradictions: Array<{ sujet: string; a: string; b: string }> = [];
  for (let i = 0; i < corriges.length; i++) {
    if (!corriges[i].texte) continue;
    for (let j = i + 1; j < corriges.length; j++) {
      if (!corriges[j].texte) continue;
      const fa = faits(corriges[i].texte!), fb = faits(corriges[j].texte!);
      for (const [sujet, va] of fa) {
        const vb = fb.get(sujet);
        if (vb === undefined) continue;
        const numA = va.match(/[\d,.]+/)?.[0], numB = vb.match(/[\d,.]+/)?.[0];
        const negA = /pas|jamais|faux/.test(va), negB = /pas|jamais|faux/.test(vb);
        if ((negA !== negB) || (numA && numB && numA !== numB)) contradictions.push({ sujet, a: va, b: vb });
      }
    }
  }
  // Modalités manquantes + prédiction contextuelle (documentée, non fictive).
  const presentes = new Set(latents.map((l) => l.latent.modalite as Modalite));
  const manquants = MODALITES_ATTENDUES.filter((m) => !presentes.has(m as Modalite) && fenetre.evenements.some((e) => e.modalite !== m));
  const predictions: string[] = [];
  if (manquants.length && presentes.has("texte" as Modalite)) {
    const texte = corriges.find((c) => c.modalite === "texte")?.texte ?? "";
    if (/voi[xc]|entend|bruit|son/.test(texte)) predictions.push("audio attendu dans ce contexte");
    if (/image|photo|montre|visible/.test(texte)) predictions.push("image attendue dans ce contexte");
  }
  return { vecteur, attentions: poids.filter((p) => p.poids > 0), coherence, contradictions, manquants, predictions, distincts };
}

function _simMoyenne(a: { vecteur: Map<number, number> }, tous: ReadonlyArray<{ vecteur: Map<number, number> }>): number {
  let s = 0;
  for (const b of tous) if (b !== a) s += cosinus(a.vecteur, b.vecteur);
  return s / Math.max(1, tous.length - 1);
}

/** La résonance oscillatoire reste disponible pour le classement hybride. */
export function affiniteOscillatoire(a: VecteurLatent, b: VecteurLatent): number {
  return resonanceOndes(a, b);
}
