"use client";

/**
 * MANIFESTE DES MODÈLES MÉDIA — 100 % LOCAL : lit le manifeste servi par le
 * SITE (/models/media/MANIFEST.json). Les poids voix Kokoro sont VENDUS
 * sous public/models/kokoro (servis en /models/kokoro). Le SD photoréal
 * navigateur n'a PAS de poids vendus : si le manifeste est absent (404),
 * le moteur photoréal navigateur doit se désactiver proprement — le
 * moteur photoréal SERVEUR (gen3) est utilisé à la place. Aucune URL
 * externe : toutes les résolutions restent sur l'origine du site.
 */

/** Identifiant LOCAL du référentiel média (poids servis par le site). */
export const REPO_MEDIA_GEN3IA = "gen3ia-local";
/** Base des poids média — même origine, aucun réseau externe. */
export const BASE_HF = "/models";

export interface ManifesteMédia {
  name?: string;
  version?: number;
  browser_inference?: {
    sd?: {
      dir?: string;
      steps?: number;
      dtype?: string;
      /** Pas DDIM du mode qualité « haute » (v2 « géants » — défaut 26). */
      steps_haute?: number;
      /** Grille (côté carré) du mode haute si la VRAM le permet. */
      grille_haute?: number;
    };
    kokoro?: { dir?: string; voice_fr?: string; dtype?: string };
  };
  [k: string]: unknown;
}

let manifeste: ManifesteMédia | null = null;
let enCours: Promise<ManifesteMédia> | null = null;

/** Charge le manifeste LOCAL (une fois, promesse partagée). */
export async function chargerManifeste(): Promise<ManifesteMédia> {
  if (manifeste) return manifeste;
  if (enCours) return enCours;
  enCours = (async () => {
    const r = await fetch(`${BASE_HF}/media/MANIFEST.json`, { cache: "force-cache" });
    if (!r.ok) {
      // HONNÊTETÉ : pas de poids SD vendus → le moteur photoréal navigateur
      // se désactive proprement ; le moteur photoréal SERVEUR est utilisé.
      throw new Error(`Manifeste média local indisponible (${r.status}) — moteur photoréal serveur utilisé.`);
    }
    manifeste = (await r.json()) as ManifesteMédia;
    return manifeste;
  })();
  return enCours;
}

/** URL locale d'un fichier média (path relatif sous /models/media). */
export function urlModèle(chemin: string): string {
  return `${BASE_HF}/media/${chemin.replace(/^\//, "")}`;
}

/** Répertoire SD effectif (défaut : sd-photoreal — poids NON vendus). */
export async function dirSd(): Promise<string> {
  try {
    const m = await chargerManifeste();
    return m.browser_inference?.sd?.dir ?? "sd-photoreal";
  } catch {
    return "sd-photoreal";
  }
}

/** Répertoire Kokoro effectif (défaut : kokoro — poids VENDUS). */
export async function dirKokoro(): Promise<string> {
  try {
    const m = await chargerManifeste();
    return m.browser_inference?.kokoro?.dir ?? "kokoro";
  } catch {
    return "kokoro";
  }
}

/**
 * Pas DDIM du mode qualité « haute » — lu depuis le manifeste local.
 * Repli : 26. La valeur manifeste est bornée 12…34 côté image-engine.
 */
export async function pasQualitéHaute(): Promise<number> {
  try {
    const m = await chargerManifeste();
    return m.browser_inference?.sd?.steps_haute ?? 26;
  } catch {
    return 26;
  }
}
