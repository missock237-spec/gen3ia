/**
 * GEN3IA — PHASE 3 DU PLAN (audit PDF p.6) : PROMPT STRUCTURÉ SÉMANTIQUE.
 *
 * « Faites un compilateur de prompt structuré (sujet, cadrage, palette,
 * ratio) » — scene-spec.ts transforme une demande en langage naturel en
 * une SCÈNE structurée, puis en prompt photoréaliste pour le moteur
 * d'image (genererVisuelNeuralBrut), avec repli honnête sur le rendu neural
 * local. Le post-traitement (redimensionnement/filigrane) passe par
 * sharp (dépendance déjà installée).
 */

export interface SceneSpec {
  /** Sujet principal (ex. « un ours polaire adulte »). */
  readonly sujet: string;
  /** Action ou état (ex. « marchant dans la neige »). */
  readonly action?: string;
  /** Lieu / arrière-plan (ex. « banquise arctique »). */
  readonly lieu?: string;
  /** Cadrage : plan large, moyen, gros plan, contre-plongée… */
  readonly cadrage: string;
  /** Palette / lumière (ex. « lumière dorée de fin de journée »). */
  readonly lumiere: string;
  /** Style photo (ex. « photographie animalière professionnelle »). */
  readonly style: string;
  /** Ratio gen3 (16:9 par défaut — format YouTube). */
  readonly ratio: string;
}

/** Vocabulaire de cadrage → formulation photographique précise. */
const CADRAGES: Record<string, string> = {
  large: "wide shot, full scene visible",
  moyen: "medium shot, subject in context",
  "gros plan": "close-up, fine detail on the subject",
  "contre-plongée": "low angle shot looking up, imposing presence",
  "plongée": "high angle shot looking down",
};

/** Compile une scène structurée → prompt photoréaliste (anglais photo). */
export function compilerPromptPhoto(spec: SceneSpec): string {
  const cadrage = CADRAGES[spec.cadrage.toLowerCase()] ?? spec.cadrage;
  return [
    `A photorealistic photograph of ${spec.sujet}`,
    spec.action ? `${spec.action}` : null,
    spec.lieu ? `in ${spec.lieu}` : null,
    `${cadrage}, ${spec.lumiere}, ${spec.style}`,
    "natural textures, realistic depth of field, sharp focus, high resolution, professional photography",
  ].filter(Boolean).join(", ") + ` — aspect ratio ${spec.ratio}`;
}

/** Détection du sujet dans une demande libre (mots-clés gen3). */
export function extraireSpec(demande: string, ratio = "16:9"): SceneSpec {
  const d = demande.toLowerCase();
  // Animaux connus → specs photoréalistes éprouvées.
  if (d.includes("ours polaire")) {
    return {
      sujet: "an adult polar bear with thick white fur",
      action: d.includes("neige") || d.includes("banquise") ? "walking across fresh snow, breath visible in the cold air" : "standing alert",
      lieu: "an arctic snow field, ice ridge in the background",
      cadrage: "moyen",
      lumiere: "cold blue arctic daylight with soft golden rim light",
      style: "wildlife photography, National Geographic style",
      ratio,
    };
  }
  if (d.includes("lion")) {
    return {
      sujet: "an adult male lion with a full dark mane, mouth wide open roaring",
      action: "roaring powerfully, head slightly raised",
      lieu: "the golden savanna of the Serengeti, dry grass and acacia trees",
      cadrage: "contre-plongée",
      lumiere: "warm golden hour light, dust particles in the air",
      style: "wildlife photography, dramatic action shot",
      ratio,
    };
  }
  if (d.includes("restaurant") && (d.includes("homme") || d.includes("mange"))) {
    return {
      sujet: "a man in his thirties sitting at a restaurant table, eating roasted chicken with a fork and knife",
      action: "taking a bite, relaxed and enjoying the meal",
      lieu: "a warm bistro interior with wooden tables, soft window light",
      cadrage: "moyen",
      lumiere: "warm ambient tungsten light with natural window fill",
      style: "lifestyle photography, cinematic composition",
      ratio,
    };
  }
  // Cas générique : la demande devient le sujet, cadrage standard.
  return {
    sujet: demande.slice(0, 140),
    cadrage: "moyen",
    lumiere: "natural soft light",
    style: "professional photography",
    ratio,
  };
}
