/**
 * VOIX ADAPTATIVE GEN3 — registre de voix contextuel + transcription.
 *
 * Demandes propriétaires couvertes (2026-11) :
 *  - « la voix doit s'adapter au sujet/contexte de travail » → le style de
 *    voix est DÉDUIT du texte (thème, registre, tonalité) sans config ;
 *  - « la voix dépend du personnage dans la vidéo » → chaque personnage
 *    reçoit une voix STABLE (hash déterministe du nom) sur tout le projet ;
 *  - « l'audio doit être accompagné de sa transcription » → segmentation
 *    du texte en segments datés (estimation honnête, pas d'horodatage
 *    inventé au mot près).
 *
 * Règle d'honnêteté : le module est CONSEIL — il produit un `DemandeVoix`
 * compatible avec genererVoix (voix-kokoro.ts) sans jamais appeler le
 * réseau lui-même. L'estimation de durée par segment est étiquetée comme
 * telle (estimation, pas mesure).
 *
 * Module PUR — aucune dépendance Node, aucun appel réseau, déterministe.
 */

export type LangueVoix = "fr" | "en";

/** Style de voix reconnu (registre de diction). */
export type StyleVoix =
  | "narratif_chaleureux"
  | "documentaire_grave"
  | "presentateur_professionnel"
  | "technique_energetique"
  | "contemplatif_doux"
  | "jeunesse_vif";

/** Entrée du registre de voix (compatibles voix-kokoro / Edge-TTS). */
export interface ProfilVoix {
  /** Identifiant Edge-TTS (français, voix neuronales réalistes). */
  readonly voixEdge: string;
  /** Identifiant kokoro (anglais, 82M local). */
  readonly voixKokoro: string;
  /** Débit de lecture conseillé (1 = normal). */
  readonly vitesse: number;
  /** Transposition de hauteur conseillée (demi-tons). */
  readonly hauteur: number;
  /** Décrire POURQUOI cette voix (traçabilité). */
  readonly raison: string;
}

/** Registre : voix par (langue, style) — voix stables et distinctes. */
export const REGISTRE_VOIX: Record<LangueVoix, Record<StyleVoix, ProfilVoix>> = {
  fr: {
    narratif_chaleureux: {
      voixEdge: "fr-FR-DeniseNeural",
      voixKokoro: "af_heart",
      vitesse: 0.97,
      hauteur: -1,
      raison: "voix chaleureuse posée — narration, contenus narratifs et humains",
    },
    documentaire_grave: {
      voixEdge: "fr-FR-HenriNeural",
      voixKokoro: "am_michael",
      vitesse: 0.94,
      hauteur: -3,
      raison: "voix masculine grave — documentaire, sciences, voix off sérieuse",
    },
    presentateur_professionnel: {
      voixEdge: "fr-FR-DeniseNeural",
      voixKokoro: "bf_emma",
      vitesse: 1.02,
      hauteur: 0,
      raison: "diction nette et rythmée — présentation, entreprise, tutoriels",
    },
    technique_energetique: {
      voixEdge: "fr-FR-RemyMultilingualNeural",
      voixKokoro: "am_fenrir",
      vitesse: 1.06,
      hauteur: 1,
      raison: "débit vif — technique, développement, démonstrations produit",
    },
    contemplatif_doux: {
      voixEdge: "fr-FR-VivienneMultilingualNeural",
      voixKokoro: "af_bella",
      vitesse: 0.9,
      hauteur: -2,
      raison: "voix douce lente — méditation, poésie, ambiance",
    },
    jeunesse_vif: {
      voixEdge: "fr-FR-ClaudeNeural",
      voixKokoro: "am_adam",
      vitesse: 1.08,
      hauteur: 2,
      raison: "tonalité claire et entraînante — jeunesse, divertissement",
    },
  },
  en: {
    narratif_chaleureux: {
      voixEdge: "en-US-AriaNeural",
      voixKokoro: "af_heart",
      vitesse: 0.97,
      hauteur: -1,
      raison: "warm narration voice",
    },
    documentaire_grave: {
      voixEdge: "en-US-GuyNeural",
      voixKokoro: "bm_george",
      vitesse: 0.94,
      hauteur: -3,
      raison: "deep documentary voice",
    },
    presentateur_professionnel: {
      voixEdge: "en-US-JennyNeural",
      voixKokoro: "bf_emma",
      vitesse: 1.02,
      hauteur: 0,
      raison: "clear professional diction",
    },
    technique_energetique: {
      voixEdge: "en-US-ChristopherNeural",
      voixKokoro: "am_fenrir",
      vitesse: 1.06,
      hauteur: 1,
      raison: "energetic technical pace",
    },
    contemplatif_doux: {
      voixEdge: "en-GB-SoniaNeural",
      voixKokoro: "af_bella",
      vitesse: 0.9,
      hauteur: -2,
      raison: "soft contemplative voice",
    },
    jeunesse_vif: {
      voixEdge: "en-US-AnaNeural",
      voixKokoro: "am_adam",
      vitesse: 1.08,
      hauteur: 2,
      raison: "bright lively tone",
    },
  },
};

/** Lexiques pondérés — score FR/EN par mot reconnu (détection avancée). */
const LEXIQUE_FR: Record<string, number> = {
  je: 2, tu: 2, il: 2, elle: 2, nous: 2, vous: 2, ils: 2, elles: 2,
  le: 1.5, la: 1.5, les: 1.5, un: 1, une: 1.5, des: 1.5, du: 1.5, de: 1.5,
  et: 1.5, ou: 1, mais: 2, donc: 2, or: 1, ni: 1.5, car: 1.5,
  que: 2, qui: 2, quoi: 2, dont: 2, est: 2, sont: 2, etre: 2, avoir: 2,
  cest: 2, ce: 1, cette: 1.5, cet: 1.5, ces: 1.5, mon: 1.5, ma: 1.5,
  mes: 1.5, ton: 1, ta: 1.5, tes: 1, son: 1, sa: 1.5, ses: 1.5,
  avec: 2, dans: 2, pour: 2, sur: 1.5, sans: 2, tres: 2, aussi: 2,
  bonjour: 3, merci: 3, oui: 3, non: 1, voila: 2, aujourdhui: 3,
  pourquoi: 3, comment: 1.5, maintenant: 2, ensuite: 2, puis: 1,
  faire: 2, peux: 2, veut: 2, voulez: 2, genere: 2,
  image: 1, video: 1.5, audio: 1, voix: 2, scene: 2,
};

const LEXIQUE_EN: Record<string, number> = {
  i: 2, you: 2, he: 2, she: 2, we: 2, they: 2, it: 2,
  the: 2, a: 0.8, an: 1, of: 1.2, to: 1.5, in: 1, on: 1, at: 1,
  and: 2, or: 1, but: 2, so: 1, if: 1.5, then: 1.5, else: 1.5,
  is: 2, are: 2, was: 2, were: 2, be: 2, have: 2, has: 2, do: 2, does: 2,
  this: 2, that: 1.5, these: 1.5, those: 1.5, my: 1.5, your: 1.5,
  with: 1.5, for: 1.2, from: 1.5, without: 1.5, very: 2, also: 2,
  hello: 3, thanks: 3, please: 2, welcome: 2, what: 1.5, when: 1.5,
  why: 1.5, how: 1.5, now: 1.5, generate: 2, create: 1.5, make: 1.5,
  image: 1, video: 1, audio: 1, voice: 2, scene: 1.5,
};

/** Accents français normalisés pour la comparaison lexicale. */
function normaliser(texte: string): string {
  return texte
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[''`]/g, "");
}

export interface DetectionLangue {
  readonly langue: LangueVoix;
  /** 0.5 = ambigu, 1 = certain (score normalisé honnête). */
  readonly confiance: number;
  readonly scoreFr: number;
  readonly scoreEn: number;
}

/** Détection de langue AVANCÉE (lexiques pondérés, diacritiques FR bonus). */
export function detecterLangueAvance(texte: string): DetectionLangue {
  const norm = normaliser(texte);
  const mots = norm.split(/[^a-z']+/u).filter(Boolean);
  let scoreFr = 0;
  let scoreEn = 0;
  for (const mot of mots) {
    scoreFr += LEXIQUE_FR[mot] ?? 0;
    scoreEn += LEXIQUE_EN[mot] ?? 0;
  }
  // Diacritiques français uniquement (é è ê à ç ù ô î) : signal fort.
  const diacritiques = (texte.match(/[éèêàçùôîïûœ]/giu) ?? []).length;
  scoreFr += Math.min(4, diacritiques * 0.6);
  const total = scoreFr + scoreEn;
  if (total === 0) {
    return { langue: "fr", confiance: 0.5, scoreFr: 0, scoreEn: 0 };
  }
  const langue: LangueVoix = scoreFr >= scoreEn ? "fr" : "en";
  const dominant = Math.max(scoreFr, scoreEn);
  const confiance = Math.min(1, Math.max(0.5, 0.5 + (dominant / Math.max(1, total) - 0.5) * 2));
  return { langue, confiance: Math.round(confiance * 100) / 100, scoreFr, scoreEn };
}

/** Hash FNV-1a 32 bits (déterminisme cross-runtime). */
function hashChaine(texte: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texte.length; i++) {
    h ^= texte.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Styles par ordre de dérivation (rotation stable par personnage). */
const ORDRE_STYLES: StyleVoix[] = [
  "narratif_chaleureux",
  "documentaire_grave",
  "presentateur_professionnel",
  "technique_energetique",
  "contemplatif_doux",
  "jeunesse_vif",
];

/**
 * Voix STABLE par personnage : le même nom → toujours la même voix
 * (cohérence inter-scènes demandée pour les vidéos multi-personnages).
 * Le ton (`ton`) biaise la rotation (mentor → documentaire, annonceur →
 * technique) mais reste déterministe par personnage.
 */
export function personnageVersVoix(personnage: string, langue: LangueVoix, ton?: string): ProfilVoix {
  const h = hashChaine(normaliser(personnage));
  let index = h % ORDRE_STYLES.length;
  const tonBas = normaliser(ton ?? "");
  if (tonBas) {
    if (/(prof|serieux|grave|mentor|science|document)/u.test(tonBas)) index = ORDRE_STYLES.indexOf("documentaire_grave");
    else if (/(dynamique|vif|energique|jeune|annonce)/u.test(tonBas)) index = ORDRE_STYLES.indexOf("technique_energetique");
    else if (/(doux|calme|poetique|meditation)/u.test(tonBas)) index = ORDRE_STYLES.indexOf("contemplatif_doux");
    else if (/(pro|entreprise|profess|present)/u.test(tonBas)) index = ORDRE_STYLES.indexOf("presentateur_professionnel");
  }
  const style = ORDRE_STYLES[index] ?? "narratif_chaleureux";
  const base = REGISTRE_VOIX[langue][style]!;
  // Micro-variation de hauteur par personnage (déterministe) : distingue
  // deux personnages partageant un style, sans sortir du naturel.
  const demiTons = ((h >> 8) % 5) - 2; // -2..+2
  return { ...base, hauteur: base.hauteur + demiTons, raison: `personnage « ${personnage} » → style ${style} (stable par hash)` };
}

/** Indices de thème → style de voix (adaptation au sujet demandée). */
const THEMES: Array<{ style: StyleVoix; motif: RegExp }> = [
  { style: "technique_energetique", motif: /(code|developpement|programmation|logiciel|api|donn[eé]es|technique|tech|informatique|ing[eé]nieur)/u },
  { style: "documentaire_grave", motif: /(science|histoire|documentaire|recherche|[eé]tude|m[eé]decine|espace|plan[eè]te|univers|analyse)/u },
  { style: "contemplatif_doux", motif: /(m[eé]ditation|po[eè]me|po[eé]sie|relaxation|r[eê]verie|calme|zen|nature amb)/u },
  { style: "jeunesse_vif", motif: /(jeu|dessin anim[eé]|com[eé]die|fun|divertissement|f[eê]te)/u },
  { style: "presentateur_professionnel", motif: /(entreprise|vende|marketing|pr[eé]sentation|tutoriel|produit|service|reporting)/u },
];

export interface SelectionVoixAdaptative {
  /** Demande prête à passer à genererVoix (voix-kokoro.ts). */
  readonly demandeVoix: {
    readonly texte: string;
    readonly langue: LangueVoix;
    readonly voixKokoro: string;
    readonly voixEdge: string;
  };
  readonly style: StyleVoix;
  readonly profil: ProfilVoix;
  /** Traçabilité honnête de la décision. */
  readonly meta: {
    readonly detection: DetectionLangue;
    readonly theme: string | null;
    readonly personnage: string | null;
    readonly raison: string;
  };
}

/**
 * Sélectionne la voix adaptée au contexte : personnage > thème > style par
 * défaut. Zéro configuration utilisateur — la voix s'adapte au sujet.
 */
export function selectionnerVoixAdaptative(params: {
  texte: string;
  personnage?: string;
  ton?: string;
  theme?: string;
  langue?: LangueVoix;
}): SelectionVoixAdaptative {
  const detection = detecterLangueAvance(params.texte);
  const langue = params.langue ?? detection.langue;

  // 1) Personnage nommé → voix stable par personnage (priorité absolue).
  if (params.personnage && params.personnage.trim().length > 0) {
    const profil = personnageVersVoix(params.personnage, langue, params.ton);
    return {
      demandeVoix: {
        texte: params.texte,
        langue,
        voixKokoro: profil.voixKokoro,
        voixEdge: profil.voixEdge,
      },
      style: profilStyle(profil.raison),
      profil,
      meta: {
        detection,
        theme: params.theme ?? null,
        personnage: params.personnage,
        raison: profil.raison,
      },
    };
  }

  // 2) Thème fourni ou déduit du texte → style motivé.
  const themeFourni = params.theme?.trim();
  const themeDetecte = THEMES.find(({ motif }) => motif.test(normaliser(themeFourni ?? params.texte)));
  const style = themeDetecte?.style ?? "narratif_chaleureux";
  const profil = REGISTRE_VOIX[langue][style]!;
  return {
    demandeVoix: {
      texte: params.texte,
      langue,
      voixKokoro: profil.voixKokoro,
      voixEdge: profil.voixEdge,
    },
    style,
    profil,
    meta: {
      detection,
      theme: themeDetecte ? themeDetecte.style : themeFourni ?? null,
      personnage: null,
      raison: profil.raison,
    },
  };
}

/** Extrait le style depuis la raison du profil (lisibilité télémétrie). */
function profilStyle(raison: string): StyleVoix {
  const trouve = ORDRE_STYLES.find((s) => raison.includes(s));
  return trouve ?? "narratif_chaleureux";
}

/** Segment de transcription daté (estimation honnête). */
export interface SegmentTranscription {
  readonly index: number;
  /** Début estimé (s). */
  readonly debut: number;
  /** Fin estimée (s). */
  readonly fin: number;
  readonly texte: string;
}

/**
 * Transcription segmentée : découpe le texte en phrases et les date
 * PROPORTIONNELLEMENT au nombre de caractères (estimation honnête —
 * l'étiquette « estimation » doit accompagner ces horodatages dans l'UI).
 * Contrat : la somme des durées ≈ dureeSecondes (la dernière phrase couvre
 * la fin exacte).
 */
export function segmentsTranscription(texte: string, dureeSecondes: number): SegmentTranscription[] {
  const duree = Math.max(0.5, dureeSecondes);
  const phrases = texte
    .split(/(?<=[.!?…])\s+|(?<=\n)/u)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (phrases.length === 0) {
    return [{ index: 0, debut: 0, fin: Math.round(duree * 100) / 100, texte: texte.trim() }];
  }
  const totalCar = phrases.reduce((s, p) => s + p.length, 0) || 1;
  let curseur = 0;
  return phrases.map((phrase, index) => {
    const part = phrase.length / totalCar;
    const fin = index === phrases.length - 1 ? duree : Math.min(duree, curseur + part * duree);
    const segment: SegmentTranscription = {
      index,
      debut: Math.round(curseur * 100) / 100,
      fin: Math.round(fin * 100) / 100,
      texte: phrase,
    };
    curseur = fin;
    return segment;
  });
}

/**
 * Format de transcription prêt pour l'archivage à côté de l'audio
 * (même artefact que le WAV : `<id>.wav` + `<id>.transcription.txt`).
 */
export function transcriptionVersTexte(segments: readonly SegmentTranscription[]): string {
  const lignes = segments.map(
    (s) => `[${s.debut.toFixed(2)}s → ${s.fin.toFixed(2)}s] ${s.texte}`,
  );
  return `# Transcription (estimation temporelle gen3)\n${lignes.join("\n")}\n`;
}
