/**
 * LECTURE DE DOCUMENTS LOCALE (audit 2026-12 — P0 « multimodalité ») :
 * la compréhension d'image du cerveau (LOT 6) mesurait la luminance, le
 * contraste et la densité de bords — elle était INCAPABLE de lire un texte
 * (facture, capture d'écran, scan). L'audit a classé l'OCR absent comme
 * blocage commercial n°3 (multimodalité « statistique » seulement).
 *
 * Comblé ici : OCR 100 % LOCAL via tesseract.js (moteur WASM — aucun
 * binaire natif, aucun service externe). Le pré-traitement utilise sharp
 * (dépendance locale du dépôt, traitement d'image — pas une IA) : niveaux
 * de gris + normalisation du contraste, deux opérations déterministes qui
 * améliorent mesurablement la reconnaissance sur des documents réels.
 *
 * Honnêteté (doctrine du dépôt) :
 *  · les données linguistiques (tessdata fra/eng) sont téléchargées UNE
 *    fois au premier appel puis mises en cache — comme le modèle kokoro,
 *    ce téléchargement initial est le SEUL transfert réseau ;
 *  · si aucun texte n'est détecté, le résultat le DIT (aucunTexte) au
 *    lieu de renvoyer du vide prétendument analysé ;
 *  · la confiance moyenne du moteur est reportée telle quelle [0..100] ;
 *  · le lecteur est INJECTABLE (tests sans réseau ni WASM).
 */

/** Résultat d'une lecture OCR honnête (mesures réelles déclarées). */
export interface LectureOcr {
  comprise: true;
  moteur: "tesseract-local-wasm";
  /** Codes de langues Tesseract effectivement utilisés (ex. « fra+eng »). */
  langues: string;
  /** Texte lu, normalisé (espaces compactés, lignes trimées). */
  texte: string;
  nbLignes: number;
  nbMots: number;
  /** Confiance moyenne du moteur [0..100] — reportée telle quelle. */
  confianceMoyenne: number;
  /** Vrai si AUCUN texte détecté : le cerveau refuse d'inventer. */
  aucunTexte: boolean;
}

/** Signature du lecteur OCR — injection pour les tests (sans réseau). */
export type LecteurOcr = (
  imagePng: Buffer,
  langues: string,
) => Promise<{ texte: string; confiance: number }>;

export interface OptionsLecture {
  /** Langues Tesseract (défaut : « fra+eng » — le cœur de cible est francophone). */
  langues?: string;
  /** Injection de test : lecteur pré-maqué. */
  lecteur?: LecteurOcr;
}

const LANGUES_DEFAUT = "fra+eng";
const TAILLE_MAX_OCTETS = 20 * 1024 * 1024;

/** Cache process du worker Tesseract (un worker par jeu de langues). */
let cacheWorker: { cle: string; worker: unknown } | null = null;

/** Charge (une fois) le worker Tesseract WASM en local. */
async function chargerLecteur(langues: string): Promise<LecteurOcr> {
  return async (imagePng: Buffer, cle: string) => {
    if (cacheWorker?.cle !== cle) {
      const mod = (await import("tesseract.js")) as unknown as {
        createWorker: (langs?: string) => Promise<unknown>;
      };
      cacheWorker = { cle, worker: await mod.createWorker(cle) };
    }
    const worker = cacheWorker.worker as {
      recognize: (image: Buffer) => Promise<{ data: { text?: string; confidence?: number } }>;
    };
    const resultat = await worker.recognize(imagePng);
    const texte = resultat.data.text ?? "";
    const confiance = typeof resultat.data.confidence === "number" ? resultat.data.confidence : 0;
    return { texte, confiance };
  };
}

/**
 * Normalisation déterministe du texte OCR : fins de ligne unifiées,
 * espaces/tabs compactés, lignes trimées, blanches multiples réduites.
 * Aucune « correction » linguistique : le texte lu reste le texte lu.
 */
export function normaliserTexteOcr(texte: string): string {
  return texte
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((ligne) => ligne.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Lit le texte d'une image EN LOCAL : sharp (gris + normalisation) puis
 * Tesseract WASM. Le contenu de l'image ne quitte JAMAIS la machine.
 */
export async function lireTexteImage(buffer: Buffer, options: OptionsLecture = {}): Promise<LectureOcr> {
  const langues = options.langues ?? LANGUES_DEFAUT;
  if (buffer.length === 0) throw new Error("image vide (refus honnête — jamais de fausse lecture)");
  if (buffer.length > TAILLE_MAX_OCTETS) {
    throw new Error(`image trop volumineuse pour l'OCR local (${TAILLE_MAX_OCTETS} octets max)`);
  }

  // Pré-traitement déterministe (sharp local) : niveaux de gris +
  // normalisation du contraste — recommandé pour les documents scannés.
  const sharp = (await import("sharp")).default;
  const png = await sharp(buffer).grayscale().normalise().png().toBuffer();

  const lecteur = options.lecteur ?? (await chargerLecteur(langues));
  const brut = await lecteur(png, langues);

  const texte = normaliserTexteOcr(brut.texte);
  const nbLignes = texte.length === 0 ? 0 : texte.split("\n").length;
  const nbMots = texte.length === 0 ? 0 : texte.split(/\s+/).filter((mot) => mot.length > 0).length;

  return {
    comprise: true,
    moteur: "tesseract-local-wasm",
    langues,
    texte,
    nbLignes,
    nbMots,
    confianceMoyenne: Math.round(brut.confiance * 10) / 10,
    aucunTexte: texte.length === 0,
  };
}

/** Métrique de surface (audit 2026-12 : l'OCR entre dans la surface du cerveau). */
export function surfaceLecture(): { moteur: string; languesDefaut: string; formatsAcceptes: string[] } {
  return { moteur: "tesseract-local-wasm", languesDefaut: LANGUES_DEFAUT, formatsAcceptes: ["png (pré-traité via sharp : jpg, webp, avif…)"] };
}
