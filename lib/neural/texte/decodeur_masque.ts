/**
 * DÉCODEUR TEXTE SOUS CONTRAINTE LEXICALE STRICTE (tâche 4 du plan géants).
 *
 * Petit décodeur étudiant conditionné par le vocabulaire FERMÉ V :
 *
 *   · La couche de sortie possède EXACTEMENT |V| unités — un token hors V est
 *     architecturalement IMPOSSIBLE (l'équivalent du masque binaire : les
 *     logits hors V n'existent pas, donc logit = -∞ par construction).
 *   · Distillation sous contrainte : la fonction projeterHorsVocabulaire
 *     redistribue la masse que le professeur met sur des tokens hors V vers
 *     les tokens autorisés les plus proches SÉMANTIQUEMENT (similarité VSA)
 *     — la masse est conservée, le support reste ⊆ V.
 *   · Abstention honnête : token <abs> émis quand la confiance est basse.
 *   · Traçabilité : chaque génération porte un traceId déterministe.
 *
 * Entraînement : auto-supervision next-token sur corpus local (hors ligne),
 * descente de gradient déterministe (graine fixe). Les poids peuvent être
 * quantifiés par lib/neural/compression/quantification (INT8/INT4/2-bit).
 * Module PUR — aucune dépendance Node, aucun réseau.
 */
import { hashChaine, type Triplet } from "@/lib/neural/feedback/coherence";
import { HRR } from "@/lib/neural/vsa-comparatif";

/** Token d'abstention honnête (toujours dans V). */
export const ABSTENTION = "<abs>";

/** Tokeniseur déterministe : minuscules, mots avec apostrophes et accents. */
export function tokeniser(texte: string): string[] {
  return texte.toLowerCase().split(/[^a-zàâäéèêëîïôöùûüç0-9']+/).filter((t) => t.length > 0 && t !== "'");
}

export interface Vocabulaire {
  readonly jetons: readonly string[];
  readonly index: ReadonlyMap<string, number>;
  /** Vecteur VSA (HRR) de chaque token — base de la projection sémantique.
   *  Vecteur de token = superposition des vecteurs de ses TRIGRAMMES : la
   *  similarité VSA reflète la morphologie partagée (un quasi-mot projette
   *  vers le mot réel le plus proche), pas un hasard de hash. */
  readonly vecteurs: readonly Float32Array[];
  readonly dimension: number;
}

/** Encodeur de token par trigrammes (déterministe, mémoïsé) — partagé par
 *  le vocabulaire ET la projection des tokens hors V (même espace VSA). */
export function construireEncodeurToken(opts: { d?: number; graine?: number } = {}): (jeton: string) => Float32Array {
  const d = opts.d ?? 96;
  const graine = opts.graine ?? 7;
  const memoTri = new Map<string, Float32Array>();
  const memoJetons = new Map<string, Float32Array>();
  const vecteurTri = (t: string): Float32Array => {
    let v = memoTri.get(t);
    if (!v) {
      v = HRR.aleatoire(d, (hashChaine(`tri:${t}`) ^ graine) >>> 0);
      memoTri.set(t, v);
    }
    return v;
  };
  return (jeton: string): Float32Array => {
    const memo = memoJetons.get(jeton);
    if (memo) return memo;
    const somme = new Float32Array(d);
    const forme = `#${jeton}#`;
    for (let i = 0; i + 3 <= forme.length; i++) {
      const tri = vecteurTri(forme.slice(i, i + 3));
      for (let k = 0; k < d; k++) somme[k] += tri[k];
    }
    const norme = Math.hypot(...somme) || 1;
    for (let k = 0; k < d; k++) somme[k] /= norme;
    memoJetons.set(jeton, somme);
    return somme;
  };
}

/** Construit V depuis des textes (+ <abs>) — déterministe (graine fixe). */
export function construireVocabulaire(textes: readonly string[], opts: { d?: number; graine?: number } = {}): Vocabulaire {
  const d = opts.d ?? 96;
  const graine = opts.graine ?? 7;
  const ensemble = new Set<string>([ABSTENTION]);
  for (const t of textes) for (const jeton of tokeniser(t)) ensemble.add(jeton);
  const jetons = [...ensemble].sort();
  const index = new Map(jetons.map((j, i) => [j, i] as const));
  const encodeur = construireEncodeurToken({ d, graine });
  const vecteurs = jetons.map(encodeur);
  return { jetons, index, vecteurs, dimension: d };
}

export interface Distribution {
  /** (jeton, probabilité) — peut contenir des tokens HORS V (professeur). */
  readonly paires: readonly (readonly [string, number])[];
}

/**
 * DISTILLATION SOUS CONTRAINTE LEXICALE — mécanisme clé.
 * Le professeur peut proposer des tokens hors V : leur masse est
 * redirigée vers les tokens autorisés les plus proches sémantiquement
 * (similarité VSA sur les embeddings de V), au prorata des k meilleurs.
 * Garanties (testées) : masse conservée (±1e-6), support ⊆ V.
 */
export function projeterHorsVocabulaire(
  distrib: Distribution,
  V: Vocabulaire,
  opts: { k?: number; temperature?: number } = {},
): { paires: [string, number][]; masseHorsV: number; jetonsHorsV: string[] } {
  const k = opts.k ?? 3;
  const temperature = opts.temperature ?? 0.35;
  const masse: number[] = new Array(V.jetons.length).fill(0);
  const horsV: string[] = [];
  let masseHorsV = 0;
  for (const [jeton, p] of distrib.paires) {
    const i = V.index.get(jeton);
    if (i !== undefined) {
      masse[i] += p;
      continue;
    }
    horsV.push(jeton);
    masseHorsV += p;
    // Le token hors V est encodé dans le MÊME espace trigrammes que V —
    // sa similarité VSA reflète la morphologie partagée (quasi-mot → mot).
    const encodeur = construireEncodeurToken({ d: V.dimension, graine: 7 });
    const vh = encodeur(jeton.toLowerCase());
    const sims = V.vecteurs.map((v, j) => ({ j, s: HRR.similarite(vh, v) })).sort((a, b) => b.s - a.s).slice(0, k);
    const poidsBruts = sims.map((x) => Math.exp(x.s / temperature));
    const somme = poidsBruts.reduce((a, b) => a + b, 0) || 1;
    sims.forEach((x, r) => { masse[x.j] += (p * poidsBruts[r]) / somme; });
  }
  return { paires: masse.map((m, j) => [V.jetons[j], m] as [string, number]).filter(([, m]) => m > 0), masseHorsV, jetonsHorsV: horsV };
}

export interface GenerationMasquee {
  readonly texte: string;
  readonly jetons: readonly string[];
  readonly traceId: string;
  /** Confiance moyenne des jetons émis (hors <abs>). */
  readonly confiance: number;
  readonly abstenu: boolean;
}

export interface OptsDecodeur {
  fenetre?: number;
  graine?: number;
  seuilAbstention?: number;
}

interface OptsComplètes { fenetre: number; graine: number; seuilAbstention: number }

export class DecodeurMasque {
  readonly V: Vocabulaire;
  private readonly fenetre: number;
  private readonly graine: number;
  private readonly seuilAbstention: number;
  private W: Float32Array; // |V| × d — couche de sortie FERMÉE sur V
  private b: Float32Array; // |V|

  constructor(V: Vocabulaire, opts: OptsDecodeur = {}) {
    this.V = V;
    this.fenetre = opts.fenetre ?? 3;
    this.graine = opts.graine ?? 42;
    this.seuilAbstention = opts.seuilAbstention ?? 0;
    // Initialisation déterministe (petite gaussienne).
    const r = this.prng(this.graine);
    this.W = new Float32Array(V.jetons.length * V.dimension);
    this.b = new Float32Array(V.jetons.length);
    for (let i = 0; i < this.W.length; i++) this.W[i] = (r() - 0.5) * 0.02;
  }

  private prng(graine: number): () => number {
    let a = graine >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = ((t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t) >>> 0;
      return t / 4294967296;
    };
  }

  /** Contexte : moyenne des embeddings de la fenêtre précédente. */
  private contexte(jetons: readonly string[]): Float32Array {
    const h = new Float32Array(this.V.dimension);
    let n = 0;
    for (let t = Math.max(0, jetons.length - this.fenetre); t < jetons.length; t++) {
      const i = this.V.index.get(jetons[t]);
      if (i === undefined) continue; // token hors V : ignoré au contexte
      const v = this.V.vecteurs[i];
      for (let k = 0; k < h.length; k++) h[k] += v[k];
      n++;
    }
    if (n > 0) for (let k = 0; k < h.length; k++) h[k] /= n;
    return h;
  }

  /** Logits sur les SEULES unités de V (aucune unité hors V n'existe). */
  private logits(h: Float32Array): Float32Array {
    const n = this.V.jetons.length;
    const z = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      let s = this.b[j];
      const base = j * this.V.dimension;
      for (let k = 0; k < this.V.dimension; k++) s += this.W[base + k] * h[k];
      z[j] = s;
    }
    return z;
  }

  /** Distribution de prédiction pour le token suivant (softmax sur V). */
  distributionSuivante(contexte: readonly string[]): { jetons: readonly string[]; probas: Float32Array } {
    const z = this.logits(this.contexte(contexte));
    const max = Math.max(...z);
    const exp = z.map((v) => Math.exp(v - max));
    const somme = exp.reduce((a, b) => a + b, 0);
    for (let i = 0; i < exp.length; i++) exp[i] /= somme;
    return { jetons: this.V.jetons, probas: exp };
  }

  /** ENTRAÎNEMENT (hors ligne) : cross-entropy next-token sur des séquences.
   *  SGD par paire (mise à jour immédiate) + EARLY STOPPING par snapshot du
   *  meilleur état (l'interférence entre paires dégrade après le minimum —
   *  banc : 25 époques à lr 0.1 bat 40 époques à lr 0.08). Un gradient
   *  moyenné par époque diluerait chaque cible rare par N paires. */
  entrainer(sequences: readonly string[][], opts: { epoques?: number; lr?: number; patience?: number } = {}): { perteInitiale: number; perteFinale: number; epoques: number; paires: number; meilleurPassage: number } {
    const epoques = opts.epoques ?? 120;
    const lr = opts.lr ?? 0.1;
    const patience = opts.patience ?? 20;
    // Pré-calcul des (contexte → cible) avec SURÉCHANTILLONNAGE des cibles
    // rares : l'auto-copie des tokens fréquents (articles, « est ») fournit
    // des centaines de paires par époque, l'association sujet → catégorie une
    // seule — sans curriculum, elle ne perce jamais le bruit (banc mesuré).
    const dfCible = new Map<number, number>();
    const bruts: { h: Float32Array; c: number }[] = [];
    for (const seq of sequences) {
      const jetons = seq.map((j) => (this.V.index.has(j) ? j : ABSTENTION)); // hors V → <abs> (jamais appris hors V)
      for (let t = 1; t < jetons.length; t++) {
        bruts.push({ h: this.contexte(jetons.slice(0, t)), c: this.V.index.get(jetons[t]) ?? this.V.index.get(ABSTENTION)! });
        dfCible.set(bruts[bruts.length - 1].c, (dfCible.get(bruts[bruts.length - 1].c) ?? 0) + 1);
      }
    }
    const hs: Float32Array[] = [];
    const cibles: number[] = [];
    for (const p of bruts) {
      const k = Math.min(4, 1 + Math.floor(3 * (1 - (dfCible.get(p.c) ?? 1) / bruts.length)));
      for (let r = 0; r < k; r++) { hs.push(p.h); cibles.push(p.c); }
    }
    const perte = (): number => {
      let p = 0;
      for (let i = 0; i < hs.length; i++) {
        const z = this.logits(hs[i]);
        const max = Math.max(...z);
        let somme = 0;
        for (let j = 0; j < z.length; j++) { z[j] = Math.exp(z[j] - max); somme += z[j]; }
        p -= Math.log(z[cibles[i]] / somme);
      }
      return p / hs.length;
    };
    const perteInitiale = perte();
    const nV = this.V.jetons.length;
    const d = this.V.dimension;
    // Snapshot du meilleur état (early stopping).
    let meilleur = perteInitiale;
    let meilleurPassage = 0;
    let depuisMeilleur = 0;
    let snapshotW = Float32Array.from(this.W);
    let snapshotB = Float32Array.from(this.b);
    for (let ep = 0; ep < epoques; ep++) {
      for (let i = 0; i < hs.length; i++) {
        const z = this.logits(hs[i]);
        const max = Math.max(...z);
        let somme = 0;
        for (let j = 0; j < nV; j++) { z[j] = Math.exp(z[j] - max); somme += z[j]; }
        const h = hs[i];
        const cible = cibles[i];
        for (let j = 0; j < nV; j++) {
          const g = lr * (z[j] / somme - (j === cible ? 1 : 0)); // dz = p − onehot
          if (Math.abs(g) < 1e-7) continue;
          const off = j * d;
          this.b[j] -= g;
          for (let k = 0; k < d; k++) this.W[off + k] -= g * h[k];
        }
      }
      const perteEp = perte();
      if (perteEp < meilleur - 1e-4) {
        meilleur = perteEp;
        meilleurPassage = ep + 1;
        depuisMeilleur = 0;
        snapshotW = Float32Array.from(this.W);
        snapshotB = Float32Array.from(this.b);
      } else if (++depuisMeilleur >= patience) break; // early stopping
    }
    this.W = snapshotW;
    this.b = snapshotB;
    const perteFinale = perte();
    return { perteInitiale, perteFinale, epoques: meilleurPassage || epoques, paires: hs.length, meilleurPassage };
  }

  /** GÉNÉRATION : échantillonnage masqué (support ⊆ V, jamais hors V).
   *  Abstention honnête si la confiance du meilleur token est trop basse. */
  generer(amorce: readonly string[], opts: { maxJetons?: number; temperature?: number; graine?: number; arretSur?: (jeton: string) => boolean } = {}): GenerationMasquee {
    const maxJetons = opts.maxJetons ?? 12;
    const temperature = opts.temperature ?? 0;
    const r = this.prng((opts.graine ?? this.graine) ^ hashChaine(amorce.join("|")));
    const produits: string[] = [...amorce];
    const emis: string[] = [];
    let confianceSomme = 0;
    let abstenu = false;
    for (let t = 0; t < maxJetons; t++) {
      const { probas } = this.distributionSuivante(produits);
      let jeton: string;
      let proba: number;
      if (temperature <= 0) {
        let meilleur = 0;
        for (let j = 1; j < probas.length; j++) if (probas[j] > probas[meilleur]) meilleur = j;
        jeton = this.V.jetons[meilleur];
        proba = probas[meilleur];
      } else {
        const exp = probas.map((p) => Math.pow(p, 1 / temperature));
        const somme = exp.reduce((a, b) => a + b, 0);
        let x = r() * somme;
        let j = 0;
        for (; j < exp.length - 1 && x > exp[j]; j++) x -= exp[j];
        jeton = this.V.jetons[j];
        proba = probas[j];
      }
      if (proba < this.seuilAbstention) {
        jeton = ABSTENTION;
        proba = this.V.index.has(ABSTENTION) ? this.seuilAbstention : proba;
        abstenu = true;
        emis.push(jeton);
        break;
      }
      if (jeton === ABSTENTION) { emis.push(jeton); abstenu = true; break; }
      if (opts.arretSur?.(jeton)) break;
      produits.push(jeton);
      emis.push(jeton);
      confianceSomme += proba;
    }
    const utiles = emis.filter((j) => j !== ABSTENTION).length;
    const traceId = `${hashChaine(`${amorce.join("|")}::${emis.join("|")}::${this.graine}`).toString(16).padStart(8, "0")}`;
    return {
      texte: emis.join(" "),
      jetons: emis,
      traceId,
      confiance: utiles > 0 ? confianceSomme / utiles : 0,
      abstenu: abstenu || utiles === 0,
    };
  }

  /** Score d'une continuation (log-prob moyenne, teacher forcing) — pour les
   *  benchmarks à choix multiples. Les tokens hors V sont sautés au contexte. */
  scoreContinuation(contexte: readonly string[], continuation: readonly string[]): number {
    const jetons = continuation.map((j) => (this.V.index.has(j) ? j : ABSTENTION));
    let somme = 0;
    let n = 0;
    const produit = [...contexte];
    for (const cible of jetons) {
      const { probas } = this.distributionSuivante(produit);
      const i = this.V.index.get(cible)!;
      somme += Math.log(Math.max(probas[i], 1e-12));
      n++;
      produit.push(cible);
    }
    return n > 0 ? somme / n : 0;
  }

  /** Empreinte des poids (traçabilité versionnée). */
  empreintePoids(): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < this.W.length; i += 97) h = Math.imul(h ^ Math.round(this.W[i] * 1e4), 0x01000193) >>> 0;
    return h.toString(16);
  }

  /** Exposition des poids pour la quantification (socle 5.2). */
  poidsW(): Float32Array {
    return this.W;
  }

  /** Biais de la couche de sortie (journalisation des poids distillés). */
  poidsB(): Float32Array {
    return this.b;
  }

  /** Réinjecte des poids (poids quantifiés déquantifiés, poids distillés). */
  remplacerW(w: Float32Array): void {
    if (w.length !== this.W.length) throw new Error("taille-poids-invalide");
    this.W = w;
  }
}

/** Extrait les triplets de faits d'une réponse au format corpus — utilitaire
 *  pour réinjecter un artefact TEXTE dans la boucle de cohérence (socle 5.3). */
export function tripletsDeReponse(motif: string, reponse: string): Triplet[] {
  const mQ = /Qu'est-ce que (?:la |le |l')?([\w'çéèêàûôî-]+) \?/.exec(motif);
  const sujet = (mQ?.[1] ?? motif).toLowerCase();
  const phrases = reponse.split(/[.!?]/).map((p) => p.trim()).filter(Boolean);
  const triplets: Triplet[] = [];
  const mEst = /^(L[ae']?\s?[\w'çéèêàûôî-]+|[\w'çéèêàûôî-]+)\s+est\s+(.+)$/i.exec(phrases[0] ?? "");
  if (mEst) triplets.push({ sujet, relation: "est", objet: mEst[2].toLowerCase() });
  const mPermet = /^(L[ae']?\s?[\w'çéèêàûôî-]+|[\w'çéèêàûôî-]+)\s+permet de\s+(.+)$/i.exec(phrases[1] ?? "");
  if (mPermet) triplets.push({ sujet: mPermet[1].toLowerCase(), relation: "permet", objet: mPermet[2].toLowerCase() });
  return triplets;
}
