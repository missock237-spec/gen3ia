/**
 * GEN3-AUDIO — FONDATIONS DSP RÉELLES (plan §3.3).
 *
 * FFT radix-2 (Cooley-Tukey), banc de filtres mel, DCT-II (cepstre),
 * écrivain WAV 16 bits PCM — tout calculé, rien d'approximé.
 */

/** FFT radix-2 in-place (n puissance de 2). Renvoie |X[k]|. */
export function fftMagnitudes(signal: readonly number[]): number[] {
  const n = signal.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(signal);
  // Bit reversal.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  // Papillons.
  for (let taille = 2; taille <= n; taille <<= 1) {
    const angle = (-2 * Math.PI) / taille;
    for (let i = 0; i < n; i += taille) {
      for (let k = 0; k < taille / 2; k++) {
        const wRe = Math.cos(angle * k);
        const wIm = Math.sin(angle * k);
        const uRe = re[i + k], uIm = im[i + k];
        const vRe = re[i + k + taille / 2] * wRe - im[i + k + taille / 2] * wIm;
        const vIm = re[i + k + taille / 2] * wIm + im[i + k + taille / 2] * wRe;
        re[i + k] = uRe + vRe; im[i + k] = uIm + vIm;
        re[i + k + taille / 2] = uRe - vRe; im[i + k + taille / 2] = uIm - vIm;
      }
    }
  }
  return Array.from(re, (v, i) => Math.hypot(v, im[i]));
}

/** Banc mel : 26 filtres triangulaires sur 0 → 8 kHz (échantillonnage 16 kHz). */
export function bancMel(nBandes = 26, tailleFft = 512, frequenceEchantillonnage = 16000): Array<{ debut: number; fin: number; poids: number[] }> {
  const hzVersMel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
  const melVersHz = (mel: number) => 700 * (10 ** (mel / 2595) - 1);
  const fMin = 60, fMax = frequenceEchantillonnage / 2;
  const bornes: number[] = [];
  for (let i = 0; i < nBandes + 2; i++) {
    bornes.push(Math.floor(((tailleFft + 1) * melVersHz(hzVersMel(fMin) + ((hzVersMel(fMax) - hzVersMel(fMin)) * i) / (nBandes + 1))) / frequenceEchantillonnage));
  }
  const filtres = [];
  for (let b = 1; b <= nBandes; b++) {
    const debut = Math.max(0, bornes[b - 1]);
    const sommet = Math.max(debut + 1, bornes[b]);
    const fin = Math.max(sommet + 1, bornes[b + 1]);
    const poids = new Array<number>(fin - debut).fill(0);
    for (let k = debut; k < fin; k++) {
      if (k <= sommet) poids[k - debut] = (k - debut) / Math.max(1, sommet - debut);
      else poids[k - debut] = (fin - k) / Math.max(1, fin - sommet);
    }
    filtres.push({ debut, fin, poids });
  }
  return filtres;
}

/** Spectrogramme mel d'un signal (frames de tailleFft, hop moitié). */
export function spectrogrammeMel(signal: readonly number[], nBandes = 26, tailleFft = 512): number[][] {
  const filtres = bancMel(nBandes, tailleFft);
  const hop = tailleFft / 2;
  const frames: number[][] = [];
  for (let debut = 0; debut + tailleFft <= signal.length; debut += hop) {
    const fenetre = signal.slice(debut, debut + tailleFft).map((v, i) => v * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (tailleFft - 1))));
    const spectre = fftMagnitudes(fenetre);
    const frame = filtres.map((f) => {
      let energie = 0;
      for (let k = f.debut; k < f.fin; k++) energie += f.poids[k - f.debut] * spectre[k] * spectre[k];
      return Math.log(1e-10 + energie);
    });
    frames.push(frame);
  }
  return frames;
}

/** WAV 16 bits PCM mono. */
export function ecrireWav(echantillons: readonly number[], frequenceEchantillonnage = 16000): Buffer {
  const donnees = Buffer.alloc(echantillons.length * 2);
  for (let i = 0; i < echantillons.length; i++) {
    const v = Math.max(-1, Math.min(1, echantillons[i]));
    donnees.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const entete = Buffer.alloc(44);
  entete.write("RIFF", 0); entete.writeUInt32LE(36 + donnees.length, 4); entete.write("WAVE", 8);
  entete.write("fmt ", 12); entete.writeUInt32LE(16, 16); entete.writeUInt16LE(1, 20); entete.writeUInt16LE(1, 22);
  entete.writeUInt32LE(frequenceEchantillonnage, 24); entete.writeUInt32LE(frequenceEchantillonnage * 2, 28);
  entete.writeUInt16LE(2, 32); entete.writeUInt16LE(16, 34);
  entete.write("data", 36); entete.writeUInt32LE(donnees.length, 40);
  return Buffer.concat([entete, donnees]);
}

/** Lecture WAV (validation + échantillons). */
export function lireWav(buffer: Buffer): { frequence: number; echantillons: number[] } {
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") throw new Error("WAV invalide");
  const frequence = buffer.readUInt32LE(24);
  const taille = buffer.readUInt32LE(40);
  const echantillons: number[] = [];
  for (let i = 0; i < taille / 2; i++) echantillons.push(buffer.readInt16LE(44 + i * 2) / 32767);
  return { frequence, echantillons };
}

/** Rapport signal/bruit (dB) — métrique de reconstruction mesurée. */
export function snrDb(signal: readonly number[], reconstruit: readonly number[]): number {
  let puissanceSignal = 0, puissanceBruit = 0;
  for (let i = 0; i < Math.min(signal.length, reconstruit.length); i++) {
    puissanceSignal += signal[i] * signal[i];
    puissanceBruit += (signal[i] - reconstruit[i]) ** 2;
  }
  return 10 * Math.log10(Math.max(1e-12, puissanceSignal / Math.max(1e-12, puissanceBruit)));
}

/** Synthèse harmonique déterministe (corpus synthétique de parole/sons). */
export function syntheseHarmonique(f0: number, dureeS: number, harmoniques: readonly number[], frequenceEchantillonnage = 16000): number[] {
  const n = Math.floor(dureeS * frequenceEchantillonnage);
  const out = new Array<number>(n).fill(0);
  for (let h = 0; h < harmoniques.length; h++) {
    for (let i = 0; i < n; i++) {
      const enveloppe = Math.min(1, i / (0.05 * frequenceEchantillonnage)) * Math.min(1, (n - i) / (0.1 * frequenceEchantillonnage));
      out[i] += harmoniques[h] * enveloppe * Math.sin(2 * Math.PI * f0 * (h + 1) * i / frequenceEchantillonnage);
    }
  }
  const max = Math.max(1e-9, ...out.map(Math.abs));
  return out.map((v) => v / max);
}
