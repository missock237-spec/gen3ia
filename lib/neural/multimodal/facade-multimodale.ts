/**
 * FAÇADE MULTIMODALE — Gen3 nouvelle génération.
 *
 * Un prompt utilisateur → une LIVRAISON COMPLÈTE : image, voix,
 * chacune avec son niveau de réalisme HONNÊTE et son fournisseur. Les
 * fournisseurs réels (diffusion / TTS neuronal / vidéo frontière) se
 * branchent par interface — sans eux, les générateurs structurels locaux
 * produisent des fichiers réels (PNG/WAV/AVI décodables) immédiatement.
 */

import { planifierScene, type PlanScene } from "./encodeur-prompt-scene";
import { genererImage, type FournisseurImages, type RenduImage } from "./generateur-images";
import { genererVoix, type FournisseurVoix, type ProfilVoix } from "./generateur-voix";
import { tenterDiffusionLocale } from "./fournisseur-diffusion";
import { FournisseurPhotorealLocal, verifierDisponibilitePhotoreal } from "./fournisseur-photoreal";

export interface LivraisonMultimodale {
  image: RenduImage;
  audio: { wav: Buffer; niveauRealisme: "structurel-local" | "photoréaliste-réseau"; fournisseur: string };
  plan: PlanScene;
  /** Texte prononcé : le prompt lu par la voix de Gen3. */
  textePrononce: string;
}

export interface FournisseursMultimodaux {
  images?: FournisseurImages;
  voix?: FournisseurVoix;
}

/**
 * Crée la livraison complète d'un prompt. Le profil de voix est requis
 * (capturé AVEC consentement) — sans profil, la voix par défaut est
 * générée à partir d'un profil neutre DECLARÉ (jamais d'imitation).
 */
export async function creerLivraisonMultimodale(prompt: string, profil: ProfilVoix, fournisseurs: FournisseursMultimodaux = {}, options: { largeur?: number; hauteur?: number } = {}): Promise<LivraisonMultimodale> {
  const plan = planifierScene(prompt);
  // Mode strict : une demande photoréaliste ne doit jamais être remplacée
  // silencieusement par une image structurelle ou une diffusion 32×32.
  const photoStrict = process.env.GEN3_IMAGE_REQUIRE_PHOTOREAL === "1";
  let image: RenduImage;
  if (photoStrict) {
    const disponibilite = await verifierDisponibilitePhotoreal();
    if (!disponibilite.ok) throw new Error(`GEN3_PHOTOREAL_UNAVAILABLE: ${disponibilite.raison}`);
    image = await genererImage(plan, new FournisseurPhotorealLocal());
  } else {
    // Mode compatibilité : diffusion locale (basse résolution), puis fournisseur
    // configuré, puis composition structurelle explicitement étiquetée.
    const diffusion = await tenterDiffusionLocale(plan).catch(() => null);
    image = diffusion ?? (await genererImage(plan, fournisseurs.images, options.largeur ?? 512, options.hauteur ?? 384));
  }
  const textePrononce = `Voici ${plan.sujet} : ${prompt}`;
  const audio = await genererVoix(textePrononce, profil, fournisseurs.voix);
  return { image, audio, plan, textePrononce };
}
