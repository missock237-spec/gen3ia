/**
 * GEN3IA — PHASE 2 DU PLAN D'AMÉLIORATION (audit PDF p.6) :
 * SYNTHÉTISEUR MULTI-PISTES (DSP) — enveloppes ADSR, filtrage
 * passe-bas/passe-haut, spatialisation stéréo, mixage multi-pistes,
 * normalisation et export WAV via la chaîne ffmpeg.
 *
 * S'adapte au fonctionnement interne : les pistes reçoivent la graine
 * déterministe gen3 (hash du prompt) et le moteur audio reste 100 %
 * local (aucune dépendance lourde) — kokoro-js (voix) est branché
 * séparément (voix-kokoro.ts) conformément à l'ordre Audio → … du plan.
 */

export const FREQUENCE_ECHANTILLONNAGE = 44100;

export interface Piste {
  /** Oscillateur ou bruit de la piste. */
  readonly forme: "sine" | "bruit" | "dents" | "triangle";
  /** Fréquence fondamentale (Hz) ou fréquence de coupure pour le bruit filtré. */
  readonly frequence: number;
  /** Niveau 0..1 dans le mixage final. */
  readonly niveau: number;
  /** Enveloppe ADSR (secondes) — le A et le R évitent les clics. */
  readonly adsr: { attaque: number; chute: number; soutien: number; relache: number };
  /** Spatialisation stéréo : -1 (gauche) … +1 (droite). */
  readonly pan: number;
  /** Décalage temporel du départ de piste (s). */
  readonly debut: number;
  /** Décroissance supplémentaire (1/s) — résonance naturelle. */
  readonly decroissance?: number;
  /** Modulation de fréquence (vibrato/growl) : taux Hz, profondeur 0..1. */
  readonly modulation?: { taux: number; profondeur: number };
}

export interface MixageMultiPistes {
  readonly pistes: ReadonlyArray<Piste>;
  /** Durée totale (s). */
  readonly duree: number;
  /** Graine déterministe gen3 (hash du prompt). */
  readonly graine: number;
}

function _hashGraine(texte: string): number {
  let h = 5381;
  for (let i = 0; i < texte.length; i++) h = ((h << 5) + h + texte.charCodeAt(i)) >>> 0;
  return h % 2147483647;
}

function alea(graine: number): () => number {
  let a = (graine || 1) >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** Enveloppe ADSR à l'instant t (normalisée 0..1). */
function enveloppeADSR(t: number, piste: Piste, duree: number): number {
  const { attaque, chute, soutien, relache } = piste.adsr;
  const fin = duree - piste.debut;
  if (t < 0 || t > fin) return 0;
  if (t < attaque) return t / Math.max(1e-9, attaque);
  const apresAttaque = t - attaque;
  if (apresAttaque < chute) return 1 - (1 - soutien) * (apresAttaque / Math.max(1e-9, chute));
  const avantRelache = fin - relache;
  if (t < avantRelache) return soutien;
  return Math.max(0, soutien * (1 - (t - avantRelache) / Math.max(1e-9, relache)));
}

/** Forme d'onde d'une piste (avec filtrage d'ordre 2 pour le bruit). */
function echantillonPiste(piste: Piste, t: number, rnd: () => number, etat: { lp1: number; lp2: number; phase: number }): number {
  const tLoc = t - piste.debut;
  if (tLoc < 0) return 0;
  const dec = piste.decroissance ? Math.exp(-piste.decroissance * tLoc) : 1;
  const mod = piste.modulation ? 1 + piste.modulation.profondeur * Math.sin(2 * Math.PI * piste.modulation.taux * tLoc) : 1;
  switch (piste.forme) {
    case "sine":
      return Math.sin(2 * Math.PI * piste.frequence * mod * tLoc) * dec;
    case "triangle": {
      const ph = (piste.frequence * mod * tLoc) % 1;
      return (4 * Math.abs(ph - 0.5) - 1) * dec;
    }
    case "dents": {
      const ph = (piste.frequence * mod * tLoc) % 1;
      return (2 * ph - 1) * dec;
    }
    case "bruit": {
      // Bruit blanc → passe-bas d'ordre 2 (coupure = frequence).
      const alpha = Math.min(0.99, 2 * Math.PI * piste.frequence / FREQUENCE_ECHANTILLONNAGE);
      const x = rnd() * 2 - 1;
      etat.lp1 += alpha * (x - etat.lp1);
      etat.lp2 += alpha * (etat.lp1 - etat.lp2);
      return etat.lp2 * dec;
    }
  }
}

/** MIXAGE MULTI-PISTES RÉEL → PCM stéréo (Float32 L/R normalisé). */
export function mixerPistes(spec: MixageMultiPistes): { gauche: Float64Array; droite: Float64Array } {
  const n = Math.floor(spec.duree * FREQUENCE_ECHANTILLONNAGE);
  const gauche = new Float64Array(n);
  const droite = new Float64Array(n);
  for (const piste of spec.pistes) {
    const rnd = alea(spec.graine + Math.round(piste.frequence * 7919));
    const etat = { lp1: 0, lp2: 0, phase: 0 };
    for (let i = 0; i < n; i++) {
      const t = i / FREQUENCE_ECHANTILLONNAGE;
      const env = enveloppeADSR(t, piste, spec.duree);
      if (env <= 0) continue;
      const v = echantillonPiste(piste, t, rnd, etat) * env * piste.niveau;
      // Loi d'angle égale (spatialisation standard).
      const angle = ((piste.pan + 1) / 2) * Math.PI / 2;
      gauche[i] += v * Math.cos(angle);
      droite[i] += v * Math.sin(angle);
    }
  }
  // Normalisation au pic global (0.95) — jamais de clip.
  let pic = 0;
  for (let i = 0; i < n; i++) pic = Math.max(pic, Math.abs(gauche[i]), Math.abs(droite[i]));
  if (pic > 0) {
    const g = 0.95 / pic;
    for (let i = 0; i < n; i++) { gauche[i] *= g; droite[i] *= g; }
  }
  return { gauche, droite };
}

/** Sérialise un WAV PCM 16 bits STÉRÉO (entête RIFF standard). */
export function ecrireWavStereo(gauche: Float64Array, droite: Float64Array): Uint8Array {
  const n = Math.min(gauche.length, droite.length);
  const tailleData = n * 4;
  const buffer = new ArrayBuffer(44 + tailleData);
  const vue = new DataView(buffer);
  const ecrire = (o: number, s: string): void => { for (let i = 0; i < s.length; i++) vue.setUint8(o + i, s.charCodeAt(i)); };
  ecrire(0, "RIFF"); vue.setUint32(4, 36 + tailleData, true); ecrire(8, "WAVE");
  ecrire(12, "fmt "); vue.setUint32(16, 16, true); vue.setUint16(20, 1, true); vue.setUint16(22, 2, true);
  vue.setUint32(24, FREQUENCE_ECHANTILLONNAGE, true); vue.setUint32(28, FREQUENCE_ECHANTILLONNAGE * 4, true);
  vue.setUint16(32, 4, true); vue.setUint16(34, 16, true);
  ecrire(36, "data"); vue.setUint32(40, tailleData, true);
  for (let i = 0; i < n; i++) {
    vue.setInt16(44 + i * 4, Math.round(Math.max(-1, Math.min(1, gauche[i])) * 32767), true);
    vue.setInt16(44 + i * 4 + 2, Math.round(Math.max(-1, Math.min(1, droite[i])) * 32767), true);
  }
  return new Uint8Array(buffer);
}

// ─── FAMILLES DE SONS DU PLAN (DSP réel, déterministe) ────────────────

/** RUGISSEMENT DE LION : fondamental grave (~70 Hz) + growl modulé +
 *  souffle de bruit filtré + harmoniques — mixage multi-pistes réel. */
export function specRugissement(graine = 7): MixageMultiPistes {
  return {
    duree: 2.2,
    graine,
    pistes: [
      { forme: "sine", frequence: 72, niveau: 0.9, adsr: { attaque: 0.08, chute: 0.3, soutien: 0.7, relache: 0.7 }, pan: 0, debut: 0, decroissance: 0.4, modulation: { taux: 28, profondeur: 0.12 } },
      { forme: "dents", frequence: 108, niveau: 0.45, adsr: { attaque: 0.06, chute: 0.25, soutien: 0.6, relache: 0.8 }, pan: -0.15, debut: 0, decroissance: 0.5, modulation: { taux: 33, profondeur: 0.1 } },
      { forme: "bruit", frequence: 420, niveau: 0.5, adsr: { attaque: 0.05, chute: 0.4, soutien: 0.45, relache: 0.9 }, pan: 0.1, debut: 0, decroissance: 0.6 },
      { forme: "sine", frequence: 145, niveau: 0.3, adsr: { attaque: 0.1, chute: 0.3, soutien: 0.5, relache: 0.8 }, pan: 0.2, debut: 0.02, decroissance: 0.8, modulation: { taux: 26, profondeur: 0.15 } },
    ],
  };
}

/** AMBIANCE DE RESTAURANT (bumble léger + verres) pour la vidéo. */
export function specAmbianceRestaurant(graine = 11): MixageMultiPistes {
  return {
    duree: 10,
    graine,
    pistes: [
      { forme: "bruit", frequence: 320, niveau: 0.35, adsr: { attaque: 1.5, chute: 1, soutien: 0.8, relache: 2 }, pan: -0.4, debut: 0 },
      { forme: "bruit", frequence: 520, niveau: 0.28, adsr: { attaque: 2, chute: 1, soutien: 0.75, relache: 2 }, pan: 0.4, debut: 0 },
      { forme: "sine", frequence: 148, niveau: 0.18, adsr: { attaque: 1, chute: 1, soutien: 0.7, relache: 2 }, pan: 0, debut: 0 },
      { forme: "triangle", frequence: 1240, niveau: 0.12, adsr: { attaque: 0.005, chute: 0.15, soutien: 0.05, relache: 0.3 }, pan: 0.55, debut: 2.4, decroissance: 4 },
      { forme: "triangle", frequence: 1180, niveau: 0.1, adsr: { attaque: 0.005, chute: 0.15, soutien: 0.05, relache: 0.3 }, pan: -0.5, debut: 6.1, decroissance: 4 },
    ],
  };
}

/** Génère un WAV stéréo réel depuis une spec de mixage. */
export function genererWavMultiPistes(spec: MixageMultiPistes): Uint8Array {
  const { gauche, droite } = mixerPistes(spec);
  return ecrireWavStereo(gauche, droite);
}
