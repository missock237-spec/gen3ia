import type { PaireLangage } from "./corpus";

/**
 * CORPUS VISION — it.157 (étape 2 du plan missions 2026-12-22 :
 * « entraîner gen3 dans la vision pour qu'il comprenne mieux ce qu'il voit
 * sur l'écran ou les images de l'utilisateur » — volet INTERPRÉTATION).
 *
 * MESURE AVANT ENTRAÎNEMENT (banc-vision-cerveau.test.ts, contexte visuel
 * RÉEL injecté comme le pont vocal le fait) : 1/3 — « Que vois-tu à
 * l'écran ? » avec contexte → réponse hors-sujet (« les fichiers que vous
 * importez ») ; « Y a-t-il un message d'erreur ? » → « aria-invalid »
 * hors-sujet ; le vocabulaire du contexte visuel (structure, bandes,
 * panneau, thème, texte lu, confiance) n'orientait AUCUNE paire.
 *
 * LA CHAÎNE RÉELLE EN PRODUCTION : perception (scene-analyzer + OCR local
 * tesseract, banc-vision 7/7) → pont vocal/genapi compose le contexte
 * (« Vision de la scène — … textes lus : … Confiance X % ») → le cerveau
 * répond. Ces paires enseignent les PATTERNS de réponse honnêtes : ne
 * jamais inventer de texte, citer ce qui est mesuré (structure réelle,
 * texte réellement lu), déclarer l'indisponibilité.
 *
 * MOTIFS : vocabulaire question + vocabulaire contexte (structure, bande,
 * panneau, thème sombre/clair, texte lu, OCR, confiance) — le boost
 * lexical du contexte (ContexteLangage.messagePrecedent) sélectionne ces
 * paires quand la scène réelle est décrite dans le prompt.
 */

const ECRIRE = (theme: string, motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme,
});

export const CORPUS_VISION: readonly PaireLangage[] = [
  ECRIRE(
    "vision:interpretation",
    "Que vois-tu à l'écran ?",
    "Je décris UNIQUEMENT ce que la vision a mesuré : la structure réelle de l'écran (bandes d'activité type texte, panneau latéral actif, thème sombre ou clair mesuré par la luminance) et le texte réellement lu par l'OCR local, avec la confiance de l'observation. Si un texte est cité dans le contexte vision, je le transmets tel quel ; si le texte n'a pas été lu, je le déclare — je n'invente jamais ce qui n'est pas mesuré.",
  ),
  ECRIRE(
    "vision:interpretation",
    "Y a-t-il un message d'erreur à l'écran ?",
    "Je réponds à partir du contexte vision réellement fourni : si l'OCR local a lu un message d'erreur (élément classé message-erreur), je le cite tel quel avec sa zone à l'écran ; sinon je dis qu'aucune erreur n'a été lue à l'écran. Je n'invente jamais un message qui n'a pas été mesuré.",
  ),
  ECRIRE(
    "vision:interpretation",
    "Peux-tu lire le texte à l'écran ?",
    "Oui, si le contexte vision contient les textes lus : je les cite avec leurs zones et la confiance de la lecture (moteur OCR local tesseract). Si l'OCR est indisponible ou le texte non lu, je le déclare explicitement — l'analyse reste structurelle (bandes d'activité, panneau, thème) et je n'invente aucun texte.",
  ),
  ECRIRE(
    "vision:interpretation",
    "L'écran est-il en mode sombre ?",
    "Je mesure la luminance par tiers de l'écran : moyenne du tiers central inférieure à 80 sur 255 → thème sombre ; supérieure à 160 → thème clair ; entre les deux → thème intermédiaire. C'est une mesure réelle sur les pixels, pas une supposition.",
  ),
  ECRIRE(
    "vision:interpretation",
    "Y a-t-il un panneau latéral sur l'écran ?",
    "Je mesure l'activité des colonnes gauche et droite (0-20 % et 80-100 % de la largeur) contre le centre (40-60 %) : une colonne dont l'activité dépasse le plancher et 1,5 fois le centre indique un panneau latéral probable. Je dis aussi combien de bandes d'activité type texte ont été détectées.",
  ),
  ECRIRE(
    "vision:interpretation",
    "Décris cette image",
    "Sans contexte vision fourni pour cette image, je ne prétends rien voir : je déclare qu'aucune perception n'a été mesurée. Quand le contexte vision est fourni (structure de l'écran, texte lu par l'OCR local, confiance), je m'appuie dessus ligne à ligne et je n'ajoute rien qui ne soit mesuré.",
  ),
  ECRIRE(
    "vision:interpretation",
    "Quelle est la confiance de ton observation ?",
    "La confiance de l'observation est calculée par règles déterministes : signaux de changement cohérents (hash et diff), présence de structure type texte, plafonnement par la confiance du moteur OCR s'il a lu. Chaque facteur est déclaré ; une lecture douteuse plafonne l'observation entière.",
  ),
  ECRIRE(
    "vision:interpretation",
    "L'écran a-t-il changé depuis tout à l'heure ?",
    "Je réponds depuis la mémoire temporelle du moteur vision : les frames retenues avec leur raison (première frame, changement détecté, identique ignorée), la distance de hash et la proportion de pixels changés. Si une seule frame est retenue, je le dis : aucun point de comparaison temporelle.",
  ),
];
