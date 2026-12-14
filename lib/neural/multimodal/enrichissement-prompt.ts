/**
 * ENRICHISSEMENT DE PROMPT PHOTORÉALISTE — Gen3 nouvelle génération.
 *
 * La valeur ajoutée de Gen3 au-dessus d'un moteur brut : le plan de scène
 * (sujet, éclairage, cadrage, séquence) est traduit en un prompt
 * photoréaliste professionnel — vocabulaire de prise de vue (objectif,
 * ouverture, lumière, textures), contraintes anti-artefacts, et pour la
 * vidéo une description cinématographique de la séquence complète
 * (scènes, actions, mouvements de caméra, ambiance sonore).
 *
 * Déterministe : même plan → même prompt enrichi (reproductible).
 */

import type { PlanScene } from "./encodeur-prompt-scene";

/** Vocabulaire photoréaliste par éclairage — déterministe. */
const VOCABULAIRE_ECLAIRAGE: Record<PlanScene["eclairage"], string> = {
  "heure-doree": "golden hour backlighting, warm low sun, long soft shadows, glowing rim light",
  nuit: "night scene, moonlight, deep blue shadows, practical lights, high contrast, cinematic darkness",
  studio: "professional studio lighting, softboxes, clean seamless background, even illumination",
  neon: "neon-lit cyberpunk atmosphere, colored practical lights, wet reflections, moody glow",
  "plein-jour": "bright natural daylight, clear sky, crisp shadows, vivid colors",
};

/** Vocabulaire de cadrage — déterministe. */
const VOCABULAIRE_CADRAGE: Record<PlanScene["cadrage"], string> = {
  "gros-plan": "close-up shot, 85mm lens, crisp facial details, sharp catchlights in the eyes, textured skin pores, shallow depth of field, f/1.8, tack-sharp focus on the subject",
  "plan-moyen": "medium shot, 50mm lens, natural perspective, fine surface details, f/2.8",
  "plan-large": "wide establishing shot, 24mm lens, deep focus, f/8, vast sense of scale, intricate environment details",
};

/** Contraintes de qualité communes (anti-artefacts, rendu réel, couleurs fidèles). */
const CONTRAINTES_QUALITE =
  "photorealistic, ultra-detailed textures, physically accurate lighting, realistic materials, vivid natural colors, rich saturated tones, balanced color grading, 8k, sharp, no watermark, no text, no cartoon, no painting";

/** Prompt image photoréaliste enrichi — déterministe pour un plan donné. */
export function enrichirPromptImage(plan: PlanScene): string {
  const sujet = plan.prompt.charAt(0).toUpperCase() + plan.prompt.slice(1);
  const elements = plan.elements.length > 0 ? `, featuring ${plan.elements.join(", ")}` : "";
  return `${sujet}${elements}. ${VOCABULAIRE_CADRAGE[plan.cadrage]}. ${VOCABULAIRE_ECLAIRAGE[plan.eclairage]}. ${CONTRAINTES_QUALITE}`;
}

/* ══════════════════════════════════════════════════════════════════════════
   PILOTAGE GEN3 DES FOURNISSEURS HF (plan d'action 2026-12-13, étape 2) :
   le moteur interne fabrique TOUT le plan — traduction FR→EN, descripteurs
   photoréalistes, negative_prompt, graine déterministe, pas/guidance —
   et les fournisseurs (API Hugging Face, worker GPU, SD-Turbo local)
   exécutent ce plan comme des outils.
   ══════════════════════════════════════════════════════════════════════════ */

/** Traduction minimale FR→EN partagée (déplacée de fournisseur-photoreal,
 *  ÉTENDUE : intérieur/salon, textures, adjectifs de rendu — les prompts
 *  gen3 comme « chat roux assis sur un canapé gris » devaient rester
 *  intacts en anglais pour FLUX comme pour SD-Turbo). Les mots inconnus
 *  passent tels quels (l'anglais reste dominant dans les lexiques). */
export const LEXIQUE_FR_EN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(un|une|le|la|l'|les|des|du|de la|d')\b/gi, " "],
  [/\bhomme\b|\bmonsieur\b/gi, "man"],
  [/\bfemme\b|\bdame\b|\bmadame\b/gi, "woman"],
  [/\benfant\b|\bb[ée]b[ée]\b/gi, "child"],
  [/\bgar[çc]on\b/gi, "boy"],
  [/\bfille\b/gi, "girl"],
  [/\bpersonnage\b|\bpersonne\b|\bvisage\b|\bportrait\b/gi, "person portrait"],
  [/\bchat\b|\bchaton\b/gi, "cat"],
  [/\bchien\b|\bchiot\b/gi, "dog"],
  [/\bcheval\b/gi, "horse"],
  [/\boiseau\b/gi, "bird"],
  [/\blion\b/gi, "lion"],
  [/\bours\b/gi, "bear"],
  [/\blapin\b/gi, "rabbit"],
  [/\barbre\b/gi, "tree"],
  [/\bfleur\b|\brose\b/gi, "flower"],
  [/\bfor[êe]t\b/gi, "forest"],
  [/\bmontagne\b/gi, "mountain"],
  [/\bmer\b|\boc[ée]an\b/gi, "ocean"],
  [/\blac\b/gi, "lake"],
  [/\brivi[èe]re\b/gi, "river"],
  [/\bville\b/gi, "city"],
  [/\brue\b/gi, "street"],
  [/\bmaison\b/gi, "house"],
  [/\bch[âa]teau\b/gi, "castle"],
  [/\bvoiture\b|\bautomobile\b/gi, "car"],
  [/\bbateau\b|\bvoilier\b|\bnavire\b/gi, "boat"],
  [/\bavion\b/gi, "airplane"],
  [/\btrain\b/gi, "train"],
  [/\bvelo\b|\bv[ée]lo\b/gi, "bicycle"],
  [/\bciel\b/gi, "sky"],
  [/\bnuit\b/gi, "at night"],
  [/\bjour\b|\bplein-jour\b/gi, "in daylight"],
  [/\bsoleil\b/gi, "sun"],
  [/\blune\b/gi, "moon"],
  [/\bneige\b/gi, "snow"],
  [/\bplage\b/gi, "beach"],
  [/\bchamp\b/gi, "field"],
  [/\bjardin\b/gi, "garden"],
  [/\bsalon\b/gi, "living room"],
  [/\bcuisine\b/gi, "kitchen"],
  [/\bvolcan\b/gi, "volcano"],
  [/\bchute\b|\bcascade\b/gi, "waterfall"],
  [/\bdans\b/gi, "in"],
  [/\bsur\b/gi, "on"],
  [/\bde\b/gi, "of"],
  [/\bavec\b/gi, "with"],
  [/\bsous\b/gi, "under"],
  [/\bdevant\b/gi, "in front of"],
  [/\bprofil\b/gi, "profile view"],
  [/\bsouriant\b/gi, "smiling"],
  [/\bbarbe\b/gi, "with a beard"],
  [/\blunettes\b/gi, "wearing glasses"],
  [/\bchapeau\b/gi, "wearing a hat"],
  [/\brobe\b/gi, "in a dress"],
  [/\bvieux\b/gi, "elderly"],
  [/\bjeune\b/gi, "young"],
  // Extensions 2026-12-13 (intérieur, posture, couleurs, matières) :
  [/\bassis\b/gi, "sitting"],
  [/\bdebout\b/gi, "standing"],
  [/\bcouch[ée]\b/gi, "lying"],
  [/\bcanap[ée]\b|\bsofa\b/gi, "sofa"],
  [/\bfauteuil\b/gi, "armchair"],
  [/\btable\b/gi, "table"],
  [/\bfen[êe]tre\b/gi, "window"],
  [/\broux\b|\bringard\b/gi, "ginger"],
  [/\bgris\b/gi, "gray"],
  [/\bnoir\b/gi, "black"],
  [/\bblanc\b/gi, "white"],
  [/\bbrun\b/gi, "brown"],
  [/\bdor[ée]\b/gi, "golden"],
  [/\bbos\b|\bbois\b/gi, "wood"],
  [/\bm[ée]tal\b/gi, "metal"],
  [/\btissu\b|\bcoton\b/gi, "fabric"],
  [/\blumi[èe]re\s*naturelle\b/gi, "natural light"],
  [/\blumi[èe]re\b/gi, "light"],
  [/\bmise\s*au\s*point\s*nette\b/gi, "sharp focus"],
  [/\bnet(te)?\b/gi, "sharp"],
  [/\bprofondeur\s*de\s*champ\b/gi, "depth of field"],
  [/\bhaute\s*d[ée]finition\b/gi, "high definition"],
  [/\br[ée]aliste\b|\br[ée]alisme\b/gi, "photorealistic"],
  [/\bphoto\b/gi, "photo"],
  [/\bqualit[ée]\b/gi, "quality"],
  // Extensions 2026-12-14 (mandat moteur-vision) : vocabulaire courant pour le
  // pilotage gen3 des scènes photoréalistes (phrases multi-mots D'ABORD).
  [/\bcoucher\s*de\s*soleil\b/gi, "sunset"],
  [/\blever\s*de\s*soleil\b/gi, "sunrise"],
  [/\bheure\s*dor[ée]e\b/gi, "golden hour"],
  [/\bfor[êe]t\b|\bbois(ée)?\b/gi, "forest"],
  [/\bmontagne\b/gi, "mountain"],
  [/\brivi[èe]re\b/gi, "river"],
  [/\blac\b/gi, "lake"],
  [/\bmer\b|\boc[ée]an\b/gi, "sea"],
  [/\bplage\b/gi, "beach"],
  [/\b[îi]le\b/gi, "island"],
  [/\bd[ée]sert\b/gi, "desert"],
  [/\bville\b/gi, "city"],
  [/\brue\b/gi, "street"],
  [/\bchemin\b|\broute\b/gi, "road"],
  [/\bpont\b/gi, "bridge"],
  [/\bmaison\b/gi, "house"],
  [/\bimmeuble\b/gi, "building"],
  [/\bch[âa]teau\b/gi, "castle"],
  [/\bchamp\b|\bprairie\b/gi, "field"],
  [/\bfleur\b/gi, "flower"],
  [/\barbre\b/gi, "tree"],
  [/\bciel\b/gi, "sky"],
  [/\bnuage\b/gi, "cloud"],
  [/\bpluie\b/gi, "rain"],
  [/\bneige\b/gi, "snow"],
  [/\bbrouillard\b/gi, "fog"],
  [/\borage\b|\btemp[êe]te\b/gi, "storm"],
  [/\bsoleil\b/gi, "sun"],
  [/\blune\b/gi, "moon"],
  [/\b[ée]toile\b/gi, "star"],
  [/\bnuit\b/gi, "night"],
  [/\bmatin\b/gi, "morning"],
  [/\bsoir\b|\bsoir[ée]e\b/gi, "evening"],
  [/\bautomne\b/gi, "autumn"],
  [/\bhiver\b/gi, "winter"],
  [/\bprintemps\b/gi, "spring"],
  [/\b[ée]t[ée]\b/gi, "summer"],
  [/\brenard\b/gi, "fox"],
  [/\bloup\b/gi, "wolf"],
  [/\bchat\b/gi, "cat"],
  [/\bchien\b/gi, "dog"],
  [/\boiseau\b/gi, "bird"],
  [/\bcheval\b/gi, "horse"],
  [/\bfemme\b/gi, "woman"],
  [/\bhomme\b/gi, "man"],
  [/\benfant\b/gi, "child"],
  [/\bfille\b/gi, "girl"],
  [/\bgar[çc]on\b/gi, "boy"],
  [/\bvisage\b/gi, "face"],
  [/\bmain\b/gi, "hand"],
  [/\bcheveux\b/gi, "hair"],
  [/\bvoiture\b/gi, "car"],
  [/\bavion\b/gi, "airplane"],
  [/\bbateau\b/gi, "boat"],
  [/\bportrait\b/gi, "portrait"],
  [/\bpaysage\b/gi, "landscape"],
];

const SUFFIXE_QUALITE = "photograph, realistic photo, natural lighting, sharp focus, high detail";

/** Traduction seule (sans suffixe de qualité) — utilisée par
 *  promptPhotorealAnglais qui ajoute SON propre vocabulaire de plan. */
function traduirePromptBrut(prompt: string): string {
  let traduit = " " + prompt.toLowerCase() + " ";
  for (const [re, en] of LEXIQUE_FR_EN) traduit = traduit.replace(re, ` ${en} `);
  return traduit.replace(/\s+/g, " ").trim();
}

/** Traduit le prompt français en anglais exploitable par les moteurs de
 *  diffusion (SD-Turbo, FLUX…) — déterministe, plafonné à 380 caractères. */
export function traduirePromptFrEn(prompt: string): string {
  return `${traduirePromptBrut(prompt)}, ${SUFFIXE_QUALITE}`.slice(0, 380);
}

/** NEGATIVE PROMPT généré par Gen3 (étape 2) : évite les artefacts classiques
 *  de la diffusion (doigts déformés, flou, rendu plastique/CGI, filigranes). */
export function promptNegatifPhotoreal(): string {
  return (
    "deformed hands, extra fingers, fused fingers, malformed limbs, blurry, out of focus, " +
    "low quality, jpeg artifacts, plastic skin, waxy texture, cgi, 3d render, cartoon, anime, " +
    "illustration, painting, drawing, oversaturated, watermark, text, logo, signature, frame, border"
  );
}

/** Graine déterministe depuis le prompt (FNV-1a 32 bits) — même prompt →
 *  même graine → rendu reproductible (étape 2 du plan). */
export function graineDeterministe(prompt: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < prompt.length; i++) {
    h ^= prompt.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Paramètres de génération dérivés du plan (étape 2) : FLUX.1-schnell est
 *  conçu pour 4 pas sans guidance ; SDXL préfère ~30 pas avec guidance. */
export function parametresPhotoreal(plan: PlanScene, modele = "flux-schnell"): {
  pas: number;
  guidance: number;
  largeur: number;
  hauteur: number;
} {
  const taille = taillePixelsPourCadrage(plan.cadrage);
  if (modele.includes("schnell")) {
    return { pas: 4, guidance: 3.5, ...taille };
  }
  // SDXL (et dérivés) : gros-plan → moins de pas (détail local), plan-large →
  // plus de pas (cohérence globale de la scène).
  const pas = plan.cadrage === "gros-plan" ? 26 : plan.cadrage === "plan-large" ? 34 : 30;
  const guidance = plan.cadrage === "gros-plan" ? 6.5 : 7.0;
  return { pas, guidance, ...taille };
}

/** Pixels selon le cadrage — multiple de 64 (contrainte des pipelines HF). */
export function taillePixelsPourCadrage(cadrage: PlanScene["cadrage"]): { largeur: number; hauteur: number } {
  switch (cadrage) {
    case "gros-plan": return { largeur: 768, hauteur: 1344 };
    case "plan-large": return { largeur: 1344, hauteur: 768 };
    default: return { largeur: 1024, hauteur: 1024 };
  }
}

/** PROMPT ANGLAIS COMPLET piloté par Gen3 : traduction FR→EN du sujet +
 *  vocabulaire photoréaliste du plan (objectif, ouverture, lumière) +
 *  contraintes qualité — un seul endroit, tous les fournisseurs HF. */
export function promptPhotorealAnglais(plan: PlanScene): string {
  const sujetTraduit = traduirePromptBrut(plan.prompt);
  const elements = plan.elements.length > 0 ? `, featuring ${plan.elements.join(", ")}` : "";
  return `${sujetTraduit}${elements}. ${VOCABULAIRE_CADRAGE[plan.cadrage]}. ${VOCABULAIRE_ECLAIRAGE[plan.eclairage]}. ${CONTRAINTES_QUALITE}`.slice(0, 900);
}

