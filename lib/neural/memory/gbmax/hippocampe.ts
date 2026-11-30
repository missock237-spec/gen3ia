/**
 * GBMA-X — MODULE B : HIPPOCAMPAL MEMORY ENGINE (circuits simulés).
 * DG (dentate) : encodage DISTINCTIF — séparation de motifs mesurable.
 * CA3 : réseau associatif + complétion de motifs (avec garde-fous).
 * CA1 : comparateur — différences et contradictions (heuristique
 * documentée ; le dépôt expose aussi coherenceInterne dans
 * lib/neural/cognition-consolidee.ts, branchable au même contrat).
 * EG (entorhinal gateway) : porte standard entre encodeur et moteur.
 */
import { renforcerHebbian, connecter, croitreNeurone, integrerEntree, type ReseauNeural } from "./neurones";

// ─── Dentate : encodage distinctif ─────────────────────────────────────
export interface RepresentationDentate {
  readonly empreinte: string;      // empreinte unique du souvenir
  readonly tokens: ReadonlyArray<string>; // tokens + expansion de contexte
  readonly vecteur: Map<number, number>;  // vecteur épars 256 dims (FNV)
  readonly neurones: readonly number[];   // neurones concept créés/activés
}

function hash32(texte: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < texte.length; i++) { h ^= texte.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/** Vecteur épars déterministe 256 dims (hash FNV par token, sans dépendance). */
export function vectoriser(tokens: ReadonlyArray<string>): Map<number, number> {
  const v = new Map<number, number>();
  for (const t of tokens) {
    const h = hash32(t.toLowerCase());
    const dim = h % 256;
    const signe = ((h >>> 8) & 1) === 0 ? 1 : -1;
    v.set(dim, (v.get(dim) ?? 0) + signe);
  }
  return v;
}

export function cosinus(a: Map<number, number>, b: Map<number, number>): number {
  let pa = 0, pb = 0, dot = 0;
  for (const [, v] of a) pa += v * v;
  for (const [, v] of b) pb += v * v;
  for (const [d, v] of a) { const w = b.get(d); if (w !== undefined) dot += v * w; }
  if (pa === 0 || pb === 0) return 0;
  return dot / Math.sqrt(pa * pb);
}

/** DG : tokens + empreinte unique + expansion → SÉPARATION de motifs. */
export function encoderDentate(reseau: ReseauNeural, texte: string, domaine: string, indexConcepts: Map<string, number>): RepresentationDentate {
  const base = texte.toLowerCase().normalize("NFC").split(/[^a-zàâäéèêëïîôöùûüç0-9]+/iu).filter((t) => t.length > 2);
  const empreinte = `dg${hash32(texte).toString(16)}`;
  const tokens = [...base, empreinte, `theme:${domaine}`];
  // Neurones concept : réutiliser ceux existants, sinon croissance mesurée.
  const neurones: number[] = [];
  for (const t of new Set(base)) {
    let id = indexConcepts.get(t);
    if (id === undefined) {
      const n = croitreNeurone(reseau, domaine, 60 + (hash32(t) % 80), (hash32(t) % 628) / 100, "concept");
      if (!n) continue;
      id = n.id;
      indexConcepts.set(t, id);
    }
    neurones.push(id);
  }
  // Activation événementielle des neurones du souvenir (encodage rapide).
  for (const id of neurones) integrerEntree(reseau, id, 1.0);
  // Liaisons co-occurrence Hebbian (associations d'encodage).
  for (let i = 0; i + 1 < neurones.length; i++) {
    connecter(reseau, neurones[i], neurones[i + 1], 0.5);
    renforcerHebbian(reseau, neurones[i], neurones[i + 1]);
  }
  return { empreinte, tokens, vecteur: vectoriser(tokens), neurones };
}

// ─── CA3 : réseau associatif ───────────────────────────────────────────
/** Lie deux représentations (association conceptuelle, renforcement Hebbian). */
export function associerCA3(reseau: ReseauNeural, a: RepresentationDentate, b: RepresentationDentate, force = 0.4): void {
  for (const na of a.neurones.slice(0, 8)) {
    for (const nb of b.neurones.slice(0, 8)) {
      if (na === nb) continue;
      connecter(reseau, na, nb, force);
      renforcerHebbian(reseau, na, nb, 0.04);
    }
  }
}

/** Complétion de motif : tokens partiels → tokens complétés depuis les
 *  neurones activés par résonance (garde-fou : max 8 ajouts, confiance requise). */
export function completerCA3(reseau: ReseauNeural, partiels: ReadonlyArray<string>, indexConcepts: Map<string, number>, lexiqueParNeurone: Map<number, string>): string[] {
  const actives = new Set<number>();
  for (const t of partiels) {
    const id = indexConcepts.get(t.toLowerCase());
    if (id !== undefined) {
      // Réactivation événementielle (rappel = réactivation).
      if (integrerEntree(reseau, id, 0.9)) actives.add(id);
      else actives.add(id);
    }
  }
  const ajouts = new Set<string>();
  for (const id of actives) {
    const sortants = reseau.sortants.get(id);
    if (!sortants) continue;
    for (const [cible, s] of sortants) {
      if (s.poids > 0.45 && !partiels.includes(lexiqueParNeurone.get(cible) ?? "")) {
        const mot = lexiqueParNeurone.get(cible);
        if (mot && ajouts.size < 8) ajouts.add(mot);
      }
    }
  }
  return [...ajouts];
}

// ─── CA1 : comparateur ─────────────────────────────────────────────────
export interface VerdictCA1 {
  readonly similarite: number;
  readonly contradictions: ReadonlyArray<{ sujet: string; a: string; b: string }>;
  readonly coherent: boolean;
}

/** Compare deux contenus : similarité + contradictions simples (faits numériques
 *  ou négatifs sur un même sujet). Heuristique documentée, mesurable. */
export function comparerCA1(contenuA: string, contenuB: string, vecA: Map<number, number>, vecB: Map<number, number>): VerdictCA1 {
  const similarite = cosinus(vecA, vecB);
  const faits = (texte: string): Map<string, string> => {
    const m = new Map<string, string>();
    const re = /([a-zàâäéèêëïîôöùûüç ]{3,30}?)\s+(?:est|fait|pèse|coûte|vaut|mesure|dure)\s+([\d,.]+\s*[a-z%°]*|pas|jamais|faux|vrai)/giu;
    let match: RegExpExecArray | null;
    while ((match = re.exec(texte)) !== null) m.set(match[1].trim().toLowerCase(), match[2].trim().toLowerCase());
    return m;
  };
  const fa = faits(contenuA), fb = faits(contenuB);
  const contradictions: Array<{ sujet: string; a: string; b: string }> = [];
  for (const [sujet, valA] of fa) {
    const valB = fb.get(sujet);
    if (valB === undefined) continue;
    const negA = /pas|jamais|faux/.test(valA), negB = /pas|jamais|faux/.test(valB);
    const numA = valA.match(/[\d,.]+/)?.[0], numB = valB.match(/[\d,.]+/)?.[0];
    if ((negA !== negB) || (numA && numB && numA !== numB)) contradictions.push({ sujet, a: valA, b: valB });
  }
  return { similarite, contradictions, coherent: contradictions.length === 0 };
}
