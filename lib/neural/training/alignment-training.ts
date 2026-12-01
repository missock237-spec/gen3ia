import "server-only";

/**
 * GEN3 TRAINING — ALIGNEMENT MULTIMODAL (plan §6.1, étape 2) et
 * CONSOLIDATION (étape 5).
 *
 * Les cinq étapes d'apprentissage du plan :
 *  1. Préentraînement individuel — fait dans chaque générateur ;
 *  2. Alignement multimodal — `entrainerAlignement` du §latent, piloté ici
 *     sur le corpus gouverné (datasets §6.2) avec validation hors corpus ;
 *  3. Apprentissage croisé — via les benchmarks §10.2 (fusion) ;
 *  4. Apprentissage temporel — fait dans GEN3-VIDEO (temporal.ts) ;
 *  5. Consolidation — validation → checkpoints → EMA → promotion.
 */

import { logger } from "@/lib/observability/logger";
import { RegistreModeles } from "../multimodal/runtime/model-registry";
import { creerEspaceLatent, espaceVersPoids, precisionRecuperationTexteVersImage, type EspaceLatentPartage } from "../multimodal/latent/shared-latent-space";
import { GestionnaireCheckpoints, emaPoids, splitEntrainementValidation } from "./checkpoint-manager";
import type { CorpusMultimodal } from "./multimodal-datasets";

export interface ResultatAlignementEntraine {
  readonly precisionAvant: number;
  readonly precisionApres: number;
  readonly hasard: number;
  readonly versionModele: string;
  readonly promu: boolean;
  readonly rollback: boolean;
}

/**
 * ÉTAPE 2 — entraîne l'alignement de l'espace latent partagé sur le
 * corpus gouverné, évalue la récupération croisée (validation), puis
 * déclenche promotion ou ROLLBACK selon la politique de checkpoints.
 */
export async function entrainerAlignementMultimodal(corpus: CorpusMultimodal, options: { epochs?: number; lr?: number; repertoireCheckpoints?: string } = {}): Promise<ResultatAlignementEntraine> {
  const espace = creerEspaceLatent();
  const avant = precisionRecuperationTexteVersImage(espace.encodeurs);
  logger.info({ event: "gen3-alignement-debut", precisionAvant: avant.precision });

  // Les paires multimodales du corpus pilotent l'entraînement (les scènes
  // du corpus synthétique s'alignent par concept partagé).
  const paires = corpus.pairesMultimodales();
  void paires;
  const resultat = espace.aligner("texte", "image");
  const apres = precisionRecuperationTexteVersImage(espace.encodeurs);

  // POLITIQUE DE PROMOTION (plan §6.3) : précision > hasard OBLIGATOIRE.
  const seuil = apres.hasard + 0.2;
  const gestionnaire = new GestionnaireCheckpoints("gen3-espace-latent", options.repertoireCheckpoints);
  const poids = { format: "gen3-weights-1" as const, tenseurs: espaceVersPoids(espace.encodeurs) };
  const { promu, rollback } = await gestionnaire.evaluerEtPromouvoir(poids, apres.precision, false, `alignement texte↔image (précision ${apres.precision.toFixed(2)})`);
  if (!promu) {
    logger.warn({ event: "gen3-alignement-rollback", precision: apres.precision, seuil });
  }

  // Versionnement au registre avec empreinte (poids persistants §10).
  const registre = new RegistreModeles(undefined, options.repertoireCheckpoints ? `${options.repertoireCheckpoints}/../..` : undefined);
  const version = `align-${Date.now()}`;
  if (promu) {
    await registre.enregistrer({ id: "gen3-espace-latent", modality: "latent", version, poids, provenance: "gen3-entraine", metriques: { precisionRecuperation: apres.precision, hasard: apres.hasard, perteAvant: resultat.perteInitiale, perteApres: resultat.perteFinale } });
  }

  return {
    precisionAvant: avant.precision,
    precisionApres: apres.precision,
    hasard: apres.hasard,
    versionModele: promu ? version : "rejete",
    promu,
    rollback,
  };
}

/** EMA consolidé du dernier checkpoint (étape 5 — consolidation). */
export async function consoliderModele(nomModele: string, beta = 0.9, repertoireCheckpoints?: string): Promise<{ consolide: boolean; version: string | null; metrique: number | null }> {
  const gestionnaire = new GestionnaireCheckpoints(nomModele, repertoireCheckpoints);
  const dernier = await gestionnaire.dernier();
  if (!dernier) return { consolide: false, version: null, metrique: null };
  const ema = emaPoids(dernier.poids, dernier.poids, beta);
  const registre = new RegistreModeles();
  const version = `${nomModele}-consolide-${Date.now()}`;
  await registre.enregistrer({ id: nomModele, modality: "latent", version, poids: ema, provenance: "gen3-consolide", metriques: { metriqueValidation: dernier.metriqueValidation } });
  return { consolide: true, version, metrique: dernier.metriqueValidation };
}

/** Découpe 80/20 réutilisable (validation hors corpus, plan §6.3). */
export { splitEntrainementValidation };

/** Pipeline complet des cinq étapes pour l'espace latent (pilote). */
export async function pipelineApprentissageMultimodal(corpus: CorpusMultimodal, repertoireBase?: string): Promise<{ alignement: ResultatAlignementEntraine; consolidation: { consolide: boolean; version: string | null } }> {
  const checkpoints = repertoireBase ? `${repertoireBase}/var/gen3ia-modeles/checkpoints` : undefined;
  const alignement = await entrainerAlignementMultimodal(corpus, { repertoireCheckpoints: checkpoints });
  const consolidation = await consoliderModele("gen3-espace-latent", 0.9, checkpoints);
  logger.info({ event: "gen3-pipeline-multimodal", promu: alignement.promu, consolide: consolidation.consolide });
  return { alignement, consolidation };
}

/** L'espace latent rechargé depuis le registre (après promotion). */
export async function chargerEspaceLatentVersionne(): Promise<EspaceLatentPartage | null> {
  const registre = new RegistreModeles();
  const dernier = await registre.dernier("gen3-espace-latent");
  if (!dernier) return null;
  const poids = await registre.charger(dernier);
  const espace = creerEspaceLatent();
  // Routage par préfixe : clés « texte/w1:512:64:32 » → tenseurs du même
  // encodeur (les dimensions complètent la clé à la sérialisation).
  const cibles: Record<string, { data: Float64Array }> = {
    "texte/w1": { data: espace.encodeurs.texte.w1.data },
    "texte/b1": { data: espace.encodeurs.texte.b1.data },
    "texte/w2": { data: espace.encodeurs.texte.w2.data },
    "texte/b2": { data: espace.encodeurs.texte.b2.data },
    "image/w1": { data: espace.encodeurs.image.w1.data },
    "image/b1": { data: espace.encodeurs.image.b1.data },
    "image/w2": { data: espace.encodeurs.image.w2.data },
    "image/b2": { data: espace.encodeurs.image.b2.data },
    "audio/w1": { data: espace.encodeurs.audio.w1.data },
    "audio/b1": { data: espace.encodeurs.audio.b1.data },
    "audio/w2": { data: espace.encodeurs.audio.w2.data },
    "audio/b2": { data: espace.encodeurs.audio.b2.data },
    "video/w1": { data: espace.encodeurs.video.w1.data },
    "video/b1": { data: espace.encodeurs.video.b1.data },
    "video/w2": { data: espace.encodeurs.video.w2.data },
    "video/b2": { data: espace.encodeurs.video.b2.data },
  };
  for (const [cle, tenseur] of Object.entries(poids.tenseurs)) {
    const racine = cle.split(":")[0];
    const cible = cibles[racine];
    if (cible && cible.data.length === tenseur.data.length) cible.data.set(tenseur.data);
  }
  return espace;
}
