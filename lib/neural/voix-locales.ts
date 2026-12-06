import "server-only";

/**
 * ROSTER DES VOIX NEURONALES LOCALES — pure logique de sélection.
 *
 * Après le retrait complet des moteurs de voix externes (pont ElevenLabs,
 * espace Edge-TTS public), la parole de Gen3 est produite par le moteur
 * TTS LOCAL (lib/neural/tts-local.ts — Kokoro-82M vendu dans le dépôt,
 * phonémisation espeak-ng locale). Ce module porte le ROSTER des voix
 * disponibles et la détection déterministe du personnage demandé.
 *
 * Module PUR : aucune dépendance réseau, aucun modèle — uniquement la
 * cartographie voix ↔ genre ↔ langue et la détection par expressions
 * régulières (zéro LLM, zéro requête).
 */

/** Voix locales disponibles (poids vendus dans public/models/kokoro/voices). */
export const VOIX_LOCALES = [
  "ff_siwis",
  "ff_siwis_masculine",
  "ff_siwis_enfant",
  "ff_siwis_bebe",
  "af_heart",
  "af_bella",
  "am_michael",
  "bf_emma",
  "bm_george",
] as const;

export type VoixLocale = (typeof VOIX_LOCALES)[number];

/** Voix par défaut : féminine française (convention plateforme). */
export const VOIX_DEFAUT: VoixLocale = "ff_siwis";

/** Métadonnées par voix : langue espeak-ng, genre, transposition éventuelle
 *  (la voix masculine française est DÉRIVÉE localement de ff_siwis par
 *  transposition — Kokoro v1.0 n'embarque pas de voix masculine FR ; la
 *  dérivation est assumée dans les métadonnées, jamais déguisée). */
export const METADONNEES_VOIX: Record<
  VoixLocale,
  { langue: "fr-fr" | "en-us" | "en-gb"; genre: "féminin" | "masculin" | "enfant" | "bébé"; transpositionDemiTons?: number; label: string }
> = {
  ff_siwis: { langue: "fr-fr", genre: "féminin", label: "Française (féminine)" },
  ff_siwis_masculine: {
    langue: "fr-fr",
    genre: "masculin",
    // it.153b — renforcée de -3 à -6.5 demi-tons : à -3 la F0 restait dans
    // la plage féminine (~180-200 Hz) et la voix était perçue féminine
    // (retour utilisateur). -6.5 ramène la F0 sous ~165 Hz (plage
    // masculine) tout en conservant la durée (asetrate + atempo).
    transpositionDemiTons: -6.5,
    label: "Française (masculine, dérivée par transposition locale)",
  },
  // it.154 — voix dérivées âge : transposition calée sur les plages F0
  // RÉELLES mesurées dans la banque de voix (data/banque-voix — FLEURS,
  // ESC-50, Kaggle) : enfant ≈ +6 st (~290 Hz, plage 250-350), bébé
  // ≈ +10 st (~460 Hz, plage 350-600 des pleurs/vocalises).
  ff_siwis_enfant: {
    langue: "fr-fr",
    genre: "enfant",
    transpositionDemiTons: 6,
    label: "Française (enfant, dérivée par transposition locale)",
  },
  ff_siwis_bebe: {
    langue: "fr-fr",
    genre: "bébé",
    transpositionDemiTons: 10,
    label: "Française (bébé, dérivée par transposition locale)",
  },
  af_heart: { langue: "en-us", genre: "féminin", label: "Anglaise US (féminine)" },
  af_bella: { langue: "en-us", genre: "féminin", label: "Anglaise US (féminine, chaleureuse)" },
  am_michael: { langue: "en-us", genre: "masculin", label: "Anglaise US (masculine)" },
  bf_emma: { langue: "en-gb", genre: "féminin", label: "Anglaise UK (féminine)" },
  bm_george: { langue: "en-gb", genre: "masculin", label: "Anglaise UK (masculine)" },
};

/** Détection de PERSONNAGE (déterministe, zéro LLM) : le mot de genre
 *  APPARU EN PREMIER dans la demande désigne le sujet de la voix —
 *  « une femme qui se présente devant un homme » → VOIX FÉMININE (la femme
 *  parle, l'homme écoute). La féminine reste le défaut (convention
 *  plateforme). */
export const RE_PERSONNAGE_MASCULIN = /(?<![a-zà-öø-ÿ0-9])(homme|masculin|masculine|mec|gar[çc]on|monsieur|p[èe]re|papa|voix d[''’]?homme|man|male|father)(?![a-zà-öø-ÿ0-9])/iu;
export const RE_PERSONNAGE_FÉMININ = /(?<![a-zà-öø-ÿ0-9])(femme|féminin|f[ée]minine|meuf|fille|dame|madame|m[èe]re|maman|voix d[''’]?femme|woman|female|mother)(?![a-zà-öø-ÿ0-9])/iu;

export function personnageMasculin(texte: string): boolean {
  return RE_PERSONNAGE_MASCULIN.test(texte);
}

export function personnageFéminin(texte: string): boolean {
  return RE_PERSONNAGE_FÉMININ.test(texte);
}

/** it.154 — âges du parleur : enfant (parole) et bébé (vocalises/pleurs).
 *  Les plages acoustiques réelles sont mesurées dans la banque de voix. */
export const RE_PERSONNAGE_ENFANT = /(?<![a-zà-öø-ÿ0-9])(enfant|enfants|gamin|gamine|gosse|adolescent|adolescente|ado|child|kid)(?![a-zà-öø-ÿ0-9])/iu;
export const RE_PERSONNAGE_BEBE = /(?<![a-zà-öø-ÿ0-9])(b[ée]b[ée]s?|nourrissons?|nouveau[- ]n[ée]s?|baby|infant)(?![a-zà-öø-ÿ0-9])/iu;

export function personnageEnfant(texte: string): boolean {
  return RE_PERSONNAGE_ENFANT.test(texte);
}

export function personnageBébé(texte: string): boolean {
  return RE_PERSONNAGE_BEBE.test(texte);
}

export interface ChoixVoix {
  /** Voix locale à employer (poids vendus — aucun service externe). */
  voixLocale: VoixLocale;
  genre: "féminin" | "masculin" | "enfant" | "bébé";
  /** Étiquette ACCORDÉE pour « voix ___ » dans les messages utilisateur. */
  genreLabel: "féminine" | "masculine" | "d'enfant" | "de bébé";
  /** Note honnête si la demande régionale ne peut pas être honorée
   *  localement (accent québécois/belge/suisse → voix standard). */
  note?: string;
}

/** Choisit la voix selon le PERSONNAGE décrit dans la demande (zéro LLM) :
 *  it.154 — le PARLEUR est le mot de personnage APPARU EN PREMIER parmi
 *  {bébé, enfant, homme, femme} : « une femme qui parle à son bébé » →
 *  voix féminine (la femme parle) ; « le bébé répond à sa mère » → voix
 *  bébé. À index égal, priorité bébé > enfant > masculin > féminin
 *  (le plus spécifique désigne le sujet). La langue est déduite du
 *  CONTENU ; les accents régionaux demandés sont honnêtement signalés. */
export function choisirVoixSelonPersonnage(demande: string): ChoixVoix {
  const t = demande.toLowerCase();
  const anglais = /\b(english|anglais|angla[ïi]se|british|am[ée]ricain)\b/.test(t);
  const régional = /\bqu[ée]b[ée]cois\b|\bcanadien\b|\bbelge\b|\bsuisse\b/.test(t);
  const noteRégionale = régional && !anglais
    ? "Les accents régionaux (québécois, belge, suisse) ne sont pas encore embarqués dans le moteur local — la voix standard française est employée."
    : undefined;

  const bebe = RE_PERSONNAGE_BEBE.exec(t);
  const enfant = RE_PERSONNAGE_ENFANT.exec(t);
  const masculin = RE_PERSONNAGE_MASCULIN.exec(t);
  const féminin = RE_PERSONNAGE_FÉMININ.exec(t);
  const candidats: Array<{ voixLocale: VoixLocale; genre: ChoixVoix["genre"]; genreLabel: ChoixVoix["genreLabel"]; index: number }> = [];
  if (bebe) candidats.push({ voixLocale: "ff_siwis_bebe", genre: "bébé", genreLabel: "de bébé", index: bebe.index });
  if (enfant) candidats.push({ voixLocale: "ff_siwis_enfant", genre: "enfant", genreLabel: "d'enfant", index: enfant.index });
  if (masculin) candidats.push({ voixLocale: "ff_siwis_masculine", genre: "masculin", genreLabel: "masculine", index: masculin.index });
  if (féminin) candidats.push({ voixLocale: "ff_siwis", genre: "féminin", genreLabel: "féminine", index: féminin.index });
  const priorite: Record<ChoixVoix["genre"], number> = { "bébé": 0, enfant: 1, masculin: 2, "féminin": 3 };
  candidats.sort((a, b) => a.index - b.index || priorite[a.genre] - priorite[b.genre]);
  const parleur = candidats[0];
  const voixMasculine = parleur?.genre === "masculin";

  if (anglais) {
    // bébé/enfant en anglais : les dérivées âge reposent sur la base
    // française (honnêteté : signalée dans la note).
    const noteAnglais = parleur && (parleur.genre === "bébé" || parleur.genre === "enfant")
      ? "Voix d'âge dérivée sur la base française (aucune voix enfant/bébé anglaise embarquée)."
      : undefined;
    const notes = [noteRégionale, noteAnglais].filter(Boolean).join(" ");
    const estBritannique = /\b(british|angla[ïi]se|royaume[- ]uni|uk)\b/.test(t);
    const voix: VoixLocale = parleur?.genre === "bébé" || parleur?.genre === "enfant"
      ? parleur.voixLocale
      : estBritannique
        ? (voixMasculine ? "bm_george" : "bf_emma")
        : (voixMasculine ? "am_michael" : "af_heart");
    return {
      voixLocale: voix,
      genre: parleur?.genre ?? "féminin",
      genreLabel: parleur?.genreLabel ?? "féminine",
      ...(notes ? { note: notes } : {}),
    };
  }

  return {
    voixLocale: parleur?.voixLocale ?? "ff_siwis",
    genre: parleur?.genre ?? "féminin",
    genreLabel: parleur?.genreLabel ?? "féminine",
    ...(noteRégionale ? { note: noteRégionale } : {}),
  };
}

/** La voix demandée appartient-elle au roster local ? */
export function estVoixLocale(voix: string): voix is VoixLocale {
  return (VOIX_LOCALES as readonly string[]).includes(voix);
}
