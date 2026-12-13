/**
 * FOURNISSEUR HUGGING FACE — cascade P1 du plan d'action 2026-12-13.
 *
 * Gen3 (le moteur interne) garde la maîtrise de bout en bout : il fabrique
 * le plan (prompt anglais enrichi via promptPhotorealAnglais, negative_prompt,
 * graine déterministe, pas/guidance dérivés du PlanScene) et ce fournisseur
 * n'est que l'EXÉCUTANT branché sur deux backends interchangeables :
 *  · MODE API — Inference API Hugging Face (router.huggingface.co) avec
 *    HF_TOKEN ; modèle par défaut black-forest-labs/FLUX.1-schnell (4 pas,
 *    très photoréaliste, adapté au VPS 2 Go sans GPU).
 *  · MODE WORKER GPU — POST JSON vers un microservice diffusers privé
 *    (GEN3_IMAGE_WORKER_URL) avec clé interne ; le worker charge FLUX/SDXL.
 *
 * Garde-fous hérités des fournisseurs réseau (fournisseurs-reseau.ts) :
 * taille minimale de sortie, timeout, erreurs honnêtes (jamais de sortie
 * simulée), fetch injectable pour les tests hors ligne. Plus les gardes
 * propres à une API facturée : quota par utilisateur (fenêtre glissante)
 * et détection du quota HF (HTTP 429) pour laisser la cascade passer au
 * fournisseur suivant.
 */

import type { PlanScene } from "./encodeur-prompt-scene";
import type { FournisseurImages } from "./generateur-images";
import {
  graineDeterministe,
  parametresPhotoreal,
  promptNegatifPhotoreal,
  promptPhotorealAnglais,
} from "./enrichissement-prompt";

/** Requête HTTP injectable pour les tests (même esprit que ExecCommande). */
export type FetchImage = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 120_000;
const TAILLE_MIN = 1000; // garde reprise des fournisseurs réseau
const MODELE_DEFAUT = "black-forest-labs/FLUX.1-schnell";

/** Erreur de quota HF (HTTP 429) — la cascade doit basculer sans bruit. */
export class ErreurQuotaHuggingFace extends Error {
  constructor(message = "quota Hugging Face atteint (HTTP 429)") {
    super(message);
    this.name = "ErreurQuotaHuggingFace";
  }
}

/* ══════════════ Quota local par utilisateur (fenêtre glissante 1 h) ════════ */

const FENETRE_MS = 3_600_000;
const appelsParUtilisateur = new Map<string, number[]>();

function quotaParHeure(): number {
  const n = parseInt(process.env.GEN3_HF_QUOTA_PAR_HEURE ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

/** Le quota local (par utilisateur) autorise-t-il un appel HF ? */
export function quotaHuggingFaceDisponible(utilisateur: string, horloge: () => number = Date.now): boolean {
  const maintenant = horloge();
  const historique = (appelsParUtilisateur.get(utilisateur) ?? []).filter((t) => maintenant - t < FENETRE_MS);
  return historique.length < quotaParHeure();
}

/** Enregistre un appel HF consommé (appelé après chaque réussite). */
export function noterAppelHuggingFace(utilisateur: string, horloge: () => number = Date.now): void {
  const maintenant = horloge();
  const historique = (appelsParUtilisateur.get(utilisateur) ?? []).filter((t) => maintenant - t < FENETRE_MS);
  historique.push(maintenant);
  appelsParUtilisateur.set(utilisateur, historique);
}

/** Le fournisseur est-il configurable ? (token API ou URL worker) */
export function fournisseurHuggingFaceDisponible(): boolean {
  return Boolean(process.env.HF_TOKEN || process.env.GEN3_IMAGE_WORKER_URL);
}

/* ══════════════════════════════════ Fournisseur ════════════════════════════ */

export class FournisseurHuggingFace implements FournisseurImages {
  readonly nom: string;

  constructor(
    private readonly fetchImpl: FetchImage = fetch,
    private readonly modele = process.env.GEN3_HF_MODELE || MODELE_DEFAUT,
  ) {
    this.nom = process.env.GEN3_IMAGE_WORKER_URL
      ? "gen3-huggingface-worker (diffusers GPU)"
      : `gen3-huggingface (${this.modele.split("/").pop() ?? this.modele})`;
  }

  async generer(plan: PlanScene, utilisateur = "anonyme"): Promise<Buffer> {
    const { pas, guidance, largeur, hauteur } = parametresPhotoreal(plan, this.modele.includes("schnell") ? "flux-schnell" : "sdxl");
    const corps = {
      prompt: promptPhotorealAnglais(plan),
      negative_prompt: promptNegatifPhotoreal(),
      width: largeur,
      height: hauteur,
      num_inference_steps: pas,
      guidance_scale: guidance,
      seed: graineDeterministe(plan.prompt), // même prompt → même graine
    };
    const urlWorker = process.env.GEN3_IMAGE_WORKER_URL;
    const reponse = urlWorker ? await this.appelWorker(urlWorker, corps) : await this.appelApi(corps);
    const image = Buffer.from(await reponse.arrayBuffer());
    if (image.length < TAILLE_MIN) {
      throw new Error(`sortie Hugging Face anormalement petite (${image.length} octets — échec réel)`);
    }
    this.validerSignature(image);
    noterAppelHuggingFace(utilisateur);
    return image;
  }

  /** MODE WORKER GPU : POST JSON → binaire image (clé interne si définie). */
  private async appelWorker(url: string, corps: Record<string, unknown>): Promise<Response> {
    return this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.GEN3_IMAGE_WORKER_CLE ? { "x-gen3-key": process.env.GEN3_IMAGE_WORKER_CLE } : {}),
      },
      body: JSON.stringify(corps),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).then((r) => this.verifierStatut(r));
  }

  /** MODE API : Inference API Hugging Face (router) avec HF_TOKEN.
   *  503 = modèle en chargement froid → une seule reprise après pause. */
  private async appelApi(corps: Record<string, unknown>): Promise<Response> {
    const url = `https://router.huggingface.co/hf-inference/models/${this.modele}`;
    const init: RequestInit = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.HF_TOKEN ?? ""}`,
        "x-wait-for-model": "true",
      },
      body: JSON.stringify({ inputs: corps.prompt, parameters: { ...corps, prompt: undefined } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    };
    let reponse = await this.fetchImpl(url, init).then((r) => this.verifierStatut(r));
    if (reponse.status === 503) {
      await new Promise((r) => setTimeout(r, 8_000)); // chargement froid du modèle
      reponse = await this.fetchImpl(url, init).then((r) => this.verifierStatut(r));
    }
    return reponse;
  }

  /** Statuts irrécupérables : 429 quota (cascade), 401 config, autres ≥ 400.
   *  Le message est auto-porteur : jeton présent (longueur+préfixe masqué)
   *  ou absent, et le lien exact de la permission requise. */
  private verifierStatut(reponse: Response): Response {
    if (reponse.status === 429) throw new ErreurQuotaHuggingFace();
    if (reponse.status === 401 || reponse.status === 403) {
      const jeton = process.env.HF_TOKEN ?? "";
      const descriptif = jeton
        ? `jeton présent (longueur ${jeton.length}, préfixe "${jeton.slice(0, 3)}…")`
        : "jeton ABSENT ou vide dans l'environnement du daemon";
      console.error(
        `[photoreal-hf] HTTP ${reponse.status} — ${descriptif}. ` +
          "Créer un token sur https://huggingface.co/settings/tokens avec la " +
          "permission « Make calls to Inference Providers », puis mettre à jour " +
          "le secret GitHub HF_TOKEN (redéploiement automatique).",
      );
      throw new Error(`HF_TOKEN refusé par l'API Hugging Face (${reponse.status}) — ${descriptif}`);
    }
    if (reponse.status >= 400 && reponse.status !== 503) {
      throw new Error(`API Hugging Face en échec (HTTP ${reponse.status})`);
    }
    return reponse;
  }

  /** PNG ou JPEG réel uniquement (signature binaire — jamais un JSON d'erreur). */
  private validerSignature(image: Buffer): void {
    const png = image[0] === 0x89 && image[1] === 0x50 && image[2] === 0x4e && image[3] === 0x47;
    const jpeg = image[0] === 0xff && image[1] === 0xd8;
    if (!png && !jpeg) {
      throw new Error("sortie Hugging Face sans signature PNG/JPEG (réponse d'erreur du service)");
    }
  }
}
