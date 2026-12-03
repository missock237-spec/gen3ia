/**
 * VISION SÉMANTIQUE LOCALE (audit 2026-12 — P1 débloqué en amont) : la
 * compréhension d'image du cerveau (LOT 6) était « statistique » —
 * luminance, contraste, bords, couleur dominante. Elle ne savait PAS
 * nommer ce que l'image montre. L'audit a classé cette limite comme le
 * cœur du fossé commercial multimodal.
 *
 * Comblé ici : catégorisation sémantique 100 % LOCAL via CLIP
 * (zero-shot image classification, ONNX via @huggingface/transformers —
 * dépendance directe déclarée). CLIP rapproche l'image d'une grille de
 * prompts EN ANGLAIS (langue d'entraînement du modèle) et chaque prompt
 * est remappé vers une étiquette FRANÇAISE déclarée.
 *
 * Honnêteté (doctrine du dépôt) :
 *  · le résultat est une CATÉGORISATION bornée par la grille déclarée —
 *    PAS une description générative : rien n'est inventé au-delà des
 *    étiquettes et de leurs scores ;
 *  · les étiquettes sous le seuil de fiabilité sont ÉCARTÉES ; si toutes
 *    le sont, `fiable` vaut false et la description le DIT (le cerveau
 *    refuse d'inventer) — les mesures statistiques du LOT 6 restent
 *    alors la seule compréhension disponible ;
 *  · les scores bruts [0..1] sont reportés tels quels, arrondis au
 *    millième ;
 *  · le classifieur est INJECTABLE (tests sans réseau ni modèle).
 */

/** Étiquette déclarée de la grille de catégorisation. */
export interface EtiquetteScene {
  /** Étiquette FRANÇAISE renvoyée à l'utilisateur. */
  readonly etiquette: string;
  /** Prompt EN ANGLAIS passé à CLIP (langue d'entraînement du modèle). */
  readonly prompt: string;
}

/**
 * Grille de catégorisation déclarée (bilingue prompt↔étiquette). Vise les
 * scènes fréquentes d'un usage professionnel francophone : documents,
 * captures d'écran, scènes de vie. Extensible sans changer le contrat.
 */
export const ETIQUETTES_SCENE: readonly EtiquetteScene[] = [
  { etiquette: "portrait de personne", prompt: "a photograph of a person portrait" },
  { etiquette: "photo de groupe", prompt: "a group photo of several people" },
  { etiquette: "document ou papier scanné", prompt: "a scanned paper document or form" },
  { etiquette: "facture ou reçu", prompt: "an invoice or payment receipt with amounts" },
  { etiquette: "capture d'écran d'interface", prompt: "a screenshot of a computer or phone user interface" },
  { etiquette: "capture d'écran de code", prompt: "a screenshot of source code in a code editor" },
  { etiquette: "graphique ou diagramme", prompt: "a chart, graph or data diagram" },
  { etiquette: "tableau de données", prompt: "a data table or spreadsheet" },
  { etiquette: "note manuscrite", prompt: "a handwritten note on paper" },
  { etiquette: "tableau blanc", prompt: "a whiteboard with drawings or writing" },
  { etiquette: "signature manuscrite", prompt: "a handwritten signature" },
  { etiquette: "plat de nourriture", prompt: "a plate of food or a meal" },
  { etiquette: "bâtiment ou architecture", prompt: "a building or architecture exterior" },
  { etiquette: "pièce intérieure", prompt: "an indoor room interior" },
  { etiquette: "paysage naturel", prompt: "a natural landscape scenery" },
  { etiquette: "montagne", prompt: "a mountain landscape" },
  { etiquette: "mer ou plage", prompt: "a sea or beach view" },
  { etiquette: "animal", prompt: "an animal or pet" },
  { etiquette: "véhicule", prompt: "a car or vehicle" },
  { etiquette: "rue ou ville", prompt: "a city street with traffic" },
  { etiquette: "carte géographique", prompt: "a geographic map" },
  { etiquette: "page de livre", prompt: "a book or magazine page with text" },
  { etiquette: "logo", prompt: "a brand logo" },
  { etiquette: "fleur ou plante", prompt: "a close-up of a flower or plant" },
  { etiquette: "ciel nocturne ou espace", prompt: "a night sky or space scene" },
  { etiquette: "scène sportive", prompt: "a sports scene or match" },
  { etiquette: "machine ou outil", prompt: "a machine, tool or equipment" },
  { etiquette: "vêtement ou mode", prompt: "clothing or fashion item" },
] as const;

/** Résultat d'une catégorisation sémantique honnête. */
export interface SemantiqueImage {
  comprise: true;
  moteur: "clip-local-onnx";
  modele: string;
  /** Étiquettes au-dessus du seuil, triées par score décroissant. */
  etiquettes: Array<{ etiquette: string; score: number }>;
  /** Description bornée : étiquettes + scores, JAMAIS de contenu inventé. */
  descriptionHonnete: string;
  /** Faux si AUCUNE étiquette ne dépasse le seuil (refus d'inventer). */
  fiable: boolean;
}

/** Signature du classifieur — injection pour les tests (sans réseau). */
export type ClassifieurClip = (
  imagePng: Buffer,
  prompts: string[],
) => Promise<Array<{ label: string; score: number }>>;

export interface OptionsSemantique {
  /** Repo Hugging Face du modèle ONNX (défaut : Xenova/clip-vit-base-patch32). */
  modele?: string;
  /** Seuil de fiabilité en dessous duquel l'étiquette est écartée (défaut 0.12). */
  seuil?: number;
  /** Nombre maximal d'étiquettes renvoyées (défaut 4). */
  topK?: number;
  /** Injection de test : classifieur pré-maqué. */
  classifieur?: ClassifieurClip;
}

const MODELE_DEFAUT = "Xenova/clip-vit-base-patch32";

type PipelineZeroShot = (image: unknown, labels: string[]) => Promise<Array<{ label: string; score: number }>>;

/** Cache process du pipeline CLIP (chargé une fois par modèle). */
let cacheClassifieur: ClassifieurClip | null = null;

type ModuleTransformers = {
  pipeline: (tache: string, modele: string, opts?: { dtype?: string }) => Promise<unknown>;
  RawImage: { fromBlob: (blob: Blob) => Promise<unknown> };
};

/** Charge CLIP en local (modèle en cache HF après le 1er appel). */
async function chargerClassifieur(modele: string): Promise<ClassifieurClip> {
  if (cacheClassifieur) return cacheClassifieur;
  const mod = (await import("@huggingface/transformers")) as unknown as ModuleTransformers;
  const pipe = (await mod.pipeline("zero-shot-image-classification", modele, { dtype: "q8" })) as PipelineZeroShot;
  cacheClassifieur = async (imagePng, prompts) => {
    // Image décodée localement (RawImage) puis inférence CLIP — rien ne
    // quitte la machine (le premier appel télécharge le modèle, comme kokoro).
    const image = await mod.RawImage.fromBlob(new Blob([new Uint8Array(imagePng)]));
    const brut = await pipe(image, prompts);
    return brut.map((entree) => ({ label: entree.label, score: entree.score }));
  };
  return cacheClassifieur;
}

/**
 * Catégorise une image EN LOCAL (CLIP zero-shot) contre la grille
 * déclarée. L'image est passée au modèle telle quelle : le pré-traitement
 * (redimensionnement, normalisation) est le travail déterministe du
 * modèle lui-même — aucune retouche de contenu.
 */
export async function comprendreImageSemantiquement(buffer: Buffer, options: OptionsSemantique = {}): Promise<SemantiqueImage> {
  const modele = options.modele ?? MODELE_DEFAUT;
  const seuil = options.seuil ?? 0.12;
  const topK = Math.max(1, Math.min(options.topK ?? 4, ETIQUETTES_SCENE.length));
  if (buffer.length === 0) throw new Error("image vide (refus honnête — jamais de fausse catégorisation)");

  const classifieur = options.classifieur ?? (await chargerClassifieur(modele));
  const prompts = ETIQUETTES_SCENE.map((e) => e.prompt);
  const brut = await classifieur(buffer, prompts);

  const promptVersEtiquette = new Map(ETIQUETTES_SCENE.map((e) => [e.prompt, e.etiquette] as const));
  const etiquettes = [...brut]
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .filter((e) => e.score >= seuil)
    .map((e) => ({
      etiquette: promptVersEtiquette.get(e.label) ?? e.label,
      score: Math.round(e.score * 1000) / 1000,
    }));

  const fiable = etiquettes.length > 0;
  const descriptionHonnete = fiable
    ? `catégories visuelles vraisemblables : ${etiquettes
        .map((e) => `${e.etiquette} (${e.score})`)
        .join(", ")} — catégorisation locale CLIP contre une grille déclarée, PAS une description exhaustive du contenu`
    : "aucune catégorie au-dessus du seuil de fiabilité — le cerveau refuse d'inventer un contenu (les mesures statistiques du LOT 6 restent la seule compréhension disponible)";

  return { comprise: true, moteur: "clip-local-onnx", modele, etiquettes, descriptionHonnete, fiable };
}

/** Métrique de surface (audit 2026-12 : la sémantique entre dans la surface du cerveau). */
export function surfaceSemantique(): { moteur: string; modele: string; tailleGrille: number } {
  return { moteur: "clip-local-onnx", modele: MODELE_DEFAUT, tailleGrille: ETIQUETTES_SCENE.length };
}
