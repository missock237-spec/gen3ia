import { NextResponse } from "next/server";
import { z } from "zod";

import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { logger } from "@/lib/observability/logger";
import { genererImageNative, entrainerDecorLatent, decorVersLatent, type Gen3VisionModeles } from "@/lib/neural/multimodal/generators/image/gen3-vision";
import { creerDit, creerVae, type DitParams, type VaeParams } from "@/lib/neural/multimodal/generators/image/diffusion-dit";
import { creerEspaceLatent, type EspaceLatentPartage } from "@/lib/neural/multimodal/latent/shared-latent-space";
import { imageSynthetique, featurizerImage, VOCABULAIRE_SCENES } from "@/lib/neural/multimodal/perception/featurizers";
import { encoderVae, entrainerDit } from "@/lib/neural/multimodal/generators/image/diffusion-dit";

/**
 * GÉNÉRATION D'IMAGES — ROUTE FIRST-PARTY (zéro service externe).
 *
 * Exécute le moteur NATIF GEN3-VISION (diffusion latente entraînée +
 * conditionnement par l'espace latent partagé) : les modèles sont
 * entraînés paresseusement UNE FOIS par process (~1-2 s, corpus
 * synthétique interne), puis servis depuis la mémoire. Les poids
 * persistés vivent dans var/gen3ia-modeles (registre vérifié).
 */

const schema = z.object({
  prompt: z.string().min(1).max(500),
  largeur: z.number().int().min(8).max(64).optional(),
  hauteur: z.number().int().min(8).max(64).optional(),
});

interface CacheModèles {
  espace: EspaceLatentPartage;
  vision: Gen3VisionModeles;
}

let cache: CacheModèles | null = null;
let bootstrap: Promise<CacheModèles> | null = null;

/** Bootstrap paresseux : alignement + entraînement des modèles natifs. */
function modèles(): Promise<CacheModèles> {
  if (cache) return Promise.resolve(cache);
  if (!bootstrap) {
    bootstrap = (async () => {
      const début = Date.now();
      const espace = creerEspaceLatent();
      espace.aligner("texte", "image");
      const vae = creerVae(192, 24, 900);
      const dit = creerDit(24, 4, 48, 16, 610);
      const echantillons = VOCABULAIRE_SCENES.map((scene) => {
        const img = imageSynthetique(scene);
        return {
          latent: encoderVae(vae, featurizerImage(img.pixels, img.largeur, img.hauteur)),
          condition: espace.encoderSceneTexte(scene),
        };
      });
      entrainerDit(dit, echantillons, { epochs: 100, lr: 0.02 });
      // Décodeur direct APPRIS (voie primaire de génération à l'échelle pilote).
      const decor = entrainerDecorLatent(echantillons, { epochs: 400, lr: 0.04 });
      cache = { espace, vision: { vae, dit, decorLatent: decor.decor, dCondition: 32, pasMax: 16 } };
      logger.info({ event: "gen3-vision-bootstrap", duréeMs: Date.now() - début });
      return cache;
    })();
  }
  return bootstrap;
}

export async function POST(request: Request): Promise<NextResponse> {
  const limite = await enforceRateLimit(`gen3-image:${clientIp(request)}`, { limit: 30, windowMs: 300_000 });
  if (!limite.allowed) {
    return NextResponse.json({ erreur: "trop de demandes" }, { status: 429, headers: { "retry-after": String(Math.ceil(limite.retryAfterMs / 1000)) } });
  }
  try {
    const corps = schema.parse(await request.json());
    const modèlesPrêts = await modèles();
    const scène = VOCABULAIRE_SCENES.find((s) => corps.prompt.toLowerCase().includes(s.mots[0].split(" ")[0].toLowerCase())) ?? VOCABULAIRE_SCENES[0];
    const condition = modèlesPrêts.espace.encoderSceneTexte(scène);
    const résultat = await genererImageNative(modèlesPrêts.vision, {
      modality: "image",
      prompt: corps.prompt,
      quality: "standard",
      compute: "auto",
      context: { latent: condition },
    });
    const { readFile } = await import("node:fs/promises");
    const png = await readFile(résultat.payload!.chemin as string);
    return NextResponse.json({
      imageBase64: png.toString("base64"),
      largeur: corps.largeur ?? 8,
      hauteur: corps.hauteur ?? 8,
      modelVersion: résultat.modelVersion,
      provenance: résultat.provenance,
      qualityMetrics: résultat.qualityMetrics,
      durationMs: résultat.durationMs,
    });
  } catch (erreur) {
    logger.warn({ event: "gen3-image-erreur", erreur: String(erreur) });
    return NextResponse.json({ erreur: "génération impossible", detail: String(erreur) }, { status: 500 });
  }
}
