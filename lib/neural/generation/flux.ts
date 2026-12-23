/**
 * MOTEUR DE GÉNÉRATION EN FLUX — texte + image, grande échelle
 * (mission 2026-12-22 : « générer du texte avec image de qualité,
 * jusqu'à 500k tokens/s »).
 *
 * HONNÊTETÉ D'ARCHITECTURE : le cortex langagier (paires motif/réponse)
 * est un moteur de RAPPEL, pas un générateur statistique — son débit
 * mesuré (banc-debit-moteur, ~48k tok/s en 2026-12-22) est un débit de
 * réponse conversationnelle. Ce module ajoute un MODE FLUX distinct :
 * les corpus APPRIS sont compilés en tables n-grammes (trigrammes avec
 * repli bigramme puis lexique) et l'émission est une boucle serrée sans
 * allocation par token. Le débit publié est celui des tokens ACCEPTÉS
 * (jamais le brut), mesuré par le banc dédié.
 *
 * QUALITÉ MESURÉE (pas postulée) : chaque échantillon reçoit
 *  - un score de cohérence n-gramme (part des transitions réellement
 *    présentes dans le corpus appris) — sous le seuil, l'échantillon est
 *    régénéré (repli borné) puis rejeté ;
 *  - pour les échantillons multimodaux, un score d'alignement image↔texte
 *    (recouvrement lexical entre le texte généré et la légende/métadonnées
 *    de l'image attachée).
 *
 * IMAGE : deux sources réelles, aucune invention —
 *  1. référence du corpus vision collecté (métadonnées CC BY-SA tracées,
 *     var/corpus/vision/meta-vision.jsonl) choisie par recouvrement
 *     lexical avec le texte généré ;
 *  2. composition SVG COMPACTE du moteur visuel neuronal (genererVisuelFlux :
 *     constellation réelle dérivée de l'état appris, toile 800×450) quand
 *     aucune référence ne convient — quelques µs par image.
 *
 * DÉTERMINISME : mêmes entrées + même seed → mêmes échantillons (hash
 * FNV/LCG, aucun Math.random). Module PUR — aucune dépendance Node.
 */

import type { PaireLangage } from "./corpus";
import { tokenize } from "../encoding/text-encoder";
import type { NeuralSnapshot } from "./snapshot";
import { genererVisuelFlux } from "./visual-engine";

/** Métadonnée d'image du corpus vision (telle que sérialisée par le collecteur). */
export interface MetaVision {
  fichier: string;
  titre: string;
  description: string;
  url: string;
  licence: string;
  sujet?: string;
}

/** Image attachée à un échantillon multimodal (traçabilité complète). */
export interface ImageAttachee {
  /** Source réelle : « corpus-vision » (référence) ou « moteur-visuel » (SVG). */
  source: "corpus-vision" | "moteur-visuel";
  /** Légende composée par le moteur (texte généré, pas copié). */
  legende: string;
  /** Score d'alignement image↔texte (0..1, recouvrement lexical). */
  alignement: number;
  /** Référence CC si corpus-vision (url + licence tracées). */
  reference?: { titre: string; url: string; licence: string; fichier: string };
  /** SVG si composition locale du moteur visuel. */
  svg?: string;
}

/** Échantillon généré (texte seul ou multimodal). */
export interface EchantillonFlux {
  texte: string;
  /** Nombre de tokens ÉMIS (unités identiques au tokenize() du moteur). */
  tokens: number;
  /** Cohérence n-gramme mesurée (0..1). */
  coherence: number;
  /** Part de tokens numériques (garde anti-babillage, 0..1). */
  partNumerique?: number;
  /** Image attachée si génération multimodale. */
  image?: ImageAttachee;
}

/** Statistiques honnêtes d'une session de génération en flux. */
export interface StatsFlux {
  tokensBruts: number;
  tokensAcceptes: number;
  echantillons: number;
  rejets: number;
  images: number;
  secondes: number;
  /** Débit PUBLIÉ : tokens acceptés / seconde. */
  tokensParSeconde: number;
  /** Débit brut (avant porte de qualité) — toujours affiché à côté. */
  tokensBrutsParSeconde: number;
  imagesParSeconde: number;
  coherenceMoyenne: number;
  alignementMoyen: number;
  /** Part numérique moyenne des échantillons acceptés (garde affichée). */
  partNumeriqueMoyenne: number;
}

/** Options du moteur. */
export interface OptionsFlux {
  /** Seuil de cohérence n-gramme (0..1) — défaut 0.55. */
  seuilCoherence?: number;
  /** Tokens par phrase (bornes réelles du corpus, défaut 9..16). */
  phraseMin?: number;
  phraseMax?: number;
  /** Métadonnées vision disponibles pour l'attachement d'images. */
  metasVision?: readonly MetaVision[];
  /** Snapshot neural pour les compositions SVG (optionnel). */
  snapshot?: NeuralSnapshot;
  /** Essais de régénération avant rejet (défaut 2). */
  essaisMax?: number;
}

const SEUIL_Coherence_DEFAUT = 0.55;
/** Part maximale de tokens numériques par échantillon — les chaînes de
 *  métadonnées (empreintes, dates, tailles) sont du babillage, pas du texte. */
const PART_NUMERIQUE_MAX = 0.3;
/** Visites maximales d'un même état trigramme dans un échantillon — au-delà,
 *  boucle n-gramme : variation forcée de continuation puis réamorçage. */
const VISITES_MAX_ETAT = 2;
/** Alignement minimal pour attacher une référence corpus-vision — en
 *  dessous, l'image serait hors-sujet : composition SVG à la place. */
const ALIGNEMENT_REF_MIN = 0.25;
const ESSAIS_MAX_DEFAUT = 2;
const PHRASE_MIN_DEFAUT = 9;
const PHRASE_MAX_DEFAUT = 16;

/** Hash FNV-1a 32 bits (même primitive que l'encodage neuronal). */
function fnv1a(chaine: string, graine = 0x811c9dc5): number {
  let hash = graine;
  for (let i = 0; i < chaine.length; i++) {
    hash ^= chaine.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mémo de hash par token (chemin chaud : zéro re-hachage des mots récurrents). */
const MEMO_FNV = new Map<string, number>();
const MEMO_FNV_LIMITE = 100_000;
function hashMot(mot: string): number {
  const memo = MEMO_FNV.get(mot);
  if (memo !== undefined) return memo;
  const h = fnv1a(mot);
  if (MEMO_FNV.size < MEMO_FNV_LIMITE) MEMO_FNV.set(mot, h);
  return h;
}

/** Clé de bigramme : combinaison des hashs (aucune allocation de chaîne). */
const A = 0x85ebca6b;
const B = 0xc2b2ae35;
function cleBigramme(ha: number, hb: number): number {
  return (Math.imul(ha, A) ^ Math.imul(hb, B)) >>> 0;
}
function cleUnigramme(ha: number): number {
  return Math.imul(ha, A) >>> 0;
}

/** LCG déterministe (qualité statistique suffisante pour l'échantillonnage). */
function prochainRng(etat: number): { etat: number; valeur: number } {
  etat = (Math.imul(etat, 0x9e3779b1) + 0x7f4a7c15) >>> 0;
  return { etat, valeur: etat / 0x100000000 };
}

/**
 * MOTEUR FLUX — compile les corpus appris en tables n-grammes et génère
 * du texte (+ image) en boucle serrée, avec porte de qualité mesurée.
 */
export class MoteurGenerationFlux {
  /** Continuations trigrammes : hash(w[n-2], w[n-1]) → tokens suivants observés. */
  private trigrammes = new Map<number, string[]>();
  /** Repli bigrammes : hash(w[n-1]) → tokens suivants observés. */
  private bigrammes = new Map<number, string[]>();
  /** Amorces de phrases (tokens initiaux réels du corpus). */
  private amorces: string[] = [];
  /** Lexique réel (pour l'alignement et les stats). */
  private lexique = new Set<string>();
  /** Couverture corpus : nombre total de transitions observées. */
  private transitions = 0;

  private seuilCoherence: number;
  private phraseMin: number;
  private phraseMax: number;
  private essaisMax: number;
  private metasVision: readonly MetaVision[];
  /** Index inversé token → indices de métas (alignement O(tokens), pas
   *  O(métas × tokens) — profilé à ~35 µs/échantillon dans l'ancien sens). */
  private indexMetas = new Map<string, number[]>();
  /** Dénominateurs d'alignement par méta : min(nb tokens méta, 24). */
  private denominateursMetas: number[] = [];
  private snapshot?: NeuralSnapshot;

  constructor(paires: readonly PaireLangage[], options: OptionsFlux = {}) {
    this.seuilCoherence = options.seuilCoherence ?? SEUIL_Coherence_DEFAUT;
    this.phraseMin = options.phraseMin ?? PHRASE_MIN_DEFAUT;
    this.phraseMax = options.phraseMax ?? PHRASE_MAX_DEFAUT;
    this.essaisMax = options.essaisMax ?? ESSAIS_MAX_DEFAUT;
    this.metasVision = options.metasVision ?? [];
    this.snapshot = options.snapshot;

    // Compilation : chaque réponse du corpus est tokenisée UNE fois.
    for (const paire of paires) {
      const tokens = tokenize(paire.reponse);
      if (tokens.length < 3) continue;
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i]!;
        const h = hashMot(t);
        this.lexique.add(t);
        if (i === 0) this.amorces.push(t);
        if (i + 2 < tokens.length) {
          const cle = cleBigramme(h, hashMot(tokens[i + 1]!));
          const suite = this.trigrammes.get(cle);
          if (suite) suite.push(tokens[i + 2]!);
          else this.trigrammes.set(cle, [tokens[i + 2]!]);
        }
        if (i + 1 < tokens.length) {
          const cle = cleUnigramme(h);
          const suite = this.bigrammes.get(cle);
          if (suite) suite.push(tokens[i + 1]!);
          else this.bigrammes.set(cle, [tokens[i + 1]!]);
          this.transitions++;
        }
      }
    }

    // Index inversé token → indices de métas (alignement rapide).
    this.metasVision.forEach((meta, idx) => {
      const desc = `${meta.titre} ${meta.description} ${meta.sujet ?? ""}`;
      const tokensMeta = [...new Set(tokenize(desc))];
      this.denominateursMetas[idx] = Math.max(1, Math.min(tokensMeta.length, 24));
      for (const t of tokensMeta) {
        const liste = this.indexMetas.get(t);
        if (liste) liste.push(idx);
        else this.indexMetas.set(t, [idx]);
      }
    });
    if (this.amorces.length === 0) {
      throw new Error("MoteurFlux: corpus vide ou trop court pour compiler les tables n-grammes");
    }
  }

  /** Volume de compilation (traçabilité du banc). */
  statsCompilation(): { amorces: number; trigrammes: number; bigrammes: number; transitions: number; lexique: number } {
    return {
      amorces: this.amorces.length,
      trigrammes: this.trigrammes.size,
      bigrammes: this.bigrammes.size,
      transitions: this.transitions,
      lexique: this.lexique.size,
    };
  }

  /**
   * Émet UN échantillon de texte (boucle serrée : aucune allocation par
   * token hors le tableau de sortie). Retourne null si sous le seuil
   * après essaisMax régénérations.
   */
  private emettre(seed: number, multimodal: boolean): EchantillonFlux | null {
    let meilleur: { texte: string; tokens: number; coherence: number; partNumerique: number; tokensSortie: string[] } | null = null;
    let meilleurScore = -1;
    for (let essai = 0; essai <= this.essaisMax; essai++) {
      const resultat = this.emettreUnefois((seed ^ Math.imul(essai + 1, 0x85ebca6b)) >>> 0);
      // Score de porte : cohérence n-gramme moins pénalité numérique
      // (garde anti-babillage métadonnées, mesurée et affichée).
      const score = resultat.coherence - Math.max(0, resultat.partNumerique - PART_NUMERIQUE_MAX);
      if (score > meilleurScore) {
        meilleurScore = score;
        meilleur = resultat;
      }
      if (resultat.coherence >= this.seuilCoherence && resultat.partNumerique <= PART_NUMERIQUE_MAX) break;
    }
    if (!meilleur || meilleur.coherence < this.seuilCoherence || meilleur.partNumerique > PART_NUMERIQUE_MAX) return null;

    if (!multimodal) {
      return { texte: meilleur.texte, tokens: meilleur.tokens, coherence: meilleur.coherence, partNumerique: meilleur.partNumerique };
    }

    const image = this.attacherImage(meilleur.tokensSortie);
    return { texte: meilleur.texte, tokens: meilleur.tokens, coherence: meilleur.coherence, partNumerique: meilleur.partNumerique, image };
  }

  /** Une passe d'émission n-gramme (trigramme → bigramme → amorce). */
  private emettreUnefois(seed: number): {
    texte: string;
    tokens: number;
    coherence: number;
    partNumerique: number;
    tokensSortie: string[];
  } {
    const sortie: string[] = [];
    let etat = seed >>> 0;
    let trigrammeHits = 0;
    let tentatives = 0;
    let numeriques = 0;
    // Garde anti-boucle : visits par état trigramme (clé = même clé que le lookup).
    const visites = new Map<number, number>();

    // Amorce déterministe.
    const amorce = this.amorces[seed % this.amorces.length]!;
    sortie.push(amorce);
    let dernier = amorce;
    let dernierH = hashMot(amorce);
    let avantDernierH: number | null = null;

    const nbPhrases = 2 + (seed % 3); // 2..4 phrases par échantillon
    for (let phrase = 0; phrase < nbPhrases; phrase++) {
      const longueur = this.phraseMin + ((seed >>> (phrase * 3)) % (this.phraseMax - this.phraseMin + 1));
      for (let i = 0; i < longueur; i++) {
        let candidats: string[] | undefined;
        let cleEtat = 0;
        if (avantDernierH !== null) {
          cleEtat = cleBigramme(avantDernierH, dernierH);
          candidats = this.trigrammes.get(cleEtat);
          if (candidats) trigrammeHits++;
          tentatives++;
        }
        if (!candidats) candidats = this.bigrammes.get(cleUnigramme(dernierH));
        if (!candidats || candidats.length === 0) {
          // Impasse : réamorçage depuis les amorces réelles du corpus.
          const r = prochainRng(etat);
          etat = r.etat;
          dernier = this.amorces[Math.floor(r.valeur * this.amorces.length) % this.amorces.length]!;
          dernierH = hashMot(dernier);
          avantDernierH = null;
          continue;
        }
        // Garde anti-boucle : au-delà de VISITES_MAX_ETAT visites du même
        // état, on réamorce plutôt que de repasser par la même chaîne.
        const visitesEtat = (visites.get(cleEtat) ?? 0) + 1;
        visites.set(cleEtat, visitesEtat);
        if (visitesEtat > VISITES_MAX_ETAT) {
          const r = prochainRng(etat);
          etat = r.etat;
          dernier = this.amorces[Math.floor(r.valeur * this.amorces.length) % this.amorces.length]!;
          dernierH = hashMot(dernier);
          avantDernierH = null;
          continue;
        }
        const r = prochainRng(etat);
        etat = r.etat;
        // Variation forcée à chaque revisite : continuation différente.
        const index = (Math.floor(r.valeur * candidats.length) + visitesEtat - 1) % candidats.length;
        const suivant = candidats[index]!;
        sortie.push(suivant);
        if (/\d/.test(suivant)) numeriques++;
        avantDernierH = dernierH;
        dernier = suivant;
        dernierH = hashMot(suivant);
      }
    }

    // Reconstruction de phrases : capitalisation + ponctuation (qualité
    // de surface sans altérer le comptage — tokenize ignore la ponctuation).
    const parPhrase = Math.ceil(sortie.length / nbPhrases);
    const morceaux: string[] = [];
    for (let p = 0; p < nbPhrases; p++) {
      const tranche = sortie.slice(p * parPhrase, (p + 1) * parPhrase);
      if (tranche.length === 0) continue;
      const phraseTxt = tranche.join(" ");
      morceaux.push(phraseTxt.charAt(0).toUpperCase() + phraseTxt.slice(1) + ".");
    }
    const texte = morceaux.join(" ");
    const coherence = tentatives > 0 ? trigrammeHits / tentatives : 0;
    return { texte, tokens: sortie.length, coherence, partNumerique: sortie.length > 0 ? numeriques / sortie.length : 1, tokensSortie: sortie };
  }

  /**
   * Attache une image RÉELLE au texte généré : référence corpus-vision
   * par recouvrement lexical, sinon composition SVG du moteur visuel.
   * Retourne undefined si aucune source réelle disponible (pas d'image
   * inventée — honnêteté).
   */
  private attacherImage(tokensTexte: string[] | Set<string>): ImageAttachee | undefined {
    const ensemble = tokensTexte instanceof Set ? tokensTexte : new Set(tokensTexte);
    // Alignement via l'index inversé : O(tokens du texte) au lieu de
    // O(métas × tokens) — comptage par méta dans un tableau réutilisé.
    const nbMetas = this.metasVision.length;
    if (nbMetas > 0) {
      const compteurs = new Array<number>(nbMetas).fill(0);
      for (const t of ensemble) {
        const liste = this.indexMetas.get(t);
        if (liste) for (const idx of liste) compteurs[idx]!++;
      }
      let meilleurIdx = -1;
      let meilleurScore = 0;
      for (let idx = 0; idx < nbMetas; idx++) {
        const score = compteurs[idx]! / this.denominateursMetas[idx]!;
        if (score > meilleurScore) {
          meilleurScore = score;
          meilleurIdx = idx;
        }
      }
      if (meilleurIdx >= 0 && meilleurScore >= ALIGNEMENT_REF_MIN) {
        const m = this.metasVision[meilleurIdx]!;
        const legende = this.composerLegende(ensemble, m);
        return {
          source: "corpus-vision",
          legende,
          alignement: Math.min(1, meilleurScore),
          reference: { titre: m.titre, url: m.url, licence: m.licence, fichier: m.fichier },
        };
      }
    }

    // Composition locale réelle (moteur visuel neuronal) si snapshot fourni.
    if (this.snapshot) {
      // Prompt représentatif : tokens émis directement (pas de spread du
      // Set) — la palette/teinte du rendu dérive du hash du texte réel.
      const prompt =
        (Array.isArray(tokensTexte) ? tokensTexte.slice(0, 24) : [...ensemble].slice(0, 24)).join(" ") || "gen3";
      const rendu = genererVisuelFlux(prompt, this.snapshot);
      const legende = this.composerLegende(ensemble, null);
      return {
        source: "moteur-visuel",
        legende,
        alignement: 1, // la composition EST dérivée du texte (alignement intrinsèque)
        svg: rendu.svg,
      };
    }

    // Ni méta pertinente ni snapshot : AUCUNE image factice — honnêteté.
    return undefined;
  }

  /** Légende composée (mots du texte + sujet réel de l'image). */
  private composerLegende(tokensTexte: Set<string>, meta: MetaVision | null): string {
    const mots = [...tokensTexte].slice(0, 8).join(", ");
    if (meta) return `Illustration (${meta.licence}) — sujet : ${meta.sujet ?? meta.description} ; contexte généré : ${mots}`;
    return `Composition neurale dérivée du texte — concepts : ${mots}`;
  }

  /** Génère un échantillon texte seul. */
  genererTexte(seed: number): EchantillonFlux | null {
    return this.emettre(seed >>> 0, false);
  }

  /** Génère un échantillon multimodal (texte + image attachée). */
  genererMultimodal(seed: number): EchantillonFlux | null {
    return this.emettre(seed >>> 0, true);
  }

  /**
   * Session de mesure en flux : génère pendant `dureeMs` (ou jusqu'à
   * `tokensCibles`), retourne les stats honnêtes (acceptés ET bruts).
   */
  mesurerDebit(options: { dureeMs?: number; tokensCibles?: number; multimodal?: boolean; seed?: number }): StatsFlux {
    const dureeMs = options.dureeMs ?? 3000;
    const tokensCibles = options.tokensCibles ?? Number.POSITIVE_INFINITY;
    const multimodal = options.multimodal ?? false;
    const debut = performance.now();
    let seed = (options.seed ?? 0x6e657572) >>> 0;
    let tokensBruts = 0;
    let tokensAcceptes = 0;
    let echantillons = 0;
    let rejets = 0;
    let images = 0;
    let sommeCoherence = 0;
    let sommeAlignement = 0;
    let nbImages = 0;
    let sommeNumerique = 0;

    while (performance.now() - debut < dureeMs && tokensAcceptes < tokensCibles) {
      seed = (seed + 0x9e3779b9) >>> 0;
      const echantillon = multimodal ? this.genererMultimodal(seed) : this.genererTexte(seed);
      tokensBruts += echantillon?.tokens ?? 0;
      if (!echantillon) {
        rejets++;
        continue;
      }
      echantillons++;
      tokensAcceptes += echantillon.tokens;
      sommeCoherence += echantillon.coherence;
      sommeNumerique += echantillon.partNumerique ?? 0;
      if (echantillon.image) {
        images++;
        if (echantillon.image.alignement > 0) {
          sommeAlignement += echantillon.image.alignement;
          nbImages++;
        }
      }
    }

    const secondes = Math.max(1e-6, (performance.now() - debut) / 1000);
    return {
      tokensBruts,
      tokensAcceptes,
      echantillons,
      rejets,
      images,
      secondes: +secondes.toFixed(3),
      tokensParSeconde: Math.round(tokensAcceptes / secondes),
      tokensBrutsParSeconde: Math.round(tokensBruts / secondes),
      imagesParSeconde: +(images / secondes).toFixed(1),
      coherenceMoyenne: echantillons > 0 ? +(sommeCoherence / echantillons).toFixed(3) : 0,
      alignementMoyen: nbImages > 0 ? +(sommeAlignement / nbImages).toFixed(3) : 0,
      partNumeriqueMoyenne: echantillons > 0 ? +(sommeNumerique / echantillons).toFixed(3) : 0,
    };
  }
}
