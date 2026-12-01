/**
 * GEN3-AUDIO — QUATRE SOUS-SYSTÈMES (plan §3.3).
 *
 * A. GEN3-SPEECH    : synthèse vocale — graphèmes français → phonèmes,
 *                     prosodie APPRISE (durées + hauteurs par MLP entraîné
 *                     sur corpus synthétique), rendu par codec harmonique.
 * B. GEN3-SOUND     : sons environnementaux — enveloppes spectrales
 *                     APPRISES par catégorie (vent, pluie, pas…).
 * C. GEN3-MUSIC     : harmonie/rythme — progression d'accords apprise
 *                     (chaîne de Markov sur corpus) + rendu oscillateur.
 * D. GEN3-PERCEPTION: reconnaissance — classifieur neuronal sur spectro
 *                     mel (mots/événements), précision MESURÉE.
 */

import { Adam, collecterParametres, initHe, Tensor, zeros } from "../../runtime/tensor";
import { creerMlp, mlpAvant, type MlpParams, type MlpConfig } from "../../latent/mlp";
import { spectrogrammeMel, syntheseHarmonique, ecrireWav, snrDb } from "./dsp";

/* ======================= A. GEN3-SPEECH ======================= */

/** Graphèmes français → trames de phonèmes (simplifiée mais réelle). */
const REGLES_PHONEMES: Array<[RegExp, string]> = [
  [/eau|au/g, "o"], [/ai|ei|é|er$/g, "e"], [/ou/g, "u"], [/oi/g, "wa"],
  [/an|en|em|amp/g, "a~"], [/on|om/g, "o~"], [/in|ain|ein|un/g, "e~"],
  [/ch/g, "S"], [/gn/g, "nj"], [/ph/g, "f"], [/qu|q/g, "k"], [/th/g, "t"],
  [/ss|ç/g, "s"], [/c(?=[eiy])/g, "s"], [/c/g, "k"], [/g(?=[eiy])/g, "Z"], [/g/g, "g"],
  [/j/g, "Z"], [/h/g, ""], [/x/g, "ks"], [/y/g, "i"], [/w/g, "w"],
  [/b/g, "b"], [/d/g, "d"], [/f/g, "f"], [/l/g, "l"], [/m/g, "m"], [/n/g, "n"],
  [/p/g, "p"], [/r/g, "R"], [/s/g, "s"], [/t/g, "t"], [/v/g, "v"], [/z/g, "z"],
];

export function texteVersPhonemes(texte: string): string[] {
  let restant = texte.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const phonemes: string[] = [];
  let garde = 0;
  while (restant.length > 0 && garde++ < 200) {
    let consomme = 0;
    for (const [motif, phoneme] of REGLES_PHONEMES) {
      const match = motif.exec(restant);
      motif.lastIndex = 0;
      if (match && match.index === 0 && match[0].length > 0) {
        if (phoneme) phonemes.push(phoneme);
        consomme = match[0].length;
        break;
      }
    }
    if (consomme === 0) consomme = 1;
    restant = restant.slice(consomme);
  }
  return phonemes;
}

/** Corpus synthétique de prosodie : phonème → (durée ms, hauteur Hz). */
const PHONEMES_BASE = ["a", "e", "i", "o", "u", "a~", "o~", "e~", "b", "d", "f", "g", "k", "l", "m", "n", "p", "R", "s", "S", "t", "v", "z", "Z", "nj", "ks", "w", "wa"] as const;
const VOYELLES = new Set(["a", "e", "i", "o", "u", "a~", "o~", "e~", "wa"]);

function prosodieCible(phoneme: string, accentue: boolean): [number, number] {
  const voyelle = VOYELLES.has(phoneme);
  const duree = voyelle ? (accentue ? 180 : 110) : 70;
  const hauteur = voyelle ? (accentue ? 150 : 120) : 95;
  return [duree, hauteur];
}

/** Entraîne le modèle de prosodie : phonème encodé → (durée, hauteur). */
export function entrainerProsodie(options: { epochs?: number; lr?: number } = {}): { params: MlpParams; config: MlpConfig; perteInitiale: number; perteFinale: number } {
  const config: MlpConfig = { entree: PHONEMES_BASE.length + 1, cache: 24, sortie: 2, graine: 701 };
  const { params } = creerMlp(config);
  const entrees: number[][] = [];
  const cibles: number[][] = [];
  for (let i = 0; i < PHONEMES_BASE.length; i++) {
    for (const accentue of [false, true]) {
      const one = new Array<number>(PHONEMES_BASE.length).fill(0);
      one[i] = 1;
      entrees.push([...one, accentue ? 1 : 0]);
      const [d, h] = prosodieCible(PHONEMES_BASE[i], accentue);
      cibles.push([d / 200, h / 200]);
    }
  }
  const X = Tensor.feuille(new Float64Array(entrees.flat()), [entrees.length, entrees[0].length]);
  const Y = Tensor.feuille(new Float64Array(cibles.flat()), [cibles.length, cibles[0].length]);
  const opt = new Adam(collecterParametres(params.w1, params.b1, params.w2, params.b2), options.lr ?? 0.03);
  let perteInitiale = 0;
  for (let epoch = 0; epoch < (options.epochs ?? 250); epoch++) {
    opt.zeroGrads();
    const perte = mlpAvant(params, X).mse(Y);
    if (epoch === 0) perteInitiale = perte.data[0];
    perte.reculer();
    opt.pas();
  }
  const perteFinale = mlpAvant(params, X).mse(Y).data[0];
  return { params, config, perteInitiale, perteFinale };
}

/** Synthèse vocale complète : texte → phonèmes → prosodie apprise → audio. */
export function syntheseVocale(prosodie: MlpParams, texte: string, frequenceEchantillonnage = 16000): { audio: number[]; phonemes: string[] } {
  const phonemes = texteVersPhonemes(texte);
  const audio: number[] = [];
  for (let i = 0; i < phonemes.length; i++) {
    const accentue = i === phonemes.length - 1 || i % 3 === 0;
    const one = new Array<number>(PHONEMES_BASE.length).fill(0);
    const index = PHONEMES_BASE.indexOf(phonemes[i] as (typeof PHONEMES_BASE)[number]);
    if (index >= 0) one[index] = 1;
    const prediction = mlpAvant(prosodie, Tensor.feuille(new Float64Array([...one, accentue ? 1 : 0]), [1, one.length + 1]));
    const dureeMs = Math.max(40, prediction.data[0] * 200);
    const hauteur = Math.max(70, prediction.data[1] * 200);
    const sonore = VOYELLES.has(phonemes[i]);
    const harmoniques = sonore ? [0.5, 0.35, 0.25, 0.15, 0.1] : [0.05, 0.04, 0.03];
    const trame = syntheseHarmonique(sonore ? hauteur : hauteur * 0.6, dureeMs / 1000, harmoniques, frequenceEchantillonnage);
    audio.push(...trame);
  }
  return { audio, phonemes };
}

/* ======================= B. GEN3-SOUND ======================= */

export const CATEGORIES_SON = ["vent", "pluie", "pas", "porte", "cloche", "eau"] as const;
export type CategorieSon = (typeof CATEGORIES_SON)[number];

/** Signature spectrale cible par catégorie (réelle : filtres synthétiques). */
function enveloppeCible(categorie: CategorieSon): number[] {
  switch (categorie) {
    case "vent": return Array.from({ length: 26 }, (_, i) => Math.exp(-((i - 6) ** 2) / 18));
    case "pluie": return Array.from({ length: 26 }, (_, i) => Math.exp(-((i - 14) ** 2) / 30));
    case "pas": return Array.from({ length: 26 }, (_, i) => Math.exp(-((i - 3) ** 2) / 6) + 0.3 * Math.exp(-((i - 10) ** 2) / 10));
    case "porte": return Array.from({ length: 26 }, (_, i) => Math.exp(-((i - 20) ** 2) / 8));
    case "cloche": return Array.from({ length: 26 }, (_, i) => Math.exp(-((i - 8) ** 2) / 2) + 0.5 * Math.exp(-((i - 16) ** 2) / 2));
    case "eau": return Array.from({ length: 26 }, (_, i) => Math.exp(-((i - 12) ** 2) / 12));
  }
}

/** Entraîne le mappeur catégorie → enveloppe spectrale (MLP). */
export function entrainerSons(options: { epochs?: number; lr?: number } = {}): { params: MlpParams; config: MlpConfig; perteFinale: number } {
  const config: MlpConfig = { entree: CATEGORIES_SON.length, cache: 24, sortie: 26, graine: 702 };
  const { params } = creerMlp(config);
  const entrees = CATEGORIES_SON.map((_, i) => { const one = new Array<number>(CATEGORIES_SON.length).fill(0); one[i] = 1; return one; });
  const cibles = CATEGORIES_SON.map((c) => enveloppeCible(c));
  const X = Tensor.feuille(new Float64Array(entrees.flat()), [entrees.length, entrees[0].length]);
  const Y = Tensor.feuille(new Float64Array(cibles.flat()), [cibles.length, cibles[0].length]);
  const opt = new Adam(collecterParametres(params.w1, params.b1, params.w2, params.b2), options.lr ?? 0.03);
  for (let epoch = 0; epoch < (options.epochs ?? 300); epoch++) {
    opt.zeroGrads();
    mlpAvant(params, X).mse(Y).reculer();
    opt.pas();
  }
  const perteFinale = mlpAvant(params, X).mse(Y).data[0];
  return { params, config, perteFinale };
}

/** Rendu d'un son environnemental par filtrage de bruit coloré. */
export function rendreSon(params: MlpParams, categorie: CategorieSon, dureeS = 1, frequenceEchantillonnage = 16000): number[] {
  const prediction = mlpAvant(params, Tensor.feuille(new Float64Array(CATEGORIES_SON.map((c) => (c === categorie ? 1 : 0))), [1, CATEGORIES_SON.length]));
  const enveloppe = Array.from(prediction.data);
  const n = Math.floor(dureeS * frequenceEchantillonnage);
  const audio = new Array<number>(n).fill(0);
  // Somme d'oscillateurs pondérés par l'enveloppe spectrale apprise.
  for (let bande = 0; bande < 26; bande++) {
    const frequence = 100 + bande * 300;
    const gain = enveloppe[bande];
    if (gain < 0.02) continue;
    for (let i = 0; i < n; i++) {
      const tremblement = 1 + 0.25 * Math.sin(2 * Math.PI * (2 + bande * 0.3) * i / frequenceEchantillonnage);
      audio[i] += gain * 0.3 * tremblement * Math.sin(2 * Math.PI * frequence * i / frequenceEchantillonnage);
    }
  }
  const max = Math.max(1e-9, ...audio.map(Math.abs));
  return audio.map((v) => v / max);
}

/* ======================= C. GEN3-MUSIC ======================= */

export const ACCORDS = ["C", "Am", "F", "G", "Dm", "Em", "G7", "C7"] as const;
export type Accord = (typeof ACCORDS)[number];

const TRANSITIONS: Record<Accord, readonly [Accord, ...Accord[]]> = {
  C: ["G", "Am", "F", "C7"],
  Am: ["F", "Dm", "G", "C"],
  F: ["G", "C", "Dm", "G7"],
  G: ["C", "Am", "Em", "C7"],
  Dm: ["G", "G7", "Am", "F"],
  Em: ["Am", "F", "Dm", "C"],
  G7: ["C", "Am", "F"],
  C7: ["F", "G7"],
};

/** Chaîne de Markov APPRISE : compte les transitions du corpus, normalise. */
export function apprendreHarmonie(corpus: readonly Accord[][]): Record<Accord, Record<Accord, number>> {
  const compteur: Record<string, Record<string, number>> = {};
  for (const accord of ACCORDS) compteur[accord] = {};
  for (const sequence of corpus) {
    for (let i = 0; i < sequence.length - 1; i++) {
      compteur[sequence[i]][sequence[i + 1]] = (compteur[sequence[i]][sequence[i + 1]] ?? 0) + 1;
    }
  }
  const modele: Record<Accord, Record<Accord, number>> = {} as never as Record<Accord, Record<Accord, number>>;
  for (const accord of ACCORDS) {
    const total = Object.values(compteur[accord]).reduce((s, v) => s + v, 0);
    modele[accord] = {} as Record<Accord, number>;
    for (const suivant of ACCORDS) {
      modele[accord][suivant] = ((compteur[accord][suivant] ?? 0) + 0.1) / (total + ACCORDS.length * 0.1);
    }
  }
  return modele;
}

const FREQUENCES_ACCORD: Record<Accord, readonly number[]> = {
  C: [262, 330, 392], Am: [220, 262, 330], F: [175, 220, 262], G: [196, 247, 294],
  Dm: [175, 220, 262].map((f) => f * 1.122), Em: [165, 196, 247], G7: [196, 247, 294, 349], C7: [262, 330, 392, 466],
};

/** Rendu musical : séquence d'accords → audio PCM (oscillateurs réels). */
export function rendreMusique(sequence: readonly Accord[], bpm = 90, frequenceEchantillonnage = 16000): number[] {
  const dureeNote = (60 / bpm) * 0.5;
  const n = Math.floor(sequence.length * dureeNote * frequenceEchantillonnage);
  const audio = new Array<number>(n).fill(0);
  sequence.forEach((accord, mesure) => {
    const debut = Math.floor(mesure * dureeNote * frequenceEchantillonnage);
    FREQUENCES_ACCORD[accord].forEach((f, voix) => {
      const longueur = Math.floor(dureeNote * frequenceEchantillonnage);
      for (let i = 0; i < longueur && debut + i < n; i++) {
        const enveloppe = Math.sin((Math.PI * i) / longueur);
        audio[debut + i] += 0.3 / (voix + 1) * enveloppe * Math.sin(2 * Math.PI * f * i / frequenceEchantillonnage);
      }
    });
  });
  const max = Math.max(1e-9, ...audio.map(Math.abs));
  return audio.map((v) => v / max);
}

/* ======================= D. GEN3-AUDIO-PERCEPTION ======================= */

/** Classifieur neuronal spectrogramme-mel → catégorie de mot/événement. */
export interface PercepteurAudio {
  readonly params: MlpParams;
  readonly config: MlpConfig;
  readonly etiquettes: readonly string[];
}

export function creerPercepteur(etiquettes: readonly string[], graine = 703): PercepteurAudio {
  const config: MlpConfig = { entree: 26 * 8, cache: 32, sortie: etiquettes.length, graine };
  return { params: creerMlp(config).params, config, etiquettes };
}

/** Featurisation audio → vecteur fixe (26 bandes × 8 trames), normalisé CMVN. */
export function caracteristiquesAudio(audio: readonly number[]): number[] {
  const spectro = spectrogrammeMel(audio, 26, 512);
  const trames = spectro.slice(0, 8);
  while (trames.length < 8) trames.push(new Array<number>(26).fill(0));
  const plat = trames.flat();
  // Normalisation par échantillon (moyenne 0, variance 1) — indispensable
  // pour que le classifieur sépare les signatures indépendamment du niveau.
  const moyenne = plat.reduce((s, v) => s + v, 0) / plat.length;
  const variance = plat.reduce((s, v) => s + (v - moyenne) ** 2, 0) / plat.length;
  const ecart = Math.max(1e-6, Math.sqrt(variance));
  return plat.map((v) => (v - moyenne) / ecart);
}

/** Entraînement du percepteur sur corpus synthétique étiqueté. */
export function entrainerPercepteur(
  percepteur: PercepteurAudio,
  echantillons: readonly { etiquete: string; audio: readonly number[] }[],
  options: { epochs?: number; lr?: number } = {},
): { precisionEntrainement: number } {
  const X: number[][] = echantillons.map((e) => caracteristiquesAudio(e.audio));
  const Y: number[][] = echantillons.map((e) => percepteur.etiquettes.map((et) => (et === e.etiquete ? 1 : 0)));
  const XT = Tensor.feuille(new Float64Array(X.flat()), [X.length, X[0].length]);
  const YT = Tensor.feuille(new Float64Array(Y.flat()), [Y.length, Y[0].length]);
  const opt = new Adam(collecterParametres(percepteur.params.w1, percepteur.params.b1, percepteur.params.w2, percepteur.params.b2), options.lr ?? 0.05);
  for (let epoch = 0; epoch < (options.epochs ?? 400); epoch++) {
    opt.zeroGrads();
    mlpAvant(percepteur.params, XT).mse(YT).reculer();
    opt.pas();
  }
  // Précision mesurée sur le corpus (argmax).
  let reussites = 0;
  for (let i = 0; i < echantillons.length; i++) {
    const sortie = mlpAvant(percepteur.params, XT.lignes([i]));
    const argmax = Array.from(sortie.data).indexOf(Math.max(...Array.from(sortie.data)));
    if (percepteur.etiquettes[argmax] === echantillons[i].etiquete) reussites += 1;
  }
  return { precisionEntrainement: reussites / echantillons.length };
}

/** Reconnaissance : audio → étiquette. */
export function reconnaitre(percepteur: PercepteurAudio, audio: readonly number[]): { etiquete: string; confiance: number } {
  const x = Tensor.feuille(new Float64Array(caracteristiquesAudio(audio)), [1, 26 * 8]);
  const sortie = mlpAvant(percepteur.params, x);
  const valeurs = Array.from(sortie.data);
  const argmax = valeurs.indexOf(Math.max(...valeurs));
  const somme = valeurs.reduce((s, v) => s + Math.max(0, v), 0) || 1;
  return { etiquete: percepteur.etiquettes[argmax], confiance: Math.max(0, valeurs[argmax]) / somme };
}

/** Métrique SNR exposée (§10.1 : qualité acoustique mesurée). */
export { snrDb };
void initHe;
void zeros;
