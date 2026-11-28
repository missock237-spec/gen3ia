/**
 * FOURNISSEURS RÉSEAU RÉELS — Gen3 multimodal photoréaliste.
 *
 * Implémentations CONCRÈTES des trois interfaces fournisseur, branchées
 * sur les moteurs de génération réels (diffusion image, TTS neuronal,
 * vidéo frontière avec audio) via la CLI z-ai :
 *  · IMAGE : plan de scène → prompt enrichi photoréaliste → diffusion
 *    réelle (PNG/JPEG décodable, tailles selon cadrage).
 *  · VOIX : TTS neuronal naturel → si profil AVEC consentement, conversion
 *    vers le profil (clonage acoustique mesuré, porte en profondeur) ;
 *    sans consentement → voix par défaut, JAMAIS d'imitation.
 *  · VIDÉO : prompt cinématographique enrichi (scènes + mouvements de
 *    caméra) → vidéo réelle 1920×1080 AVEC audio, récupérée par URL.
 *
 * Chaque fournisseur est honnête : en cas d'échec du moteur réel il lève
 * une erreur (jamais de sortie simulée étiquetée réseau) ; l'exécution est
 * injectable pour les tests hors ligne.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlanScene } from "./encodeur-prompt-scene";
import { enrichirPromptImage, enrichirPromptVideo } from "./enrichissement-prompt";
import type { FournisseurImages } from "./generateur-images";
import type { FournisseurVideo } from "./generateur-video";
import type { FournisseurVoix, ProfilVoix, EchantillonWav } from "./generateur-voix";
import { lireWAV, ecrireWAV } from "./generateur-voix";
import { convertirVersWAV, mesurerRessemblance } from "./convertisseur-voix";

const execFileAsync = promisify(execFile);

/** Commande exécutée (injectable pour les tests). */
export type ExecCommande = (commande: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;

/** Exécution réelle par défaut : CLI z-ai avec garde-fou de durée. */
export const execReel: ExecCommande = (commande, args) => execFileAsync(commande, args, { timeout: 900_000, maxBuffer: 64 * 1024 * 1024 });

/** Téléchargement injectable (vidéo par URL). */
export type Telechargeur = (url: string) => Promise<Buffer>;

const telechargeurReel: Telechargeur = async (url) => {
  const reponse = await fetch(url);
  if (!reponse.ok) throw new Error(`Téléchargement vidéo échoué : HTTP ${reponse.status}`);
  return Buffer.from(await reponse.arrayBuffer());
};

/** Répertoire temporaire dédié aux sorties des moteurs réels. */
async function dossierTemporaire(): Promise<string> {
  return mkdtemp(join(tmpdir(), "gen3-multimodal-"));
}

/** Taille de diffusion selon le cadrage du plan (déterministe). */
function taillePourCadrage(cadrage: PlanScene["cadrage"]): string {
  switch (cadrage) {
    case "gros-plan":
      return "768x1344";
    case "plan-large":
      return "1344x768";
    default:
      return "1024x1024";
  }
}

/** Fournisseur image PHOTORÉALISTE RÉEL : plan → prompt enrichi → diffusion. */
export class FournisseurImagesReseau implements FournisseurImages {
  readonly nom = "gen3-diffusion-reseau";
  constructor(
    private readonly exec: ExecCommande = execReel,
    private readonly binaire = "z-ai",
  ) {}

  async generer(plan: PlanScene): Promise<Buffer> {
    const dossier = await dossierTemporaire();
    const sortie = join(dossier, "image.png");
    await this.exec(this.binaire, ["image", "-p", enrichirPromptImage(plan), "-o", sortie, "-s", taillePourCadrage(plan.cadrage)]);
    const image = await readFile(sortie);
    if (image.length < 1000) throw new Error("Moteur image : sortie anormalement petite (échec réel)");
    return image;
  }
}

/** Livraison voix réseau : TTS naturel + conversion clonée éventuelle. */
export interface RenduVoixReseau {
  wav: Buffer;
  /** « gen3-tts-reseau » (voix par défaut) ou « gen3-voix-clonée » (profil + consentement). */
  fournisseur: string;
  /** Ressemblance MESURÉE vers le profil (null si aucune conversion). */
  ressemblance: ReturnType<typeof mesurerRessemblance> | null;
  facteurHauteur: number | null;
}

/** Fournisseur voix RÉEL : TTS neuronal, conversion vers profil si consentement. */
export class FournisseurVoixReseau implements FournisseurVoix {
  readonly nom = "gen3-tts-reseau";
  constructor(
    private readonly exec: ExecCommande = execReel,
    private readonly binaire = "z-ai",
  ) {}

  async synthetiser(texte: string, profil: ProfilVoix | null): Promise<Buffer> {
    const brut = await this.synthetiserBrut(texte);
    if (!profil) return brut;
    if (!profil.consentement.accordee) return brut; // jamais d'imitation sans autorisation
    const converti = convertirVersWAV(lireWAV(brut), profil);
    return converti.wav;
  }

  /** Synthèse + mesures complètes (pour les tests et le benchmark). */
  async synthetiserAvecMesures(texte: string, profil: ProfilVoix): Promise<RenduVoixReseau> {
    const brut = await this.synthetiserBrut(texte);
    if (!profil.consentement.accordee) {
      return { wav: brut, fournisseur: this.nom, ressemblance: null, facteurHauteur: null };
    }
    const converti = convertirVersWAV(lireWAV(brut), profil);
    return {
      wav: converti.wav,
      fournisseur: "gen3-voix-clonée",
      ressemblance: converti.ressemblance,
      facteurHauteur: converti.facteurHauteur,
    };
  }

  private async synthetiserBrut(texte: string): Promise<Buffer> {
    const dossier = await dossierTemporaire();
    const sortie = join(dossier, "voix.wav");
    await this.exec(this.binaire, ["tts", "-i", texte, "-o", sortie, "-f", "wav"]);
    const wav = await readFile(sortie);
    if (wav.length < 1000) throw new Error("Moteur TTS : sortie anormalement petite (échec réel)");
    return wav;
  }
}

/** Vitesse TTS calibrée sur le débit mesuré du profil (bornée 0.5–1.5). */
export function vitessePourProfil(profil: ProfilVoix): number {
  return Math.max(0.5, Math.min(1.5, Math.round((profil.debitCrestesParSeconde / 2.5) * 10) / 10));
}

/** Fournisseur vidéo RÉEL : prompt cinématographique → vidéo avec audio. */
export class FournisseurVideoReseau implements FournisseurVideo {
  readonly nom = "gen3-video-reseau";
  constructor(
    private readonly exec: ExecCommande = execReel,
    private readonly telecharger: Telechargeur = telechargeurReel,
    private readonly binaire = "z-ai",
  ) {}

  async generer(plan: PlanScene): Promise<Buffer> {
    const dossier = await dossierTemporaire();
    const sortieJson = join(dossier, "video.json");
    const duree = Math.min(10, Math.max(5, Math.round(plan.sequence?.scenes.reduce((a, s) => a + s.dureeSecondes, 0) ?? 5)));
    await this.exec(this.binaire, [
      "video",
      "-p",
      enrichirPromptVideo(plan),
      "-q",
      "quality",
      "-s",
      "1920x1080",
      "--fps",
      "30",
      "-d",
      String(duree),
      "--with-audio",
      "--poll",
      "--poll-interval",
      "5",
      "--max-polls",
      "90",
      "-o",
      sortieJson,
    ]);
    const contenu = await readFile(sortieJson, "utf8");
    const url = trouverUrlVideo(contenu);
    if (!url) throw new Error("Moteur vidéo : aucune URL de résultat dans la réponse");
    return this.telecharger(url);
  }
}

/** Trouve la première URL vidéo plausible dans une réponse JSON tolérante. */
export function trouverUrlVideo(contenu: string): string | null {
  const candidats = contenu.match(/https?:\/\/[^\s"']+\.(?:mp4|mov|webm)[^\s"']*/gi) ?? [];
  return candidats[0] ?? null;
}

/** Ensemble de fournisseurs réels. */
export interface FournisseursReseau {
  images: FournisseurImagesReseau;
  voix: FournisseurVoixReseau;
  video: FournisseurVideoReseau;
}

/** Détection honnête du moteur réel (binaire présent et exécutable). */
export async function moteurReseauDisponible(exec: ExecCommande = execReel, binaire = "z-ai"): Promise<boolean> {
  try {
    await exec(binaire, ["--help"]);
    return true;
  } catch {
    return false;
  }
}

/** Usine : les trois fournisseurs réels (exécution injectable). */
export function creerFournisseursReseau(exec: ExecCommande = execReel, telecharger: Telechargeur = telechargeurReel): FournisseursReseau {
  return {
    images: new FournisseurImagesReseau(exec),
    voix: new FournisseurVoixReseau(exec),
    video: new FournisseurVideoReseau(exec, telecharger),
  };
}

/** Conversion d'un rendu voix converti → échantillons pour mesure externe. */
export function echantillonsDuWav(wav: Buffer): EchantillonWav {
  return lireWAV(wav);
}

/** Écriture WAV exportée pour les livrables (réutilisation du vrai écrivain). */
export { ecrireWAV };
