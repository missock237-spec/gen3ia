/**
 * FOURNISSEUR HUGGING FACE — cascade P1 du plan d'action 2026-12-13.
 *
 * Gen3 (le moteur interne) garde la maîtrise de bout en bout : il fabrique
 * le plan (prompt anglais enrichi via promptPhotorealAnglais, negative_prompt,
 * graine déterministe, pas/guidance dérivés du PlanScene) et ce fournisseur
 * n'est que l'EXÉCUTANT branché sur deux backends interchangeables :
 *  · MODE API — SDK officiel @huggingface/inference (InferenceClient,
 *    provider « auto » : route FLUX.1-schnell vers fal-ai / wavespeed —
 *    le provider historique hf-inference est retiré du modèle, HTTP 410).
 *  · MODE WORKER GPU — POST JSON vers un microservice diffusers privé
 *    (GEN3_IMAGE_WORKER_URL) avec clé interne ; le worker charge FLUX/SDXL.
 *
 * Garde-fous hérités des fournisseurs réseau (fournisseurs-reseau.ts) :
 * taille minimale de sortie, timeout, erreurs honnêtes (jamais de sortie
 * simulée), client injectable pour les tests hors ligne. Plus les gardes
 * propres à une API facturée : quota local par utilisateur (fenêtre
 * glissante) et détection du quota HF (429) pour laisser la cascade passer
 * au fournisseur suivant.
 */

import { InferenceClient } from "@huggingface/inference";
import type { PlanScene } from "./encodeur-prompt-scene";
import type { FournisseurImages } from "./generateur-images";
import {
  graineDeterministe,
  parametresPhotoreal,
  promptNegatifPhotoreal,
  promptPhotorealAnglais,
} from "./enrichissement-prompt";

/** Requête HTTP injectable pour le mode worker (comme ExecCommande). */
export type FetchImage = (url: string, init?: RequestInit) => Promise<Response>;

/** Client d'inférence duck-typé (le vrai est InferenceClient du SDK). */
export interface ClientInference {
  textToImage(args: {
    model: string;
    inputs: string;
    parameters: {
      negative_prompt?: string;
      width?: number;
      height?: number;
      num_inference_steps?: number;
      guidance_scale?: number;
      seed?: number;
    };
    provider?: string;
  }): Promise<Blob>;
}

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
  private readonly modele: string;

  constructor(
    private readonly fetchImpl: FetchImage = fetch,
    private readonly clientFactory: () => ClientInference = () =>
      new InferenceClient(process.env.HF_TOKEN ?? "") as unknown as ClientInference,
    modele = process.env.GEN3_HF_MODELE || MODELE_DEFAUT,
  ) {
    this.modele = modele;
    this.nom = process.env.GEN3_IMAGE_WORKER_URL
      ? "gen3-huggingface-worker (diffusers GPU)"
      : `gen3-huggingface (${this.modele.split("/").pop() ?? this.modele})`;
  }

  async generer(plan: PlanScene, utilisateur = "anonyme"): Promise<Buffer> {
    const { pas, guidance, largeur, hauteur } = parametresPhotoreal(plan, this.modele.includes("schnell") ? "flux-schnell" : "sdxl");
    const image = process.env.GEN3_IMAGE_WORKER_URL
      ? await this.appelWorker({
          prompt: promptPhotorealAnglais(plan),
          negative_prompt: promptNegatifPhotoreal(),
          width: largeur,
          height: hauteur,
          num_inference_steps: pas,
          guidance_scale: guidance,
          seed: graineDeterministe(plan.prompt), // même prompt → même graine
        })
      : await this.appelApi(plan, { pas, guidance, largeur, hauteur });
    if (image.length < TAILLE_MIN) {
      throw new Error(`sortie Hugging Face anormalement petite (${image.length} octets — échec réel)`);
    }
    this.validerSignature(image);
    noterAppelHuggingFace(utilisateur);
    return image;
  }

  /** MODE API : SDK @huggingface/inference, provider « auto » (fal-ai,
   *  wavespeed…). 503 = modèle en chargement froid → une seule reprise. */
  private async appelApi(plan: PlanScene, params: { pas: number; guidance: number; largeur: number; hauteur: number }): Promise<Buffer> {
    const client = this.clientFactory();
    const args = (etape: number): Parameters<ClientInference["textToImage"]>[0] => ({
      model: this.modele,
      inputs: promptPhotorealAnglais(plan),
      parameters: {
        negative_prompt: promptNegatifPhotoreal(),
        width: params.largeur,
        height: params.hauteur,
        num_inference_steps: params.pas,
        guidance_scale: params.guidance,
        seed: graineDeterministe(plan.prompt) + etape, // graine déterministe par tentative
      },
      ...(process.env.GEN3_HF_PROVIDER ? { provider: process.env.GEN3_HF_PROVIDER } : {}),
    });
    let blob: Blob;
    try {
      blob = await this.avecTimeout(client.textToImage(args(0)));
    } catch (erreur) {
      if (this.statutErreur(erreur) === 503) {
        await new Promise((r) => setTimeout(r, 8_000)); // chargement froid
        blob = await this.avecTimeout(client.textToImage(args(1)));
      } else {
        throw erreur instanceof ErreurQuotaHuggingFace ? erreur : this.diagnostics(erreur);
      }
    }
    return Buffer.from(await blob.arrayBuffer());
  }

  /** MODE WORKER GPU : POST JSON → binaire image (clé interne si définie). */
  private async appelWorker(corps: Record<string, unknown>): Promise<Buffer> {
    const reponse = await this.fetchImpl(process.env.GEN3_IMAGE_WORKER_URL ?? "", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.GEN3_IMAGE_WORKER_CLE ? { "x-gen3-key": process.env.GEN3_IMAGE_WORKER_CLE } : {}),
      },
      body: JSON.stringify(corps),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (reponse.status === 429) throw new ErreurQuotaHuggingFace();
    if (reponse.status >= 400) {
      throw new Error(`worker GPU en échec (HTTP ${reponse.status})`);
    }
    return Buffer.from(await reponse.arrayBuffer());
  }

  private avecTimeout(promesse: Promise<Blob>): Promise<Blob> {
    return Promise.race([
      promesse,
      new Promise<Blob>((_, rejeter) => setTimeout(() => rejeter(new Error(`timeout ${TIMEOUT_MS / 1000} s (API Hugging Face)`)), TIMEOUT_MS)),
    ]);
  }

  /** Statut HTTP d'une erreur SDK (statusCode ou message « HTTP 429 »). */
  private statutErreur(erreur: unknown): number | null {
    if (erreur instanceof ErreurQuotaHuggingFace) return 429;
    const e = erreur as { statusCode?: number; message?: string };
    if (typeof e?.statusCode === "number") return e.statusCode;
    const m = /(?:status(?:Code)?|HTTP)\s*(\d{3})/i.exec(e?.message ?? "");
    return m ? parseInt(m[1], 10) : null;
  }

  /** Traduction honnête des erreurs SDK en diagnostics actionnables. */
  private diagnostics(erreur: unknown): Error {
    const statut = this.statutErreur(erreur);
    const message = erreur instanceof Error ? erreur.message : String(erreur);
    if (statut === 429) return new ErreurQuotaHuggingFace();
    if (statut === 401 || statut === 403) {
      const jeton = process.env.HF_TOKEN ?? "";
      const descriptif = jeton
        ? `jeton présent (longueur ${jeton.length}, préfixe "${jeton.slice(0, 3)}…")`
        : "jeton ABSENT ou vide dans l'environnement du daemon";
      console.error(
        `[photoreal-hf] HTTP ${statut} — ${descriptif}. Créer un token sur ` +
          "https://huggingface.co/settings/tokens avec la permission « Make " +
          "calls to Inference Providers » (inference.serverless.write).",
      );
      return new Error(`HF_TOKEN refusé par l'API Hugging Face (${statut}) — ${descriptif}`);
    }
    return new Error(`API Hugging Face en échec${statut ? ` (HTTP ${statut})` : ""} : ${message}`);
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
