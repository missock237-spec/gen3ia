import { randomUUID } from "node:crypto";

import {
  createR2DownloadUrl,
  isR2Configured,
  uploadToR2,
} from "@/lib/storage/r2";
import { assertPublicHttpUrl } from "@/lib/security/url-safety";

/**
 * Persistance des images générées par l'outil agent (Task 103-a, audit
 * production du 2026-10-07).
 *
 * Constat : l'outil image.generate retournait l'URL TEMPORAIRE d'Agnes —
 * contrairement au chat (lib/domain/conversations/engine.ts,
 * produceConversationImage) qui copie chaque image en stockage permanent
 * R2, l'image livrée par l'outil agent disparaissait à l'expiration de
 * l'URL provider.
 *
 * Ce module partage la logique de copie : téléchargement de l'image
 * (URL https provider OU data URI Base64) puis upload R2 sous le chemin
 * PERMANENT standard de l'application :
 *
 *   users/<uid>/permanent/ai-images/<horodatage>-<uuid>.<ext>
 *
 * (même convention de clé que le chat — résolvable par
 * /api/storage/permanent?path=… et la bibliothèque de fichiers).
 *
 * Contrat de dégradation gracieuse (parité avec le chat) : cette fonction
 * ne lève JAMAIS — en cas d'échec (réseau, taille, R2 non configuré,
 * upload en erreur), elle retourne l'URL d'origine avec storage:"provider"
 * au lieu de faire échouer une génération pourtant réussie.
 */

/** Timeout du téléchargement provider (Agnes 4K réel : quelques Mo). */
const DOWNLOAD_TIMEOUT_MS = 30_000;

/**
 * Limite de taille d'une image générée re-hébergée (au-delà : repli
 * provider — on ne copie pas un objet aberrant en stockage permanent).
 */
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

/**
 * Fenêtre de l'URL signée renvoyée pour la copie permanente. L'OBJET R2 ne
 * expire jamais (chemin « permanent », même règle que les fichiers de
 * l'utilisateur) ; seule l'URL signée d'accès direct a une fenêtre courte —
 * le handle durable est storagePath, re-résolvable à volonté via
 * /api/storage/permanent?path=…
 */
const SIGNED_URL_TTL_S = 3600;

/** Sous-dossier par défaut sous users/<uid>/permanent/ (parité chat). */
const DEFAULT_PREFIX = "ai-images";

/**
 * M4 (audit) — Lecture du corps HTTP EN FLUX BORNÉ : le plafond
 * MAX_IMAGE_BYTES est appliqué PENDANT la lecture (au lieu d'absorber
 * arrayBuffer() complet avant de tester la taille), et le flux est
 * annulé dès le dépassement → jamais de téléchargement géant en mémoire.
 */
async function lireCorpsBorne(
  response: Response,
): Promise<{ ok: true; buffer: Buffer } | { ok: false }> {
  const lecteur = response.body?.getReader();
  if (!lecteur) return { ok: false };
  const morceaux: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_IMAGE_BYTES) {
        await lecteur.cancel().catch(() => undefined);
        return { ok: false };
      }
      morceaux.push(value);
    }
  } catch {
    return { ok: false };
  }
  return { ok: true, buffer: Buffer.concat(morceaux) };
}

export interface PersistGeneratedImageParams {
  /** Propriétaire de la copie (l'image est isolée sous son espace R2). */
  userId: string;
  /**
   * Source de l'image : URL https renvoyée par le provider (Agnes,
   * temporaire) OU data URI Base64 déjà en main.
   */
  imageUrl: string;
  /** Sous-dossier sous users/<uid>/permanent/ (défaut : ai-images). */
  prefix?: string;
}

export interface PersistedImage {
  /**
   * URL à donner à l'utilisateur : URL signée de la copie PERMANENTE quand
   * la copie R2 a réussi, sinon l'URL d'origine (provider ou data URI).
   */
  url: string;
  /** "r2" = copie permanente réussie ; "provider" = repli (URL d'origine). */
  storage: "r2" | "provider";
  /**
   * Handle durable : clé R2 complète (users/<uid>/permanent/ai-images/…)
   * quand storage === "r2". Jamais expirée — à re-résoudre en URL signée
   * au besoin (createPermanentDownloadUrl / /api/storage/permanent).
   */
  storagePath?: string;
}

/** Sous-dossier sûr : lettres/chiffres/tiret/underscore uniquement. */
function sanitizePrefix(prefix?: string): string {
  const cleaned = (prefix ?? DEFAULT_PREFIX)
    .toString()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : DEFAULT_PREFIX;
}

/** Extension déduite du type MIME (supports images, SVG et WAV). */
function extensionFor(contentType: string): string {
  if (contentType.includes("jpeg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("gif")) return "gif";
  if (contentType.includes("avif")) return "avif";
  if (contentType.includes("svg")) return "svg";
  if (contentType.includes("wav")) return "wav";
  return "png";
}

/**
 * Copie l'image générée dans le stockage PERMANENT de l'utilisateur (R2).
 * Ne lève JAMAIS : en cas d'échec, l'URL d'origine reste utilisable
 * (storage:"provider") — la génération ne doit pas être perdue pour un
 * incident d'archivage.
 */
export async function persistGeneratedImage(
  params: PersistGeneratedImageParams,
): Promise<PersistedImage> {
  const original = params.imageUrl;
  try {
    const userId =
      typeof params.userId === "string" ? params.userId.trim() : "";
    const source =
      typeof original === "string" ? original.trim() : "";

    // Sans propriétaire ni source exploitable, rien à persister — repli
    // immédiat (jamais d'exception).
    if (!userId || !source) {
      return { url: original, storage: "provider" };
    }

    // R2 non configuré : pas de destination permanente possible (le repli
    // inline data URI du chat n'a pas d'équivalent ici — gonflerait la
    // réponse JSON de l'outil sans garantir l'affichage).
    if (!isR2Configured()) {
      return { url: original, storage: "provider" };
    }

    let buffer: Buffer;
    let contentType: string;

    // Voie 1 — data URI Base64 : décodage direct, aucun téléchargement.
    const dataUriMatch =
      /^data:([^;,]+);base64,(.+)$/s.exec(source);
    if (dataUriMatch) {
      contentType =
        typeof dataUriMatch[1] === "string" &&
        dataUriMatch[1].trim().length > 0
          ? dataUriMatch[1].trim().toLowerCase()
          : "image/png";
      buffer = Buffer.from(dataUriMatch[2] ?? "", "base64");
    } else if (/^https?:\/\//i.test(source)) {
      // Voie 2 — URL https provider : garde SSRF (assertPublicHttpUrl) AVANT
      // tout fetch + re-validation de l'URL FINALE après redirections (M4) ;
      // téléchargement borné (timeout + lecture en flux plafonnée, plus de
      // arrayBuffer() complet avant test de taille).
      await assertPublicHttpUrl(source);
      const response = await fetch(source, {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        redirect: "follow",
      });
      if (!response.ok) {
        return { url: original, storage: "provider" };
      }
      // Une redirection peut muter l'hôte : l'URL finale est re-validée.
      await assertPublicHttpUrl(response.url);
      contentType = (
        response.headers.get("content-type") || "image/png"
      )
        .split(";")[0]
        .trim();
      const lecture = await lireCorpsBorne(response);
      if (!lecture.ok) {
        return { url: original, storage: "provider" };
      }
      buffer = lecture.buffer;
    } else {
      // Ni data URI ni http(s) : source non ré-hébergeable.
      return { url: original, storage: "provider" };
    }

    // Vide ou au-delà de la limite : on ne persiste pas un objet aberrant.
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      return { url: original, storage: "provider" };
    }

    const key = `users/${userId}/permanent/${sanitizePrefix(params.prefix)}/${Date.now()}-${randomUUID()}.${extensionFor(contentType)}`;
    await uploadToR2(key, buffer, contentType);

    // URL signée d'accès direct à la copie PERMANENTE (affichage/
    // téléchargement immédiat) ; le handle durable reste storagePath.
    const url = await createR2DownloadUrl(key, SIGNED_URL_TTL_S);
    return { url, storage: "r2", storagePath: key };
  } catch (persistError) {
    // Dégradation gracieuse (parité avec le chat) : JAMAIS de throw — un
    // échec d'archivage ne doit pas annuler une génération réussie.
    // Task 113 : l'incident est JOURNALISÉ (plus de catch muet).
    console.warn(
      "[media-persist] archivage permanent échoué — source d'origine conservée :",
      persistError instanceof Error ? persistError.message : String(persistError),
    );
    return { url: original, storage: "provider" };
  }
}

/**
 * Persiste DIRECTEMENT un Buffer déjà en main (génération locale : PNG
 * rasterisé, WAV synthétisé…) sans le détour data URI Base64 → décodage.
 *
 * Gain (audit perf multimodal) : l'ancienne voie encodait le buffer en
 * Base64 (mémoire ×1,33) pour le re-décoder aussitôt — jusqu'à ~4 Mo
 * alloués deux fois par audio de 30 s. Ici : upload immédiat du buffer.
 *
 * Deux modes de clé :
 *  - `fixedKey` fourni → CLÉ DE CONTENU DÉTERMINISTE (cache média : même
 *    rendu = même clé = réutilisation sans re-render) ;
 *  - sinon clé horodatée standard (comme persistGeneratedImage).
 *
 * Contrat identique : ne lève JAMAIS — repli `storage:"provider"` avec
 * l'URL d'origine passée en paramètre (data URI de repli côté appelant).
 */
export async function persistGeneratedBuffer(params: {
  userId: string;
  /** Contenu brut déjà généré (PNG, WAV, SVG…). */
  buffer: Buffer;
  /** Type MIME exact du contenu. */
  contentType: string;
  /** Sous-dossier sous users/<uid>/permanent/ (défaut : ai-images). */
  prefix?: string;
  /** Clé R2 EXACTE demandée (cache de contenu déterministe). */
  fixedKey?: string;
  /**
   * Repli retourné si l'archivage échoue (data URI / URL locale) —
   * la génération réussie n'est jamais perdue pour un incident R2.
   */
  fallbackUrl?: string;
}): Promise<PersistedImage> {
  const original = params.fallbackUrl ?? "";
  try {
    const userId = typeof params.userId === "string" ? params.userId.trim() : "";
    if (!userId || params.buffer.length === 0) {
      return { url: original, storage: "provider" };
    }
    if (!isR2Configured()) {
      return { url: original, storage: "provider" };
    }
    if (params.buffer.length > MAX_IMAGE_BYTES) {
      return { url: original, storage: "provider" };
    }

    const contentType = (params.contentType || "application/octet-stream")
      .split(";")[0]
      .trim()
      .toLowerCase();
    // m4 (audit) — une clé fixe contenant « .. » est une traversée de clé
    // (écriture hors du chemin prévu) : rejet clair AVANT l'upload, capté
    // par le catch existant → repli provider + warn nommant la cause.
    if (params.fixedKey && params.fixedKey.includes("..")) {
      throw new Error(
        `Clé R2 fixe invalide : traversée « .. » interdite (clé refusée avant upload) — ${params.fixedKey}`,
      );
    }
    const key =
      params.fixedKey && params.fixedKey.startsWith(`users/${userId}/permanent/`)
        ? params.fixedKey
        : `users/${userId}/permanent/${sanitizePrefix(params.prefix)}/${Date.now()}-${randomUUID()}.${extensionFor(contentType)}`;

    await uploadToR2(key, params.buffer, contentType);
    const url = await createR2DownloadUrl(key, SIGNED_URL_TTL_S);
    return { url, storage: "r2", storagePath: key };
  } catch (persistError) {
    console.warn(
      "[media-persist] archivage buffer échoué — repli inline :",
      persistError instanceof Error ? persistError.message : String(persistError),
    );
    return { url: original, storage: "provider" };
  }
}
