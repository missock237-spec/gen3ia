import "server-only";

import { configurationProfesseurAsync, enTetes, fetchAvecDélai } from "./professeur-media";

/**
 * VISION DU PROFESSEUR — interprétation RÉELLE des pixels (demande
 * utilisateur 2026-12-11 : « Gen3 est incapable d'interpréter des pixels »).
 *
 * L'analyse locale (lib/media/analyze.ts, sharp) MESURE l'image (format,
 * palette, entropie, luminosité) mais ne peut pas dire CE QUE L'IMAGE
 * MONTRE. Quand le professeur est configuré (ZAI_CONFIG_JSON — passerelle
 * z-ai déjà déployée sur le VPS par le CD), cette module envoie l'image en
 * base64 à un modèle de vision du professeur et renvoie une description
 * linguistique du CONTENU (objets, personnes, texte visible, scène).
 *
 * HONNÊTETÉ (invariant du projet) : la description est toujours étiquetée
 * « professeur vision — IA externe » dans le contexte du cerveau ; sans
 * professeur ou sur échec, la fonction renvoie null et le moteur reste sur
 * ses mesures locales sans rien prétendre. Désactivable via
 * GEN3_PROFESSEUR_VISION=0.
 */

const DÉLAI_VISION_MS = 60_000;

export interface InterprétationVision {
  /** Description du contenu réel de l'image (français, factuel). */
  description: string;
  /** Modèle ayant produit l'interprétation (traçabilité honnête). */
  moteur: string;
}

export async function interpreterImageProfesseur(params: {
  buffer: Buffer;
  mime: string;
  question?: string;
}): Promise<InterprétationVision | null> {
  if (process.env.GEN3_PROFESSEUR_VISION === "0") return null;
  if (process.env.NODE_ENV === "test") return null;
  const config = await configurationProfesseurAsync();
  if (!config) return null;
  if (params.buffer.length === 0) return null;
  const mime = /^image\/[a-z0-9.+-]+$/i.test(params.mime) ? params.mime : "image/png";
  // Garde-fou mémoire : au-delà de 8 Mo en base64 (~10,7 Mo de payload), la
  // requête dépasse les limites raisonnables de la passerelle — l'appel est
  // refusé localement (fail-soft, mesures locales conservées).
  if (params.buffer.length > 8 * 1024 * 1024) return null;

  const dataUrl = `data:${mime};base64,${params.buffer.toString("base64")}`;
  const question = params.question?.trim() ||
    "Décris précisément ce que montre cette image : objets, personnes, texte visible, scène et ambiance. Réponds en français, factuel, en 3 à 5 phrases. N'invente rien.";
  const modèle = process.env.GEN3_PROFESSEUR_VISION_MODEL || "glm-4.5v";

  try {
    const réponse = await fetchAvecDélai(
      `${config.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: enTetes(config),
        body: JSON.stringify({
          model: modèle,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: question },
                { type: "image_url", image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
      },
      DÉLAI_VISION_MS,
    );
    if (!réponse.ok) return null;
    const json = (await réponse.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    };
    const brut = json.choices?.[0]?.message?.content;
    const description =
      typeof brut === "string"
        ? brut.trim()
        : Array.isArray(brut)
          ? brut.map((p) => p.text ?? "").join(" ").trim()
          : "";
    if (description.length < 10) return null;
    return { description: description.slice(0, 1200), moteur: modèle };
  } catch {
    // Fail-soft total : sans réponse du professeur, aucune interprétation —
    // le contexte média reste sur les mesures locales honnêtes.
    return null;
  }
}
