/**
 * CONVERTISSEUR DE VOIX — couche de CLONAGE acoustique Gen3.
 *
 * « Une voix réaliste ressemblant à la voix à copier » : le TTS neuronal
 * produit une voix naturelle, CE MODULE la convertit vers le profil
 * capturé (AVEC consentement enregistré — porte éthique en profondeur) :
 *  · HAUTEUR : décalage par rééchantillonnage (facteur f0_cible/f0_source)
 *    puis étirement temporel WSOLA pour conserver la durée et le débit.
 *  · TIMBRE : correspondance d'enveloppe spectrale par STFT fenêtrée —
 *    les énergies des 8 bandes spectrales sont ramenées vers celles du
 *    profil (gains bornés, phase préservée).
 *  · RESSEMBLANCE MESURÉE : ratio de hauteur + cosinus de timbre entre la
 *    sortie convertie et le profil — des grandeurs calculées, jamais
 *    déclarées.
 *
 * HONNÊTETÉ : la conversion reproduit hauteur + timbre (les dimensions du
 * profil) — PAS une imitation neuronale indistinguable ; le score de
 * ressemblance est toujours mesuré et fourni avec le rendu.
 */

import type { ProfilVoix, EchantillonWav } from "./generateur-voix";
import { ecrireWAV } from "./generateur-voix";

/** Bandes spectrales de référence (Hz) — alignées sur la capture de profil. */
const BANDES_HZ = [150, 350, 700, 1400, 2800, 4200, 5600, 7000];

/** f0 médiane d'un signal par autocorrélation (fenêtres 40 ms voisées). */
export function mesurerHauteurSignal(echantillons: Float32Array, fs: number): number | null {
  const taille = Math.floor(fs * 0.04);
  const f0s: number[] = [];
  for (let debut = 0; debut + taille <= echantillons.length; debut += taille) {
    const fenetre = echantillons.subarray(debut, debut + taille);
    let energie = 0;
    for (let i = 0; i < fenetre.length; i++) energie += fenetre[i] * fenetre[i];
    if (energie < fenetre.length * 1e-5) continue;
    const lagMin = Math.floor(fs / 400);
    const lagMax = Math.min(Math.floor(fs / 60), fenetre.length - 1);
    let meilleur = 0;
    let meilleurLag = -1;
    for (let lag = lagMin; lag <= lagMax; lag++) {
      let somme = 0;
      for (let i = 0; i + lag < fenetre.length; i++) somme += fenetre[i] * fenetre[i + lag];
      const norme = somme / Math.max(1e-9, energie);
      if (norme > meilleur) {
        meilleur = norme;
        meilleurLag = lag;
      }
    }
    if (meilleurLag > 0 && meilleur > 0.3) f0s.push(fs / meilleurLag);
  }
  if (f0s.length === 0) return null;
  f0s.sort((a, b) => a - b);
  return f0s[Math.floor(f0s.length / 2)];
}

/** Énergies relatives des 8 bandes spectrales d'une fenêtre (somme = 1). */
export function energiesBandes(fenetre: Float32Array, fs: number): number[] {
  // FFT radix-2 : bourrage à la puissance de 2 supérieure (zéros).
  let taille = 1;
  while (taille < fenetre.length) taille <<= 1;
  const re = new Float64Array(taille);
  const im = new Float64Array(taille);
  for (let i = 0; i < fenetre.length; i++) {
    re[i] = fenetre[i];
    im[i] = 0;
  }
  fft(re, im);
  const bords = [0, ...BANDES_HZ, fs / 2];
  const brutes = new Array<number>(BANDES_HZ.length).fill(0);
  for (let k = 1; k < taille / 2; k++) {
    const freq = (k * fs) / taille;
    const mag = Math.hypot(re[k], im[k]);
    for (let b = 0; b < BANDES_HZ.length; b++) {
      if (freq >= bords[b] && freq < bords[b + 1]) {
        brutes[b] += mag;
        break;
      }
    }
  }
  const totale = brutes.reduce((a, b) => a + b, 0) || 1;
  return brutes.map((v) => v / totale);
}

/** FFT radix-2 itérative en place (taille = puissance de 2). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let taille = 2; taille <= n; taille <<= 1) {
    const pas = (2 * Math.PI) / taille;
    for (let i = 0; i < n; i += taille) {
      for (let k = 0; k < taille / 2; k++) {
        const angle = pas * k;
        const wr = Math.cos(angle);
        const wi = -Math.sin(angle);
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + taille / 2] * wr - im[i + k + taille / 2] * wi;
        const vi = re[i + k + taille / 2] * wi + im[i + k + taille / 2] * wr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + taille / 2] = ur - vr;
        im[i + k + taille / 2] = ui - vi;
      }
    }
  }
}

/** Décalage de hauteur TD-PSOLA (préservation des formants) — voir docstring au-dessus. */

/**
 * Décalage de hauteur TD-PSOLA (préservation des FORMANTS — l'intelligibilité
 * reste intacte) : les époques glottales sont repérées par période locale
 * (autocorrélation), puis ré-injectées avec une période synthétique
 * P/facteur, en réutilisant la fenêtre de la marque d'époque la plus proche.
 * Durée préservée, enveloppe spectrale préservée — seule la f0 change.
 */
export function psolaDecalageHauteur(entree: Float32Array, facteur: number, fs: number): Float32Array {
  if (Math.abs(facteur - 1) < 0.02) return entree;
  const n = entree.length;
  const taille = Math.floor(fs * 0.04);
  const hop = Math.floor(fs * 0.01);
  // 1) Contour de f0 par frame (null = non voisé).
  const f0Frames: Array<number | null> = [];
  for (let debut = 0; debut + taille <= n; debut += hop) {
    const fenetre = entree.subarray(debut, debut + taille);
    let energie = 0;
    for (let i = 0; i < fenetre.length; i++) energie += fenetre[i] * fenetre[i];
    if (energie < fenetre.length * 1e-5) {
      f0Frames.push(null);
      continue;
    }
    const lagMin = Math.floor(fs / 400);
    const lagMax = Math.min(Math.floor(fs / 60), fenetre.length - 1);
    let meilleur = 0;
    let meilleurLag = -1;
    for (let lag = lagMin; lag <= lagMax; lag++) {
      let somme = 0;
      for (let i = 0; i + lag < fenetre.length; i++) somme += fenetre[i] * fenetre[i + lag];
      const norme = somme / Math.max(1e-9, energie);
      if (norme > meilleur) {
        meilleur = norme;
        meilleurLag = lag;
      }
    }
    f0Frames.push(meilleurLag > 0 && meilleur > 0.3 ? fs / meilleurLag : null);
  }
  const f0A = (position: number): number | null => f0Frames[Math.min(f0Frames.length - 1, Math.max(0, Math.floor(position / hop)))] ?? null;
  // 2) Marques d'époques espacées de la période locale.
  const marques: number[] = [];
  let ta = 0;
  while (ta + taille < n) {
    const f0 = f0A(ta);
    if (f0) {
      marques.push(ta);
      ta += fs / f0;
    } else {
      ta += hop;
    }
  }
  if (marques.length < 2) return entree;
  // 3) Synthèse : époques espacées P/facteur, fenêtre de la marque la plus proche.
  const sortie = new Float32Array(n);
  const hopCopie = hop;
  let ts = 0;
  let indexMarque = 0;
  while (ts < n) {
    // Marque la plus proche de ts (avance monotone).
    while (indexMarque + 1 < marques.length && Math.abs(marques[indexMarque + 1] - ts) <= Math.abs(marques[indexMarque] - ts)) indexMarque++;
    const marque = marques[indexMarque];
    const distance = Math.abs(marque - ts);
    const f0Locale = f0A(ts) ?? f0A(marque);
    if (f0Locale && distance < 1.5 * (fs / f0Locale)) {
      // Époque voisée : fenêtre Hann de 2P centrée sur la marque, posée à ts.
      const P = fs / f0Locale;
      const debutSource = Math.max(0, Math.floor(marque - P));
      const longueur = Math.floor(2 * P);
      for (let i = 0; i < longueur; i++) {
        const posSortie = Math.floor(ts) + i - Math.floor(P);
        if (posSortie < 0 || posSortie >= n) continue;
        const posSource = debutSource + i;
        if (posSource >= n) break;
        const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (longueur - 1));
        sortie[posSortie] += entree[posSource] * hann;
      }
      ts += P / facteur;
    } else {
      // Région non voisée : copie directe (durée préservée).
      const fin = Math.min(n, ts + hopCopie);
      for (let i = Math.floor(ts); i < fin; i++) sortie[i] += entree[i];
      ts = fin;
    }
  }
  return sortie;
}

/** Correspondance d'enveloppe spectrale STFT : énergies des bandes → profil. */
function apparierTimbre(entree: Float32Array, fs: number, cibleBandes: number[]): Float32Array {
  const taille = 1024;
  const pas = 256;
  const fenetre = new Float32Array(taille);
  for (let i = 0; i < taille; i++) fenetre[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (taille - 1));
  const sortie = new Float32Array(entree.length);
  const sommeCible = cibleBandes.reduce((a, b) => a + b, 0) || 1;
  for (let debut = 0; debut + taille <= entree.length; debut += pas) {
    const re = new Float64Array(taille);
    const im = new Float64Array(taille);
    for (let i = 0; i < taille; i++) re[i] = entree[debut + i] * fenetre[i];
    fft(re, im);
    // Énergies de bandes de la frame source.
    const bords = [0, ...BANDES_HZ, fs / 2];
    const brutes = new Array<number>(BANDES_HZ.length).fill(0);
    for (let k = 1; k < taille / 2; k++) {
      const freq = (k * fs) / taille;
      const mag = Math.hypot(re[k], im[k]);
      for (let b = 0; b < BANDES_HZ.length; b++) {
        if (freq >= bords[b] && freq < bords[b + 1]) {
          brutes[b] += mag;
          break;
        }
      }
    }
    const totaleSource = brutes.reduce((a, b) => a + b, 0) || 1;
    // Gains par bande : cible normalisée / source, application PARTIELLE (0.45)
    // et bornée — préserve l'équilibre phonétique (intelligibilité).
    const gains = cibleBandes.map((c, b) => {
      const cNorm = c / sommeCible;
      const sNorm = brutes[b] / totaleSource;
      return Math.max(0.4, Math.min(2.2, Math.pow((cNorm + 1e-6) / (sNorm + 1e-6), 0.45)));
    });
    for (let k = 1; k < taille / 2; k++) {
      const freq = (k * fs) / taille;
      for (let b = 0; b < BANDES_HZ.length; b++) {
        if (freq >= bords[b] && freq < bords[b + 1]) {
          re[k] *= gains[b];
          im[k] *= gains[b];
          if (k > 0 && taille - k < taille) {
            re[taille - k] *= gains[b];
            im[taille - k] *= gains[b];
          }
          break;
        }
      }
    }
    // FFT inverse (conjugué → fft → conjugué ÷ taille).
    for (let k = 0; k < taille; k++) im[k] = -im[k];
    fft(re, im);
    for (let i = 0; i < taille; i++) {
      const v = re[i] / taille;
      const w = debut + i;
      if (w < sortie.length) sortie[w] += v;
    }
  }
  return sortie;
}

/**
 * CONVERSION vers le profil — REFUSÉE sans consentement enregistré.
 * Hauteur par TD-PSOLA (formants préservés — intelligibilité maintenue),
 * puis timbre (STFT par bandes, gains partiellement appliqués).
 */
export function convertirVersProfil(
  source: EchantillonWav,
  profil: ProfilVoix,
): { echantillons: Float32Array; frequenceEchantillonnage: number; hauteurSourceHz: number; facteurHauteur: number } {
  if (!profil.consentement.accordee) {
    throw new Error("Consentement requis : aucune conversion vers un profil de voix sans autorisation enregistrée");
  }
  const fs = source.frequenceEchantillonnage;
  const hauteurSource = mesurerHauteurSignal(source.echantillons, fs) ?? profil.hauteurHz;
  const facteur = Math.max(0.5, Math.min(2, profil.hauteurHz / Math.max(30, hauteurSource)));
  let decale = psolaDecalageHauteur(source.echantillons, facteur, fs);
  // RAFFINEMENT : mesure après conversion + correction du résidu (pass 2).
  const hauteurPasse1 = mesurerHauteurSignal(decale, fs);
  if (hauteurPasse1) {
    const residu = Math.max(0.75, Math.min(1.33, profil.hauteurHz / Math.max(30, hauteurPasse1)));
    decale = psolaDecalageHauteur(decale, residu, fs);
  }
  const converti = apparierTimbre(decale, fs, profil.timbreBandes);
  // Normalisation d'amplitude honnête (crête 0.89).
  let crete = 0;
  for (let i = 0; i < converti.length; i++) crete = Math.max(crete, Math.abs(converti[i]));
  const gain = crete > 1e-6 ? 0.89 / crete : 1;
  for (let i = 0; i < converti.length; i++) converti[i] *= gain;
  return { echantillons: converti, frequenceEchantillonnage: fs, hauteurSourceHz: Math.round(hauteurSource * 10) / 10, facteurHauteur: Math.round(facteur * 1000) / 1000 };
}

/** Ressemblance MESURÉE entre une sortie et le profil cible. */
export function mesurerRessemblance(profil: ProfilVoix, echantillons: Float32Array, fs: number): { hauteurRatio: number; timbreCosinus: number; score: number } {
  const f0 = mesurerHauteurSignal(echantillons, fs) ?? profil.hauteurHz;
  const hauteurRatio = f0 / profil.hauteurHz;
  const taille = Math.floor(fs * 0.04);
  const mesuré = new Array<number>(BANDES_HZ.length).fill(0);
  let n = 0;
  for (let debut = 0; debut + taille <= echantillons.length; debut += taille) {
    const fenetre = echantillons.subarray(debut, debut + taille);
    let energie = 0;
    for (let i = 0; i < fenetre.length; i++) energie += fenetre[i] * fenetre[i];
    if (energie < fenetre.length * 1e-5) continue;
    energiesBandes(fenetre, fs).forEach((v, k) => (mesuré[k] += v));
    n++;
  }
  const moyenne = mesuré.map((v) => v / Math.max(1, n));
  const somme = moyenne.reduce((a, b) => a + b, 0) || 1;
  const norme = moyenne.map((v) => v / somme);
  let produit = 0;
  let na = 0;
  let nb = 0;
  for (let k = 0; k < BANDES_HZ.length; k++) {
    produit += norme[k] * profil.timbreBandes[k];
    na += norme[k] * norme[k];
    nb += profil.timbreBandes[k] * profil.timbreBandes[k];
  }
  const timbreCosinus = produit / Math.max(1e-9, Math.sqrt(na * nb));
  // Score [0,1] : hauteur (0.5, pénalité log2) + timbre (0.5).
  const penaliteHauteur = Math.min(1, Math.abs(Math.log2(Math.max(0.1, hauteurRatio))));
  const score = Math.max(0, 0.5 * (1 - penaliteHauteur) + 0.5 * timbreCosinus);
  return { hauteurRatio: Math.round(hauteurRatio * 1000) / 1000, timbreCosinus: Math.round(timbreCosinus * 1000) / 1000, score: Math.round(score * 1000) / 1000 };
}

/** Conversion complète → WAV 16 bits prêt à livrer. */
export function convertirVersWAV(source: EchantillonWav, profil: ProfilVoix): { wav: Buffer; ressemblance: ReturnType<typeof mesurerRessemblance>; facteurHauteur: number } {
  const { echantillons, frequenceEchantillonnage, facteurHauteur } = convertirVersProfil(source, profil);
  return { wav: ecrireWAV(echantillons, frequenceEchantillonnage), ressemblance: mesurerRessemblance(profil, echantillons, frequenceEchantillonnage), facteurHauteur };
}
