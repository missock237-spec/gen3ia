/**
 * GEN3IA — PHASE 3 DU PLAN (audit PDF p.6) : PROMPT STRUCTURÉ SÉMANTIQUE.
 *
 * « Faites un compilateur de prompt structuré (sujet, cadrage, palette,
 * ratio) » — scene-spec.ts transforme une demande en langage naturel en
 * une SCÈNE structurée, puis en prompt photoréaliste pour le moteur
 * d'image (professeurImage), avec repli honnête sur le rendu neural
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

/** Détection du sujet dans une demande libre (mots-clés gen3). Chaque spec
 *  éprouvée décrit sujet, lumière et style en ANGLAIS photographique — les
 *  moteurs d'image sont entraînés sur des légendes anglaises. Réalisme
 *  commercial (2026-12-03) : le catalogue couvre les sujets les plus
 *  demandés (animaux, personnes, lieux, objets) ; hors catalogue, la
 *  demande devient le sujet avec les noyaux de rendu professionnels. */
export function extraireSpec(demande: string, ratio = "16:9"): SceneSpec {
  const d = demande.toLowerCase();
  // Mot ENTIER (bornes de mots) — « million » ne doit pas déclencher le
  // spec lion, « châteaux » ni le spec chat (constat anti-faux-positif).
  const mot = (m: string): boolean => new RegExp(`\\b${m}\\b`, "u").test(d);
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
  if (mot("lion")) {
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
  if (mot("chat") || mot("minou")) {
    return {
      sujet: "a fluffy tabby cat with bright green eyes",
      action: d.includes("dort") || d.includes("sommeil") ? "curled up asleep, relaxed posture" : "sitting upright, alert and curious gaze",
      lieu: "a cozy living room by a sunlit window, soft cushions",
      cadrage: "gros plan",
      lumiere: "warm window light with soft shadows",
      style: "pet photography, National Geographic style",
      ratio,
    };
  }
  if (mot("chien") || mot("labrador") || mot("berger")) {
    return {
      sujet: "an athletic dog with a glossy healthy coat",
      action: d.includes("court") || d.includes("joue") ? "running energetically mid-stride, ears back" : "sitting attentively, tongue slightly out",
      lieu: "a green park with grass and scattered autumn leaves",
      cadrage: "moyen",
      lumiere: "bright afternoon sunlight with natural contrast",
      style: "pet photography, sharp action shot",
      ratio,
    };
  }
  if (mot("cheval")) {
    return {
      sujet: "a powerful chestnut horse with a flowing mane",
      action: d.includes("galope") || d.includes("court") ? "galloping at full stride, mane and tail in motion" : "standing proudly in profile",
      lieu: "open pasture with rolling hills and a wooden fence",
      cadrage: "moyen",
      lumiere: "golden hour side light, warm rim on the coat",
      style: "equine photography, dramatic action shot",
      ratio,
    };
  }
  if (mot("oiseau") || mot("aigle") || mot("perroquet")) {
    return {
      sujet: mot("aigle") ? "a majestic bald eagle" : mot("perroquet") ? "a vividly colored macaw parrot" : "a small songbird with detailed plumage",
      action: mot("vole") ? "wings spread mid-flight" : "perched calmly, feathers perfectly detailed",
      lieu: mot("aigle") ? "a mountain cliff with vast sky" : "a moss-covered branch in a lush forest",
      cadrage: "gros plan",
      lumiere: "soft directional daylight revealing feather texture",
      style: "wildlife photography, National Geographic style",
      ratio,
    };
  }
  if (d.includes("restaurant") && (mot("homme") || mot("femme") || mot("mange"))) {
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
  if (mot("femme") || mot("madame") || mot("dame")) {
    return {
      sujet: "a woman with a natural confident expression and realistic skin texture",
      action: mot("sourit") || mot("sourire") ? "smiling gently toward the camera" : "standing relaxed, candid pose",
      lieu: "an urban street with soft bokeh background",
      cadrage: "gros plan",
      lumiere: "soft golden hour light with natural catchlights in the eyes",
      style: "portrait photography, 85mm lens character, editorial quality",
      ratio,
    };
  }
  if (mot("homme") && !d.includes("restaurant")) {
    return {
      sujet: "a man with a natural confident expression and realistic skin texture",
      action: mot("sourit") || mot("sourire") ? "smiling gently toward the camera" : "standing relaxed, candid pose",
      lieu: "an urban street with soft bokeh background",
      cadrage: "gros plan",
      lumiere: "soft golden hour light with natural catchlights in the eyes",
      style: "portrait photography, 85mm lens character, editorial quality",
      ratio,
    };
  }
  if (mot("ville") || mot("rue") || mot("urbain") || mot("paris")) {
    return {
      sujet: "a lively city street with realistic pedestrians, storefronts and layered depth",
      action: "people walking naturally, traffic softly blurred",
      lieu: mot("paris") ? "a Parisian boulevard with Haussmann facades" : "a modern downtown avenue at street level",
      cadrage: "large",
      lumiere: mot("nuit") ? "evening blue hour with glowing street lamps and shop signs" : "late afternoon sun with long soft shadows",
      style: "street photography, cinematic composition",
      ratio,
    };
  }
  if (d.includes("forêt") || d.includes("foret") || mot("arbres")) {
    return {
      sujet: "a dense temperate forest with towering trees and a sunlit clearing",
      action: "volumetric light rays piercing through the canopy",
      lieu: "woodland path covered with ferns and fallen leaves",
      cadrage: "large",
      lumiere: "morning mist with warm god rays between the trunks",
      style: "landscape photography, National Geographic style",
      ratio,
    };
  }
  if (mot("montagne") || mot("sommet") || mot("alpes")) {
    return {
      sujet: "a majestic snow-capped mountain range above a valley",
      action: "clouds drifting slowly around the peaks",
      lieu: "alpine landscape with a crystal-clear lake reflection",
      cadrage: "large",
      lumiere: "crisp early morning light, cool shadows and warm highlights",
      style: "landscape photography, grand vista composition",
      ratio,
    };
  }
  if (mot("plage") || mot("mer") || mot("océan") || mot("ocean")) {
    return {
      sujet: "a pristine beach with turquoise waves breaking gently on golden sand",
      action: mot("coucher") || mot("soleil") ? "sun setting low over the horizon, warm glow on the water" : "foam and spray caught mid-wave",
      lieu: "coastline with distant cliffs and a clear sky",
      cadrage: "large",
      lumiere: mot("coucher") ? "warm sunset light with soft pastel sky" : "bright midday sun with natural contrast",
      style: "landscape photography, travel magazine quality",
      ratio,
    };
  }
  if (mot("voiture") || mot("automobile") || mot("sportive")) {
    return {
      sujet: "a sleek modern car with glossy reflective paint",
      action: mot("roule") || mot("route") ? "driving on an open road, slight motion blur on the wheels" : "parked at a dynamic three-quarter angle",
      lieu: mot("route") ? "a scenic mountain road at dusk" : "a polished studio-like urban setting",
      cadrage: "moyen",
      lumiere: "clean directional light with realistic reflections on the bodywork",
      style: "automotive photography, commercial advertisement quality",
      ratio,
    };
  }
  // Cas générique : la demande devient le sujet, cadrage standard — noyaux
  // de rendu professionnels identiques aux specs éprouvées.
  return {
    sujet: demande.slice(0, 140),
    cadrage: "moyen",
    lumiere: "natural soft light with realistic shadows",
    style: "professional photography, true-to-life rendering",
    ratio,
  };
}

/** PROMPT IMAGE DEPUIS LA DEMANDE — chemin unique de l'orchestrateur :
 *  la demande libre est compilée en prompt photoréaliste structuré
 *  (scene-spec), SANS jamais y injecter de texte hors-image (constat
 *  réalisme commercial 2026-12-03 : l'ancien enrichissement « contexte
 *  gen3 » collait des extraits de corpus TEXTUEL dans le prompt IMAGE et
 *  dégradait le rendu). Pure, déterministe, testable. */
export function compilerPromptImageDepuisDemande(demande: string, ratio = "16:9"): string {
  return compilerPromptPhoto(extraireSpec(demande, ratio));
}
