/**
 * GEN3IA — SYNTHÈSE PARAMÉTRIQUE DE SONS (audio réel, léger, sans
 * dépendance). Chaque « famille » de son est générée par une équation
 * physique exacte (oscillateurs amortis, bruit filtré, interférences),
 * échantillonnée à 44100 Hz et sérialisée en WAV PCM 16 bits.
 *
 * HONNÊTETÉ (audit) : la « copie parfaite » d'un son arbitraire n'est pas
 * garantie — la synthèse recouvre les FAMILLES physiques (impact, onde,
 * vent, tonal, percussion) avec des paramètres continus. Le signal d'onde
 * gen3, une fois distillé, prendra le relais (signal d'onde gen3 §report).
 */

export const FREQUENCE_ECHANTILLONNAGE = 44100;

export type FamilleSon = "impact" | "onde" | "vent" | "tonal" | "percussion";

export interface ParametresSon {
  /** Fréquence fondamentale (Hz). */
  readonly frequence: number;
  /** Durée (s). */
  readonly duree: number;
  /** Amplitude 0..1. */
  readonly amplitude: number;
  /** Décroissance exp (1/s) — résonance. */
  readonly decroissance: number;
  /** Déterminisme : graine du bruit. */
  readonly graine: number;
}

function aleaDeterministe(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** Forme d'onde d'une famille — équation physique exacte. */
function formeOnde(famille: FamilleSon, t: number, p: ParametresSon, rnd: () => number, etat: { phase: number }): number {
  switch (famille) {
    // Impact : mode fondamental + harmoniques inharmoniques (plaque frappée).
    case "impact": {
      const env = Math.exp(-p.decroissance * t);
      return env * (
        Math.sin(2 * Math.PI * p.frequence * t) * 0.6 +
        Math.sin(2 * Math.PI * p.frequence * 1.62 * t) * 0.25 +
        Math.sin(2 * Math.PI * p.frequence * 2.31 * t) * 0.1
      ) + env * 0.15 * (rnd() * 2 - 1);
    }
    // Onde : superposition interférentielle (battements physiques).
    case "onde": {
      return p.amplitude * 0.5 * (
        Math.sin(2 * Math.PI * p.frequence * t) +
        Math.sin(2 * Math.PI * p.frequence * 1.007 * t)
      ) * Math.exp(-p.decroissance * t * 0.3);
    }
    // Vent : bruit blanc filtré passe-bas du 1er ordre (corrélé).
    case "vent": {
      etat.phase = 0.98 * etat.phase + 0.02 * (rnd() * 2 - 1);
      const souffle = 0.5 * Math.sin(2 * Math.PI * 0.3 * t); // modulation lente
      return etat.phase * p.amplitude * (0.7 + 0.3 * souffle);
    }
    // Tonal : sinusoïde pure avec vibrato léger.
    case "tonal": {
      const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 5 * t);
      return p.amplitude * Math.sin(2 * Math.PI * p.frequence * vibrato * t) * Math.exp(-p.decroissance * t * 0.1);
    }
    // Percussion : crête attaquée + résonance courte.
    case "percussion": {
      const attaque = Math.min(1, t * 400);
      return p.amplitude * attaque * Math.exp(-p.decroissance * 3 * t) *
        (Math.sin(2 * Math.PI * p.frequence * 2 * t) * 0.7 + (rnd() * 2 - 1) * 0.3);
    }
  }
}

/** Synthétise le son (PCM flottant) — retourne les échantillons [-1..1]. */
export function synthetiserEchantillons(famille: FamilleSon, p: ParametresSon): Float64Array {
  const n = Math.floor(p.duree * FREQUENCE_ECHANTILLONNAGE);
  const out = new Float64Array(n);
  const rnd = aleaDeterministe(p.graine);
  const etat = { phase: 0 };
  for (let i = 0; i < n; i++) {
    const t = i / FREQUENCE_ECHANTILLONNAGE;
    out[i] = Math.max(-1, Math.min(1, formeOnde(famille, t, p, rnd, etat)));
  }
  return out;
}

/** Sérialise un WAV PCM 16 bits réel (entête RIFF standard). */
export function ecrireWavMono(echantillons: Float64Array): Uint8Array {
  const n = echantillons.length;
  const tailleData = n * 2;
  const buffer = new ArrayBuffer(44 + tailleData);
  const vue = new DataView(buffer);
  const ecrire = (o: number, s: string): void => { for (let i = 0; i < s.length; i++) vue.setUint8(o + i, s.charCodeAt(i)); };
  ecrire(0, "RIFF"); vue.setUint32(4, 36 + tailleData, true); ecrire(8, "WAVE");
  ecrire(12, "fmt "); vue.setUint32(16, 16, true); vue.setUint16(20, 1, true); vue.setUint16(22, 1, true);
  vue.setUint32(24, FREQUENCE_ECHANTILLONNAGE, true); vue.setUint32(28, FREQUENCE_ECHANTILLONNAGE * 2, true);
  vue.setUint16(32, 2, true); vue.setUint16(34, 16, true);
  ecrire(36, "data"); vue.setUint32(40, tailleData, true);
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.max(-1, Math.min(1, echantillons[i])) * 32767);
    vue.setInt16(44 + i * 2, v, true);
  }
  return new Uint8Array(buffer);
}

/** Son paramétrique prêt à l'écoute : famille + amplitude → WAV réel. */
export function genererSon(famille: FamilleSon, opts: Partial<Omit<ParametresSon, "graine">> & { graine?: number } = {}): Uint8Array {
  const p: ParametresSon = {
    frequence: opts.frequence ?? (famille === "impact" ? 180 : famille === "vent" ? 100 : 440),
    duree: opts.duree ?? (famille === "percussion" ? 0.8 : 2),
    amplitude: opts.amplitude ?? 0.8,
    decroissance: opts.decroissance ?? (famille === "vent" ? 0 : 2.5),
    graine: opts.graine ?? 42,
  };
  const echantillons = synthetiserEchantillons(famille, p);
  // Normalisation douce au pic (jamais de clip).
  let pic = 0;
  for (const v of echantillons) pic = Math.max(pic, Math.abs(v));
  if (pic > 0) for (let i = 0; i < echantillons.length; i++) echantillons[i] *= 0.95 / pic;
  return ecrireWavMono(echantillons);
}
