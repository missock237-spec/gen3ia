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

/** Description cinématographique de la séquence vidéo — déterministe. */
export function enrichirPromptVideo(plan: PlanScene): string {
  const en = VOCABULAIRE_ECLAIRAGE[plan.eclairage];
  const scenes = plan.sequence?.scenes ?? [];
  const mouvements = scenes
    .map((scene, k) => {
      const action =
        scene.action === "entrante"
          ? "slow dolly-in toward the subject"
          : scene.action === "panoramique"
            ? "smooth lateral camera pan across the scene"
            : "steady shot, subtle ambient motion";
      return `${k > 0 ? "then " : ""}${action}`;
    })
    .join(", ");
  return `Cinematic live-action footage: ${plan.prompt}. ${mouvements}. ${en}. Realistic motion, consistent scene, natural physics, film grain, 4k, professional cinematography, ambient sound design matching the scene`;
}
