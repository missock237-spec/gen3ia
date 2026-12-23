/**
 * MOTEUR AUDIO GEN3 — synthèse WAV déterministe, aucune dépendance externe,
 * aucune IA externe. Tout le son est produit par ce module (math flottante
 * → PCM 16 bits).
 *
 * HONNÊTETÉ : gen3 CRÉE des voix (paramètres de prosodie APPRIS des corpus
 * réels, ex. RAVDESS : pitch/rms par émotion) — il ne « clone » pas une
 * voix humaine identitaire (cela exigerait des modèles DL dédiés hors
 * gen3). Voix à formants (résonateurs 2 pôles, style Klatt allégé),
 * chant = mélodie dérivée de l'état neural + accompagnement orchestral
 * (nappes d'ondes en dents de scie filtrées), sons animaux = balayages de
 * pitch/formants paramétrés.
 * DÉTERMINISTE : seed → même WAV. Module PUR (node:zlib seulement).
 */

import { tokenize } from "../neural/encoding/text-encoder";
import { chargerPriorsGen3, type ProsodieEmotion } from "./priors-gen3";

const TAUX = 22_050;

/** Résonateur 2 pôles (biquad simplifié) — le cœur de la coloration vocale. */
class Resonateur {
  private y1 = 0;
  private y2 = 0;
  constructor(
    /** Coefficients mutables (transitions de formants entre syllabes). */
    public coef: () => { a1: number; a2: number },
  ) {}

  pas(x: number): number {
    const { a1, a2 } = this.coef();
    const y = x + a1 * this.y1 + a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Coefficients pour une fréquence/bande donnée au taux TAUX (a2 = -r²). */
function coefReso(freq: number, bande: number): { a1: number; a2: number } {
  const r = Math.exp((-Math.PI * bande) / TAUX);
  const theta = (2 * Math.PI * freq) / TAUX;
  return { a1: 2 * r * Math.cos(theta), a2: -r * r };
}

/** RNG déterministe (LCG) — même contrat que le reste de gen3. */
function rngDepuis(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** Train d'impulsions glottiques : phase accumulateur → pic à chaque période. */
function sourceGlottique(phase: number): number {
  // pic doux : 1 à la phase 0, décroissance quadratique sur la période
  const p = phase - Math.floor(phase);
  return Math.max(0, 1 - p * p * 4);
}

/** Normalisation douce (éviter clipping, garder le RMS de la synthèse). */
function normaliser(buffer: Float32Array, gainMax = 1.6, cible = 0.85): void {
  let pic = 0;
  for (const v of buffer) pic = Math.max(pic, Math.abs(v));
  if (pic > 0) {
    const g = Math.min(gainMax, cible / pic);
    for (let i = 0; i < buffer.length; i++) buffer[i]! *= g;
  }
}

export interface OptionsVoix {
  texte: string;
  /** Émotion apprise (priors RAVDESS) : neutre, calme, joie, tristesse, colere, peur, degout, surprise. */
  emotion?: string;
  seed?: number;
  secondes?: number;
}

/** Voix parlée gen3 : syllabes du texte, formants par voyelle, prosodie apprise. */
export function genererVoixGen3(opts: OptionsVoix): Buffer {
  const priors = chargerPriorsGen3();
  const prosodie: ProsodieEmotion = priors.audio?.[opts.emotion ?? "neutre"] ?? {
    pitch_moy: 160, pitch_min: 120, pitch_max: 210, rms_moy: 0.05, centroide_moy: 1200, n: 0,
  };
  const rng = rngDepuis(opts.seed ?? 0x6733);
  const nSec = opts.secondes ?? Math.max(2, Math.min(20, opts.texte.length / 12));
  const nEch = Math.floor(nSec * TAUX);
  const buffer = new Float32Array(nEch);

  const syllabes = tokenize(opts.texte);
  const nSyll = Math.max(1, syllabes.length);
  const dureeSyll = nEch / nSyll;
  const voyelles = [730, 530, 300, 570, 440]; // a e i o u (F1 approx)
  const f2s = [1090, 1840, 1700, 840, 1020];

  // Enveloppe globale (respiration de phrase) + prosodie émotionnelle.
  const multPitch = { neutre: 1, calme: 0.97, joie: 1.18, tristesse: 0.9, colere: 1.15, peur: 1.22, degout: 0.95, surprise: 1.25 }[opts.emotion ?? "neutre"] ?? 1;
  let phase = 0;
  const reso1 = new Resonateur(() => coefReso(500, 90));
  const reso2 = new Resonateur(() => coefReso(1500, 110));
  const reso3 = new Resonateur(() => coefReso(2500, 160));

  for (let i = 0; i < nEch; i++) {
    const t = i / TAUX;
    const idxSyll = Math.min(nSyll - 1, Math.floor(i / dureeSyll));
    const posSyll = (i % dureeSyll) / dureeSyll;
    const tok = syllabes[idxSyll] ?? "a";
    const h = (tok.length * 31 + tok.charCodeAt(0)) % 5;

    // Pitch : base apprise ± déclin de phrase + vibrato léger.
    const declin = 1 - 0.12 * (i / nEch);
    const vib = 1 + 0.02 * Math.sin(2 * Math.PI * 5.2 * t);
    const pitch = (prosodie.pitch_moy / 160) * 160 * multPitch * declin * vib;
    phase += pitch / TAUX;
    const pic = sourceGlottique(phase);

    // Formants de la syllabe (voyelle dérivée du token) — transitions douces.
    const cibleF1 = voyelles[h]!;
    const cibleF2 = f2s[h]!;
    const coude = Math.min(1, posSyll * 4);
    reso1.coef = () => coefReso(400 + (cibleF1 - 400) * coude, 90);
    reso2.coef = () => coefReso(1200 + (cibleF2 - 1200) * coude, 110);
    const source = pic * (0.6 + 0.4 * rng()); // souffle glottique déterministe
    const son = 0.5 * reso1.pas(source) + 0.35 * reso2.pas(source) + 0.15 * reso3.pas(source);

    // Enveloppe syllabique (attaque/déclin) + silences entre mots.
    const env = Math.sin(Math.PI * Math.min(1, posSyll * 1.15)) ** 0.7;
    const pause = tok.length <= 2 && posSyll > 0.7 ? 0.25 : 1;
    const gain = (prosodie.rms_moy / 0.05) * 0.12;
    buffer[i] = son * env * pause * gain;
  }
  normaliser(buffer, 1.3, 0.75);
  return flottantVersWav(buffer);
}

/** Nappes orchestrales : dents de scie désaccordées, passe-bas 1 pôle. */
function nappe(freq: number, nEch: number, rng: () => number, detune: number): Float32Array {
  const out = new Float32Array(nEch);
  const lp = 0.14;
  for (const d of [1 - detune, 1, 1 + detune]) {
    let acc = 0;
    let y = 0;
    for (let i = 0; i < nEch; i++) {
      acc += (freq * d) / TAUX;
      const saw = 2 * (acc - Math.floor(acc)) - 1;
      y += lp * (saw - y);
      out[i] += (y / 3) * (0.85 + 0.15 * rng());
    }
  }
  return out;
}

export interface OptionsChant {
  texte: string;
  emotion?: string;
  seed?: number;
  secondes?: number;
  /** Notes de mélodie (degrés) dérivées de l'état neural si fourni. */
  degresNeuraux?: number[];
}

/** Chant gen3 + orchestre : mélodie modale dérivée du texte/neurones. */
export function genererChantOrchestreGen3(opts: OptionsChant): Buffer {
  const priors = chargerPriorsGen3();
  const prosodie = priors.audio?.[opts.emotion ?? "joie"] ?? { pitch_moy: 220, rms_moy: 0.05, pitch_min: 150, pitch_max: 300, centroide_moy: 1400, n: 0 };
  const rng = rngDepuis(opts.seed ?? 0x6368616e);
  const nSec = opts.secondes ?? Math.max(8, Math.min(60, opts.texte.length / 6));
  const nEch = Math.floor(nSec * TAUX);
  const buffer = new Float32Array(nEch);

  // Gamme pentatonique majeure — mélodie = syllabes → degrés (ou état neural).
  const gamme = [220, 246.9, 277.2, 329.6, 370, 440, 493.9, 554.4];
  const syllabes = tokenize(opts.texte);
  const degres = opts.degresNeuraux && opts.degresNeuraux.length > 0
    ? opts.degresNeuraux.map((d) => Math.abs(d) % gamme.length)
    : syllabes.map((s) => (s.charCodeAt(0) + s.length * 7) % gamme.length);
  const noteSec = 0.55;
  const notes = Math.min(Math.floor(nSec / noteSec), Math.max(4, degres.length));

  // Voix chantée : mêmes formants, vibrato profond, pitch suit la mélodie.
  let phase = 0;
  const reso1 = new Resonateur(() => coefReso(620, 100));
  const reso2 = new Resonateur(() => coefReso(1400, 130));
  for (let i = 0; i < nEch; i++) {
    const idxNote = Math.min(notes - 1, Math.floor(i / (noteSec * TAUX)));
    const base = gamme[degres[idxNote] ?? 0]! * (prosodie.pitch_moy / 220);
    const dansNote = (i % (noteSec * TAUX)) / (noteSec * TAUX);
    const vib = 1 + 0.045 * Math.sin(2 * Math.PI * 5.8 * (i / TAUX)) * Math.min(1, dansNote * 3);
    const portamento = idxNote > 0 && dansNote < 0.12 ? 1 - (1 - base) * (1 - dansNote / 0.12) * 0 : base; // attaque directe
    phase += (base * vib * portamento) / TAUX;
    const pic = sourceGlottique(phase);
    const son = 0.55 * reso1.pas(pic) + 0.45 * reso2.pas(pic * 0.8);
    const env = Math.sin(Math.PI * Math.min(1, dansNote * 1.06)) ** 0.8;
    buffer[i] += son * env * 0.22;
  }

  // Orchestre : nappes sur la progression I-IV-V-I (cordes + basses).
  const progression = [0, 3, 4, 0];
  const segment = Math.floor(nEch / 4);
  for (let s = 0; s < 4; s++) {
    const racine = gamme[progression[s] ?? 0]! / 2;
    const nap = nappe(racine, segment, rng, 0.006);
    const quinte = nappe(racine * 1.5, segment, rng, 0.004);
    const basse = nappe(racine / 2, segment, rng, 0.003);
    for (let i = 0; i < segment && s * segment + i < nEch; i++) {
      const env = Math.min(1, (i / segment) * 6, ((segment - i) / segment) * 6);
      buffer[s * segment + i]! += (nap[i]! * 0.5 + quinte[i]! * 0.3 + basse[i]! * 0.4) * env * 0.16;
    }
  }

  // Normalisation douce (éviter clipping, garder RMS ~apprenti).
  normaliser(buffer);
  return flottantVersWav(buffer);
}

export interface OptionsAnimal {
  espece: string; // chat | oiseau | grenouille | chien
  seed?: number;
  secondes?: number;
}

/** Sons animaux gen3 : balayages pitch/formants paramétrés par espèce. */
export function genererSonAnimalGen3(opts: OptionsAnimal): Buffer {
  const rng = rngDepuis(opts.seed ?? 0x616e696d);
  const nSec = opts.secondes ?? 3;
  const nEch = Math.floor(nSec * TAUX);
  const buffer = new Float32Array(nEch);
  const espece = (opts.espece ?? "chat").toLowerCase();
  const params = {
    chat: { f0a: 620, f0b: 380, forme1: 720, forme2: 1800, periode: 0.9, timbre: 0.8 },
    oiseau: { f0a: 2800, f0b: 4200, forme1: 3200, forme2: 5200, periode: 0.35, timbre: 0.5 },
    grenouille: { f0a: 160, f0b: 140, forme1: 350, forme2: 900, periode: 1.1, timbre: 1.0 },
    chien: { f0a: 240, f0b: 180, forme1: 600, forme2: 1400, periode: 0.55, timbre: 0.9 },
  }[espece] ?? { f0a: 500, f0b: 350, forme1: 700, forme2: 1600, periode: 0.8, timbre: 0.8 };

  const reso1 = new Resonateur(() => coefReso(params.forme1, 140));
  const reso2 = new Resonateur(() => coefReso(params.forme2, 200));
  let phase = 0;
  const nCris = Math.max(1, Math.floor(nSec / params.periode));
  const dureeCri = nEch / nCris;
  for (let i = 0; i < nEch; i++) {
    const dansCri = (i % dureeCri) / dureeCri;
    // Balayage f0 : a → b (meow descend, chirp monte) + FM oiseau.
    const fm = espece === "oiseau" ? 1 + 0.3 * Math.sin(2 * Math.PI * 40 * (i / TAUX)) : 1;
    const f0 = (params.f0a + (params.f0b - params.f0a) * dansCri) * fm * (0.95 + 0.1 * rng());
    phase += f0 / TAUX;
    const source = sourceGlottique(phase) * params.timbre;
    const son = 0.6 * reso1.pas(source) + 0.4 * reso2.pas(source);
    const env = Math.sin(Math.PI * Math.min(1, dansCri * 1.1)) ** 1.3;
    buffer[i] = son * env * 0.25;
  }
  normaliser(buffer, 1.3, 0.75);
  return flottantVersWav(buffer);
}

/** Float32 [-1,1] → WAV PCM 16 bits mono (entête RIFF standard). */
export function flottantVersWav(echantillons: Float32Array, taux = TAUX): Buffer {
  const nEch = echantillons.length;
  const tailleData = nEch * 2;
  const buffer = Buffer.alloc(44 + tailleData);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + tailleData, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(taux, 24);
  buffer.writeUInt32LE(taux * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(tailleData, 40);
  for (let i = 0; i < nEch; i++) {
    const v = Math.max(-1, Math.min(1, echantillons[i]!));
    buffer.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buffer;
}
