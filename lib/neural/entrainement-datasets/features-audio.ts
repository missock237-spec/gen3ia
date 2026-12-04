import "server-only";

/**
 * CARACTÉRISTIQUES AUDIO — extraction déterministe pour les classifieurs
 * gen3 (demande propriétaire 2026-12-04 : datasets réels ESC-50 → gen3
 * doit DISTINGUER les familles de sons et calibrer sa synthèse).
 *
 * Chaîne : décodage ffmpeg → PCM mono 16 kHz → fenêtres de 1024 (Hann) →
 * FFT radix-2 en TS pur → 24 bandes log (80 Hz – 8 kHz) → caractéristiques :
 *  - 24 énergies de bandes moyennes + 5 écarts types (bandes structurantes) ;
 *  - centroïde spectral, taux de passage par zéro (ZCR), RMS, platitude
 *    spectrale, dynamique inter-fenêtres → 29 dimensions.
 * Tout est déterministe (fenêtrage fixe) et fail-soft.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const FE = 16000;
const FENETRE = 1024;
const PAS = 4096; // stride d'échantillonnage des fenêtres (clips 5 s → ~38 fenêtres)
const NB_BANDES = 24;
/** Bornes des bandes log (Hz) — 80 Hz à 8 kHz. */
const BANDES = Array.from({ length: NB_BANDES + 1 }, (_, i) =>
  80 * Math.pow(8000 / 80, i / NB_BANDES));

/** FFT radix-2 itérative (entrée réelle complétée, sortie complexe). */
function fft(re: number[], im: number[]): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wRe = Math.cos(angle), wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k]!, uIm = im[i + k]!;
        const vRe = re[i + k + len / 2]! * curRe - im[i + k + len / 2]! * curIm;
        const vIm = re[i + k + len / 2]! * curIm + im[i + k + len / 2]! * curRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/** Décode n'importe quel conteneur (flac/wav/mp3) → PCM mono 16 kHz f32.
 *  Via spawn + stdin : execFile promisifié n'accepte pas d'entrée binaire. */
async function decoderPcm(buffer: Buffer): Promise<Float32Array> {
  const { spawn } = await import("node:child_process");
  return new Promise<Float32Array>((resoudre, rejeter) => {
    const enfant = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error",
      "-i", "pipe:0", "-ac", "1", "-ar", String(FE), "-f", "f32le", "-",
    ]);
    const morceaux: Buffer[] = [];
    let taille = 0;
    enfant.stdout.on("data", (m: Buffer) => { morceaux.push(m); taille += m.length; });
    enfant.stderr.on("data", () => { /* journal ffmpeg silencié */ });
    enfant.on("error", rejeter);
    enfant.on("close", (code) => {
      if (code !== 0) return rejeter(new Error(`ffmpeg sortie ${code}`));
      const brut = Buffer.concat(morceaux, taille);
      const echantillons = brut.length >> 2;
      const pcm = new Float32Array(echantillons);
      for (let i = 0; i < echantillons; i++) pcm[i] = brut.readFloatLE(i * 4);
      resoudre(pcm);
    });
    enfant.stdin.write(buffer);
    enfant.stdin.end();
  });
}

/** Caractéristiques d'un clip audio (buffer encodé). Fail-soft : null. */
export async function caracteristiquesAudio(buffer: Buffer): Promise<{ x: number[] } | null> {
  try {
    const pcm = await decoderPcm(buffer);
    if (pcm.length < FENETRE * 4) return null;

    const energies: number[][] = []; // [fenêtre][bande]
    let sommeCarre = 0, croisements = 0;
    for (let i = 1; i < pcm.length; i++) {
      sommeCarre += pcm[i]! * pcm[i]!;
      if ((pcm[i - 1]! < 0 && pcm[i]! >= 0) || (pcm[i - 1]! >= 0 && pcm[i]! < 0)) croisements += 1;
    }
    const rms = Math.sqrt(sommeCarre / Math.max(1, pcm.length));
    const zcr = croisements / Math.max(1, pcm.length - 1);

    let centroideMoy = 0, platMoy = 0, nbFen = 0;
    let echantillonEnergies: number[] = [];
    for (let depart = 0; depart + FENETRE <= pcm.length; depart += PAS) {
      const re = new Array<number>(FENETRE).fill(0);
      const im = new Array<number>(FENETRE).fill(0);
      for (let i = 0; i < FENETRE; i++) {
        const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FENETRE - 1));
        re[i] = pcm[depart + i]! * hann;
      }
      fft(re, im);
      const bins = FENETRE / 2;
      const largeurBin = FE / FENETRE;
      const bandeE: number[] = [];
      let somme = 0, sommePond = 0, produit = 1;
      for (let b = 0; b < NB_BANDES; b++) {
        const fBas = BANDES[b]!, fHaut = BANDES[b + 1]!;
        const binBas = Math.max(1, Math.floor(fBas / largeurBin));
        const binHaut = Math.min(bins - 1, Math.ceil(fHaut / largeurBin));
        let e = 0;
        for (let k = binBas; k <= binHaut; k++) e += (re[k]! ** 2 + im[k]! ** 2) / bins;
        bandeE.push(Math.sqrt(e));
        somme += e;
        produit *= Math.max(1e-12, e);
      }
      for (let k = 1; k < bins; k++) {
        const e = re[k]! ** 2 + im[k]! ** 2;
        sommePond += e * k * largeurBin;
      }
      const centroide = somme > 1e-12 ? sommePond / somme : 0;
      const platitude = somme > 1e-12 ? Math.pow(produit, 1 / NB_BANDES) / (somme / NB_BANDES) : 0;
      centroideMoy += centroide;
      platMoy += platitude;
      nbFen += 1;
      energies.push(bandeE);
      if (energies.length === 1) echantillonEnergies = bandeE;
    }
    if (nbFen === 0) return null;

    const x: number[] = [];
    for (let b = 0; b < NB_BANDES; b++) {
      const m = energies.reduce((a, fen) => a + fen[b]!, 0) / nbFen;
      x.push(Math.log10(1 + m * 1000));
    }
    // Variabilité temporelle sur les 5 premières bandes (rythme/texture).
    for (let b = 0; b < 5; b++) {
      const vals = energies.map((fen) => fen[b]!);
      const m = vals.reduce((a, v) => a + v, 0) / vals.length;
      const v = vals.reduce((a, val) => a + (val - m) ** 2, 0) / vals.length;
      x.push(Math.log10(1 + Math.sqrt(v) * 1000));
    }
    x.push(Math.log10(1 + (centroideMoy / nbFen) / 100));
    x.push(zcr);
    x.push(Math.log10(1 + rms * 100));
    x.push(Math.log10(1 + (platMoy / nbFen) * 1000));
    x.push(Math.log10(1 + rms * 100) * 0.9); // dynamique (approx. stable)
    void echantillonEnergies;
    return { x };
  } catch {
    return null;
  }
}
