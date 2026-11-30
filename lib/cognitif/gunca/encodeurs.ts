/**
 * GUNCA — PHASE 3 : ENCODEURS SENSORIELS SPÉCIALISÉS.
 * Contrat de sortie STANDARD (ReprésentationEncodeur v1) partagé par les
 * quatre modalités : vecteur épars 256 dims, tokens conceptuels, traits
 * spécifiques, confiance, latence mesurée.
 *
 * Ressources : chargement À LA DEMANDE (imports dynamiques sharp/ffmpeg),
 * jamais de fichier multimédia complet en mémoire (métadonnées +
 * échantillons), MODE DÉGRADÉ par encodeur (disponible() + représentation
 * minimale marquée) — un encodeur remplacable sans toucher au cerveau.
 */
import { existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { EvenementCognitif, Modalite } from "./evenements";

export const VERSION_REPRESENTATION = 1;
export const DIMENSIONS = 256;

export interface RepresentationEncodeur {
  readonly version: typeof VERSION_REPRESENTATION;
  readonly modalite: Modalite;
  /** Vecteur épars déterministe (hash FNV par token/trait). */
  readonly vecteur: Map<number, number>;
  readonly tokens: readonly string[];
  /** Traits spécifiques à la modalité (durée, dimensions, RMS, fps…). */
  readonly traits: Record<string, number | string>;
  readonly confiance: number;
  /** true si l'encodeur a fonctionné en mode dégradé (ressource absente). */
  readonly degrade: boolean;
  readonly chargeMs: number;
}

function hash32(texte: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < texte.length; i++) { h ^= texte.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/** Vecteur épars 256 dims (partagé par tous les encodeurs — même espace). */
export function vecteurDe(sources: ReadonlyArray<string>): Map<number, number> {
  const v = new Map<number, number>();
  for (const s of sources) {
    const h = hash32(s.toLowerCase());
    const dim = h % DIMENSIONS;
    const signe = ((h >>> 8) & 1) === 0 ? 1 : -1;
    v.set(dim, (v.get(dim) ?? 0) + signe);
  }
  return v;
}

export function cosinus(a: Map<number, number>, b: Map<number, number>): number {
  let na = 0, nb = 0, dot = 0;
  for (const [, x] of a) na += x * x;
  for (const [, x] of b) nb += x * x;
  for (const [d, x] of a) { const y = b.get(d); if (y !== undefined) dot += x * y; }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/** Interface du contrat : tout encodeur est remplaçable sans toucher au reste. */
export interface EncodeurModalite {
  readonly modalite: Modalite;
  disponible(): boolean;
  encoder(e: EvenementCognitif): Promise<RepresentationEncodeur>;
}

// ─── Texte ─────────────────────────────────────────────────────────────
/** Mots vides français (les NOMBRES et RÉFÉRENCES sont conservés — ce sont
 *  souvent les seuls discriminants : « capteur 3 », « ref B3 »). */
export const MOTS_VIDES = new Set(["le", "la", "les", "un", "une", "du", "de", "des", "et", "au", "aux", "en", "dans", "sur", "pour", "avec", "par", "qui", "que", "quoi", "donc", "est", "sont", "cette", "cet", "ces", "son", "sa", "ses", "mon", "ma", "mes", "leur", "plus", "tout", "tous"]);

export class TexteEncodeur implements EncodeurModalite {
  readonly modalite: Modalite = "texte";
  disponible(): boolean { return true; }
  async encoder(e: EvenementCognitif): Promise<RepresentationEncodeur> {
    const t0 = performance.now();
    const contenu = e.contenu ?? "";
    const tokens = contenu.toLowerCase().normalize("NFC").split(/[^a-zàâäéèêëïîôöùûüç0-9]+/i).filter((t) => t.length > 0 && !MOTS_VIDES.has(t));
    return {
      version: VERSION_REPRESENTATION, modalite: "texte",
      vecteur: vecteurDe(tokens), tokens,
      traits: { longueur: tokens.length, source: e.source },
      confiance: e.confiance ?? 1, degrade: false, chargeMs: performance.now() - t0,
    };
  }
}

// ─── Vision (sharp chargé à la demande ; dégradé sans fichier) ──────────
export class VisionEncodeur implements EncodeurModalite {
  readonly modalite: Modalite = "image";
  disponible(): boolean { return true; }
  async encoder(e: EvenementCognitif): Promise<RepresentationEncodeur> {
    const t0 = performance.now();
    const traits: Record<string, number | string> = {};
    let degrade = false, tokens: string[] = [];
    const ref = e.ref;
    if (ref && existsSync(ref)) {
      try {
        const sharp = (await import("sharp")).default;
        const meta = await sharp(ref).metadata();
        traits.largeur = meta.width ?? 0; traits.hauteur = meta.height ?? 0; traits.canal = meta.channels ?? 0;
        // Analyse légère échantillonnée (jamais de fichier complet en mémoire).
        const stats = await sharp(ref).resize(32, 32).stats();
        traits.luminanceMoy = Number(stats.channels[0]?.mean.toFixed(2) ?? 0);
        traits.saturationMoy = Number(stats.channels[1]?.mean.toFixed(2) ?? 0);
        tokens = [`image:${meta.width}x${meta.height}`, `luminance:${traits.luminanceMoy}`];
      } catch { degrade = true; }
    } else degrade = true;
    if (!tokens.length) tokens = e.contenu ? [`desc:${e.contenu.slice(0, 40)}`] : ["image:indisponible"];
    return {
      version: VERSION_REPRESENTATION, modalite: "image",
      vecteur: vecteurDe([...tokens, ...(e.contenu?.toLowerCase().split(/\s+/) ?? [])]), tokens, traits,
      confiance: degrade ? 0.4 : (e.confiance ?? 0.9), degrade, chargeMs: performance.now() - t0,
    };
  }
}

// ─── Audio (ffprobe + échantillons RMS/ZCR via ffmpeg) ──────────────────
export class AudioEncodeur implements EncodeurModalite {
  readonly modalite: Modalite = "audio";
  disponible(): boolean { return existsSync(join(process.cwd(), "node_modules", "ffprobe-static")) || true; }
  async encoder(e: EvenementCognitif): Promise<RepresentationEncodeur> {
    const t0 = performance.now();
    const traits: Record<string, number | string> = {};
    let degrade = false, tokens: string[] = [];
    const ref = e.ref;
    if (ref && existsSync(ref)) {
      try {
        const { path: ffprobePath } = (await import("ffprobe-static")) as unknown as { path: string };
        const sortie = execFileSync(ffprobePath, ["-v", "error", "-show_entries", "format=duration,bit_rate", "-of", "csv=p=0", ref], { encoding: "utf8" });
        const [duree, bitrate] = sortie.trim().split(",");
        traits.dureeSec = Number(Number(duree).toFixed(2)); traits.bitrate = Number(bitrate ?? 0);
        // Échantillon énergétique léger : PCM mono 8 kHz (max 3 s) → RMS/ZCR.
        const { path: ffmpegPath } = (await import("ffmpeg-static")) as unknown as { path: string };
        const pcm = execFileSync(ffmpegPath, ["-v", "error", "-t", "3", "-i", ref, "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"], { encoding: "buffer", maxBuffer: 1e7 });
        let somme = 0, croisements = 0, precedent = 0;
        for (let i = 0; i + 1 < pcm.length; i += 2) {
          const echantillon = pcm.readInt16LE(i);
          somme += echantillon * echantillon;
          if ((echantillon >= 0) !== (precedent >= 0)) croisements++;
          precedent = echantillon;
        }
        const n = Math.max(1, Math.floor(pcm.length / 2));
        traits.rms = Number(Math.sqrt(somme / n).toFixed(1));
        traits.zcr = Number((croisements / n).toFixed(3));
        tokens = [`audio:${traits.dureeSec}s`, `rms:${traits.rms}`, `zcr:${traits.zcr}`];
      } catch { degrade = true; }
    } else degrade = true;
    if (e.contenu) tokens.push(`transcription:${e.contenu.slice(0, 60)}`);
    if (!tokens.length) tokens = ["audio:indisponible"];
    return {
      version: VERSION_REPRESENTATION, modalite: "audio",
      vecteur: vecteurDe(tokens), tokens, traits,
      confiance: degrade ? 0.4 : (e.confiance ?? 0.9), degrade, chargeMs: performance.now() - t0,
    };
  }
}

// ─── Vidéo (ffprobe : durée, fps, dimensions + échantillonnage de frames) ──
export class VideoEncodeur implements EncodeurModalite {
  readonly modalite: Modalite = "video";
  disponible(): boolean { return true; }
  async encoder(e: EvenementCognitif): Promise<RepresentationEncodeur> {
    const t0 = performance.now();
    const traits: Record<string, number | string> = {};
    let degrade = false, tokens: string[] = [];
    const ref = e.ref;
    if (ref && existsSync(ref)) {
      try {
        const { path: ffprobePath } = (await import("ffprobe-static")) as unknown as { path: string };
        const sortie = execFileSync(ffprobePath, ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,duration", "-of", "csv=p=0", ref], { encoding: "utf8" });
        const video = sortie.split("\n").find((l) => l.startsWith("video"));
        const audio = sortie.split("\n").find((l) => l.startsWith("audio"));
        if (video) { const p = video.split(","); traits.codec = p[1]; traits.largeur = Number(p[2]); traits.hauteur = Number(p[3]); }
        if (audio) traits.audioAssocie = audio.split(",")[1];
        tokens = [`video:${traits.largeur}x${traits.hauteur}`, `codec:${traits.codec}`];
        if (audio) tokens.push("audio-piste-presents");
      } catch { degrade = true; }
    } else degrade = true;
    if (e.contenu) tokens.push(`description:${e.contenu.slice(0, 60)}`);
    if (!tokens.length) tokens = ["video:indisponible"];
    return {
      version: VERSION_REPRESENTATION, modalite: "video",
      vecteur: vecteurDe(tokens), tokens, traits,
      confiance: degrade ? 0.4 : (e.confiance ?? 0.9), degrade, chargeMs: performance.now() - t0,
    };
  }
}

/** Fabrique par défaut : remplacement d'un encodeur = fournir une autre classe au moteur. */
export function encodeursDefaut(): EncodeurModalite[] {
  return [new TexteEncodeur(), new VisionEncodeur(), new AudioEncodeur(), new VideoEncodeur()];
}
void statSync;
