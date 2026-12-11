import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client, HeadObjectCommand, ListObjectsV2Command, CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand, PutBucketCorsCommand } from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";

/**
 * Timeouts HTTP EXPLICITES (audit 10-10 — erreurs « <!DOCTYPE … is not valid
 * JSON ») : sans timeout, un R2 qui ne répond pas fait PENDRE la fonction
 * serverless jusqu'au kill Vercel, qui renvoie une page HTML d'erreur que le
 * client tente de parser en JSON. Chaque appel est désormais borné :
 *   - connexion TCP/TLS : 5 s ;
 *   - réponse (socket) : 20 s — largement au-dessus d'un R2 sain (< 1 s),
 *     assez bas pour échouer AVANT le maxDuration Vercel ;
 *   - 2 tentatives SDK (repli rapide sur erreur transitoire).
 * Les pannes deviennent des exceptions classifiées rapides (UserDataError /
 * FsError « unavailable ») au lieu de pages HTML.
 */
const R2_HTTP_HANDLER = new NodeHttpHandler({
  connectionTimeout: 5_000,
  socketTimeout: 20_000,
});

/**
 * ENDPOINT S3 SURCHARGÉ — backend souverain local (SeaweedFS sur le VPS).
 *
 * Quand S3_ENDPOINT_OVERRIDE (ou SEAWEEFS_S3_ENDPOINT) est présent, TOUTE
 * la couche de stockage (r2fs, identités, wallet, réglages, livrables)
 * opère sur la passerelle S3 locale au lieu de Cloudflare R2 : les données
 * utilisateur sont conservées SUR LE DISQUE DU VPS (base de données gen3).
 * Accès anonyme (passerelle locale sans identités, ports 127.0.0.1).
 */
const S3_ENDPOINT_OVERRIDE =
  process.env.S3_ENDPOINT_OVERRIDE || process.env.SEAWEEFS_S3_ENDPOINT || "";

function getConfig() {
  if (S3_ENDPOINT_OVERRIDE) {
    return {
      accountId: "seaweedfs-local",
      accessKeyId: process.env.SEAWEEFS_ACCESS_KEY_ID || "anonymous",
      secretAccessKey: process.env.SEAWEEFS_SECRET_ACCESS_KEY || "anonymous",
      bucket: process.env.R2_BUCKET || process.env.SEAWEEFS_S3_BUCKET || "gen3db",
      endpointOverride: S3_ENDPOINT_OVERRIDE,
    };
  }
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) throw new Error("R2 configuration is incomplete");
  return { accountId, accessKeyId, secretAccessKey, bucket, endpointOverride: "" };
}

function getClient() {
  const { accountId, accessKeyId, secretAccessKey, endpointOverride } = getConfig();
  return new S3Client({
    region: endpointOverride ? "us-east-1" : "auto",
    endpoint: endpointOverride || `https://${accountId}.r2.cloudflarestorage.com`,
    // SeaweedFS n'a pas de DNS virtual-host : accès path-style obligatoire.
    forcePathStyle: endpointOverride ? true : undefined,
    credentials: { accessKeyId, secretAccessKey },
    requestHandler: R2_HTTP_HANDLER,
    maxAttempts: 2,
  });
}

export async function uploadToR2(key: string, body: Uint8Array | Buffer, contentType: string): Promise<void> {
  const { bucket } = getConfig();
  await getClient().send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
    ContentLength: body.byteLength,
  }));
}

export async function putObject(options: {
  key: string;
  body: Uint8Array | Buffer;
  contentType: string;
  contentLength?: number;
}) {
  return uploadToR2(options.key, options.body, options.contentType);
}

/**
 * Downloads an R2 object without ever buffering more than maxBytes.
 * ContentLength is rejected before the network body is consumed when available;
 * streamed chunks are also bounded to protect against incorrect/missing metadata.
 */
export async function downloadFromR2(key: string, maxBytes = 100 * 1024 * 1024): Promise<Buffer> {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new Error("Invalid R2 read limit");

  const { bucket } = getConfig();
  const response = await getClient().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!response.Body) throw new Error("R2 object has no body");
  const destroyBody = () => (response.Body as unknown as { destroy?: () => void }).destroy?.();
  if (typeof response.ContentLength === "number" && response.ContentLength > maxBytes) {
    destroyBody();
    throw new Error("R2 object exceeds configured read limit");
  }

  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of response.Body as AsyncIterable<Uint8Array | Buffer | string>) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.byteLength;
    if (total > maxBytes) {
      destroyBody();
      throw new Error("R2 object exceeds configured read limit");
    }
    chunks.push(bytes);
  }

  return Buffer.concat(chunks, total);
}

export async function deleteFromR2(key: string): Promise<void> {
  const { bucket } = getConfig();
  await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export async function deleteObject(key: string): Promise<void> {
  return deleteFromR2(key);
}

/* ------------------------------------------------------------------ */
/* Proxy same-origin (backend local — URLs joignables par le navigateur) */
/* ------------------------------------------------------------------ */

/**
 * BACKEND LOCAL (S3_ENDPOINT_OVERRIDE = SeaweedFS sur le VPS) : la passerelle
 * écoute sur 127.0.0.1 — une URL présignée vers ce host est INJOIGNABLE depuis
 * le navigateur de l'utilisateur (constat production 2026-12-11 : « Failed to
 * fetch » au téléversement, images générées cassées). Toute URL consommée par
 * le navigateur passe donc par un PROXY same-origin de l'app :
 *   - téléchargement : /api/storage/s3-proxy?key=…&exp=…&sig=…  (HMAC + TTL) ;
 *   - parties d'upload : /api/storage/permanent/part (session cookie + vérif
 *     de propriété de la session multipart).
 * Avec R2 cloud (pas d'override), les URLs présignées directes restent
 * inchangées — le navigateur joint *.r2.cloudflarestorage.com sans proxy.
 */
const S3_PROXY_SECRET =
  process.env.S3_PROXY_SECRET ||
  process.env.SESSION_SECRET ||
  `gen3ia-proxy::${process.env.R2_BUCKET ?? "gen3db"}::${process.env.S3_ENDPOINT_OVERRIDE ?? ""}`;

function signerProxy(cle: string, exp: number): string {
  return createHash("sha256").update(`${cle}|${exp}|${S3_PROXY_SECRET}`).digest("hex").slice(0, 40);
}

/** Vérifie (constante de temps, jamais d'exception) une signature de proxy. */
export function verifierSignatureProxy(cle: string, exp: number, sig: string): boolean {
  if (!cle || !Number.isFinite(exp) || !sig) return false;
  const attendu = signerProxy(cle, exp);
  if (attendu.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < attendu.length; i++) diff |= attendu.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

/** Lit un objet via la passerelle (réservé au proxy signé) — flux réel. */
export async function lireObjetProxy(key: string): Promise<{
  body: ReadableStream<Uint8Array>;
  contentType?: string;
  contentLength?: number;
}> {
  const { bucket } = getConfig();
  const data = await getClient().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!data.Body) throw new Error("Objet vide");
  return {
    body: Readable.toWeb(data.Body as Readable) as ReadableStream<Uint8Array>,
    ...(data.ContentType ? { contentType: data.ContentType } : {}),
    ...(typeof data.ContentLength === "number" ? { contentLength: data.ContentLength } : {}),
  };
}

/** Dépose une partie multipart via la passerelle (proxy navigateur). */
export async function deposerPartieProxy(key: string, uploadId: string, partNumber: number, body: Buffer): Promise<string> {
  const { bucket } = getConfig();
  const réponse = await getClient().send(new UploadPartCommand({
    Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: partNumber, Body: body,
  }));
  const etag = réponse.ETag ?? "";
  if (!etag) throw new Error("Partie acceptée sans ETag (passerelle)");
  return etag.replace(/"/g, "");
}

export async function createR2DownloadUrl(key: string, expiresIn = 300): Promise<string> {
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 3600) throw new Error("Invalid signed URL expiration");
  if (S3_ENDPOINT_OVERRIDE) {
    // Backend local : le host 127.0.0.1 est inatteignable depuis un navigateur
    // — l'app sert l'objet elle-même (signature HMAC + expiration courte).
    const exp = Math.floor(Date.now() / 1000) + Math.min(expiresIn, 3600);
    return `/api/storage/s3-proxy?key=${encodeURIComponent(key)}&exp=${exp}&sig=${signerProxy(key, exp)}`;
  }
  const { bucket } = getConfig();
  return getSignedUrl(getClient(), new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn });
}

export async function createDownloadUrl(key: string, expiresIn = 600): Promise<string> {
  return createR2DownloadUrl(key, expiresIn);
}

/* ------------------------------------------------------------------ */
/* Multipart (televersement direct navigateur -> R2)                   */
/* ------------------------------------------------------------------ */

export type MultipartPart = { partNumber: number; etag: string };

/** Ouvre un upload multipart et retourne son identifiant R2. */
export async function createMultipartUpload(key: string, contentType: string): Promise<string> {
  const { bucket } = getConfig();
  const response = await getClient().send(new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType || "application/octet-stream" }));
  if (!response.UploadId) throw new Error("R2 n'a pas retourne d'identifiant multipart.");
  return response.UploadId;
}

/** URL presignee (1 h) pour qu'un navigateur depose une piece directement chez R2. */
export async function presignPartUpload(key: string, uploadId: string, partNumber: number, expiresIn = 3600): Promise<string> {
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) throw new Error("Numéro de partie invalide.");
  if (S3_ENDPOINT_OVERRIDE) {
    // Backend local : PUT direct navigateur impossible (127.0.0.1) — la
    // partie transite par la route proxy authentifiée par session cookie.
    return `/api/storage/permanent/part?uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}`;
  }
  const { bucket } = getConfig();
  return getSignedUrl(getClient(), new UploadPartCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), { expiresIn });
}

/** Assemble definitivement l'objet a partir des pieces recues. */
export async function completeMultipartUpload(key: string, uploadId: string, parts: MultipartPart[]): Promise<{ sizeBytes: number; contentType: string }> {
  const { bucket } = getConfig();
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  await getClient().send(new CompleteMultipartUploadCommand({
    Bucket: bucket,
    Key: key,
    UploadId: uploadId,
    MultipartUpload: { Parts: sorted.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })) },
  }));
  const head = await getClient().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  return { sizeBytes: Number(head.ContentLength ?? 0), contentType: String(head.ContentType ?? "application/octet-stream") };
}

/** Annule un upload multipart (les pieces deposees sont purgees par R2). */
export async function abortMultipartUpload(key: string, uploadId: string): Promise<void> {
  const { bucket } = getConfig();
  await getClient().send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }));
}

/**
 * Sondage HEAD d'un objet (existence + taille + type) sans téléchargement.
 * Sert au CACHE DÉTERMINISTE des médias générés : une clé de contenu déjà
 * présente signe un rendu identique déjà archivé (aucun re-render requis).
 *
 * Fail-soft total : toute erreur (clé absente, R2 injoignable, env
 * manquante) renvoie null — l'appelant retombe alors sur le chemin de
 * génération normal, jamais sur une fausse réponse.
 */
export async function headR2Object(key: string): Promise<{ sizeBytes: number; contentType: string } | null> {
  if (!isR2Configured()) return null;
  try {
    const { bucket } = getConfig();
    const head = await getClient().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { sizeBytes: Number(head.ContentLength ?? 0), contentType: String(head.ContentType ?? "application/octet-stream") };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    // 404 S3/R2 → clé absente : cache miss propre, sans bruit de log.
    if (name === "NotFound" || name === "NoSuchKey") return null;
    console.warn(
      "[r2] headR2Object indisponible — traité comme cache miss :",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/** Liste les objets sous un prefixe (nom, taille, date). */
export async function listObjectsUnderPrefix(prefix: string, maxResults = 500): Promise<Array<{ key: string; sizeBytes: number; updatedAt: string }>> {
  const { bucket } = getConfig();
  const results: Array<{ key: string; sizeBytes: number; updatedAt: string }> = [];
  let continuationToken: string | undefined;
  do {
    const response = await getClient().send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, MaxKeys: Math.min(1000, Math.max(1, maxResults - results.length)), ContinuationToken: continuationToken }));
    for (const object of response.Contents ?? []) {
      if (!object.Key) continue;
      results.push({
        key: object.Key,
        sizeBytes: Number(object.Size ?? 0),
        updatedAt: object.LastModified ? object.LastModified.toISOString() : "",
      });
    }
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken && results.length < maxResults);
  return results;
}

/** Configuration CORS du bucket (televersement direct navigateur). */
export async function ensureBucketCors(allowedOrigins: string[]): Promise<{ applied: boolean }> {
  const { bucket } = getConfig();
  await getClient().send(new PutBucketCorsCommand({
    Bucket: bucket,
    CORSConfiguration: {
      CORSRules: [{
        AllowedOrigins: allowedOrigins,
        AllowedMethods: ["PUT", "GET", "HEAD"],
        AllowedHeaders: ["*"],
        ExposeHeaders: ["ETag"],
        MaxAgeSeconds: 3600,
      }],
    },
  }));
  return { applied: true };
}

/* ------------------------------------------------------------------ */
/* Auto-réparation CORS du téléversement direct navigateur → R2        */
/* ------------------------------------------------------------------ */

/**
 * Origines autorisées pour le téléversement direct navigateur → R2.
 * Même logique que la route de diagnostic : APP_URL d'abord ; www et le
 * clone local ne rejoignent la liste qu'EN DÉVELOPPEMENT (production sans
 * localhost — durcissement déjà appliqué sur le diagnostic).
 */
export function originesTeleversementDirect(): string[] {
  const origin = process.env.APP_URL || "https://gen3ia.online";
  return process.env.NODE_ENV === "production"
    ? [origin, "https://www.gen3ia.online"]
    : [origin, "https://www.gen3ia.online", "http://localhost:3000"];
}

/** 6 h entre deux bootstrap réussis par instance (un PutBucketCors est idempotent). */
export const CORS_BOOTSTRAP_TTL_REUSSITE_MS = 6 * 60 * 60 * 1000;
/** 10 min d'attente après un échec avant de retenter (pas de marteau-pilon). */
export const CORS_BOOTSTRAP_REPRISE_APRES_ECHEC_MS = 10 * 60 * 1000;

/**
 * Décision pure : faut-il (re)tenter le bootstrap CORS maintenant ?
 * Testée unitairement — les constantes ci-dessus en sont les bornes exactes.
 */
export function decisionBootstrapCors(
  dernierSuccesMs: number,
  dernierEchecMs: number,
  maintenantMs: number,
): boolean {
  if (dernierSuccesMs > 0 && maintenantMs - dernierSuccesMs < CORS_BOOTSTRAP_TTL_REUSSITE_MS) return false;
  if (dernierEchecMs > 0 && maintenantMs - dernierEchecMs < CORS_BOOTSTRAP_REPRISE_APRES_ECHEC_MS) return false;
  return true;
}

let corsAssureLe = 0;
let corsEchecLe = 0;

/**
 * Garantit que le bucket porte une règle CORS acceptant le PUT navigateur.
 *
 * Incidence réelle corrigée (production, 2026-11-10) : la règle CORS
 * n'était appliquée QUE par la route de diagnostic admin — un bucket neuf
 * ou recréé restait SANS règle, le préflight OPTIONS du navigateur
 * échouait (403 sans Access-Control-Allow-Origin), le PUT direct était
 * bloqué et CHAQUE pièce jointe du chat se soldait par « Erreur de
 * génération — le message est conservé dans la zone de saisie ». Le
 * bootstrap est désormais déclenché à l'ouverture de CHAQUE session de
 * téléversement : au plus un PutBucketCors toutes les 6 h par instance,
 * 10 min d'attente après un échec, JAMAIS bloquant (fail-soft total : la
 * session serveur reste valide même si le bootstrap échoue).
 */
export async function assureBucketCorsPourTeleversement(): Promise<boolean> {
  if (!decisionBootstrapCors(corsAssureLe, corsEchecLe, Date.now())) {
    return corsAssureLe > 0;
  }
  if (!isR2Configured()) return false;
  try {
    await ensureBucketCors(originesTeleversementDirect());
    corsAssureLe = Date.now();
    corsEchecLe = 0;
    return true;
  } catch (error) {
    corsEchecLe = Date.now();
    console.warn(
      "[r2] auto-réparation CORS impossible — le téléversement direct navigateur peut être bloqué :",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}

/** Remise à zéro du cache d'auto-réparation (tests uniquement). */
export function reinitialiseCacheCorsPourTest(): void {
  corsAssureLe = 0;
  corsEchecLe = 0;
}

/* ------------------------------------------------------------------ */
/* Écritures conditionnelles (migration R2 totale — moteur r2fs)        */
/* ------------------------------------------------------------------ */
/* Cloudflare R2 supporte les écritures conditionnelles S3 : un PUT      */
/* avec If-Match (ETag exact) ou If-None-Match: * échoue en 412          */
/* PreconditionFailed quand la condition n'est pas satisfaite. C'est la  */
/* brique d'atomicité qui remplace les transactions Firestore :          */
/* compare-and-swap par document, claim de mission, débit de wallet.     */

/**
 * Vrai si l'erreur signale l'échec d'une précondition d'écriture (412).
 * Classifie TOUTES les formes observées (SDK réel + mocks mémoire) :
 * nom/code "PreconditionFailed", statut HTTP 412, message portant 412 ou
 * "Precondition Failed".
 */
export function isR2PreconditionFailed(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidat = error as { name?: unknown; Code?: unknown; code?: unknown; $metadata?: { httpStatusCode?: unknown }; message?: unknown };
  if (candidat.name === "PreconditionFailedException" || candidat.name === "PreconditionFailed") return true;
  if (candidat.Code === "PreconditionFailed" || candidat.code === "PreconditionFailed") return true;
  if (candidat.$metadata?.httpStatusCode === 412) return true;
  const message = typeof candidat.message === "string" ? candidat.message : "";
  return message.includes("412") || /precondition failed/i.test(message);
}

export interface R2ObjectWithEtag {
  data: Buffer;
  /** ETag S3 (entre guillemets, forme canonique renvoyée par R2). */
  etag: string;
}

/**
 * Télécharge un objet et renvoie son ETag (base du compare-and-swap).
 * Objet absent → null. Toute autre erreur propage. Même garde de taille
 * que downloadFromR2 (lecture bornée).
 */
export async function getObjectWithEtag(key: string, maxBytes = 100 * 1024 * 1024): Promise<R2ObjectWithEtag | null> {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new Error("Invalid R2 read limit");
  const { bucket } = getConfig();
  let response: { ETag?: string; ContentLength?: number; Body?: unknown };
  try {
    response = await getClient().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  } catch (error) {
    if (isR2NotFound(error)) return null;
    throw error;
  }
  if (!response.Body) throw new Error("R2 object has no body");
  const destroyBody = () => (response.Body as unknown as { destroy?: () => void }).destroy?.();
  if (typeof response.ContentLength === "number" && response.ContentLength > maxBytes) {
    destroyBody();
    throw new Error("R2 object exceeds configured read limit");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of response.Body as AsyncIterable<Uint8Array | Buffer | string>) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += bytes.byteLength;
      if (total > maxBytes) {
        destroyBody();
        throw new Error("R2 object exceeds configured read limit");
      }
      chunks.push(bytes);
    }
  } finally {
    // Libère la connexion même en cas d'interruption de la boucle.
    destroyBody();
  }
  return {
    data: Buffer.concat(chunks, total),
    etag: typeof response.ETag === "string" ? response.ETag : "",
  };
}

/** Vrai si l'erreur signale une clé ABSENTE (NoSuchKey / NotFound / 404). */
function isR2NotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidat = error as { name?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown }; message?: unknown };
  if (candidat.name === "NoSuchKey" || candidat.name === "NotFound") return true;
  if (candidat.Code === "NoSuchKey" || candidat.Code === "NotFound") return true;
  if (candidat.$metadata?.httpStatusCode === 404) return true;
  return typeof candidat.message === "string" && /no such key|not found/i.test(candidat.message);
}

export interface ConditionalPutResult {
  /** ETag du nouvel objet (base d'un futur If-Match). */
  etag: string;
}

/**
 * PUT conditionnel — cœur du compare-and-swap R2 :
 *  - `ifMatch` : l'écriture ne réussit que si l'objet actuel porte EXACTEMENT
 *    cette ETag (remplacement d'un document lu au préalable) ;
 *  - `ifNoneMatch: "*"` : l'écriture ne réussit que si l'objet N'EXISTE PAS
 *    (création atomique — append de ledger, claim initial) ;
 *  - ni l'un ni l'autre : écriture inconditionnelle (last-write-wins).
 *
 * Précondition non satisfaite → retour null (PAS d'exception) : le caller
 * décide (retry transactionnel, abandon, no-op). Les deux conditions sont
 * mutuellement exclusives (argument invalide sinon).
 */
export async function putObjectConditional(
  key: string,
  body: Uint8Array | Buffer,
  contentType: string,
  opts?: { ifMatch?: string; ifNoneMatch?: "*" },
): Promise<ConditionalPutResult | null> {
  if (opts?.ifMatch && opts.ifNoneMatch) {
    throw new Error("putObjectConditional: ifMatch et ifNoneMatch sont mutuellement exclusifs");
  }
  const { bucket } = getConfig();
  try {
    const response = await getClient().send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentLength: body.byteLength,
      ...(opts?.ifMatch ? { IfMatch: opts.ifMatch } : {}),
      ...(opts?.ifNoneMatch ? { IfNoneMatch: opts.ifNoneMatch } : {}),
    }));
    return { etag: typeof response.ETag === "string" ? response.ETag : "" };
  } catch (error) {
    if (isR2PreconditionFailed(error)) return null;
    throw error;
  }
}

/**
 * DELETE conditionnel : ne supprime que si l'objet porte l'ETag attendu.
 * Retourne true si supprimé, false si la précondition a échoué (l'objet a
 * changé sous nos pieds). Objet déjà absent → true (idempotent).
 */
export async function deleteObjectConditional(key: string, ifMatch: string): Promise<boolean> {
  const { bucket } = getConfig();
  try {
    await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: key, ...(ifMatch ? { IfMatch: ifMatch } : {}) }));
    return true;
  } catch (error) {
    if (isR2PreconditionFailed(error)) return false;
    if (isR2NotFound(error)) return true;
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Sonde de santé R2 (healthcheck infra)                               */
/* ------------------------------------------------------------------ */

export interface R2HealthStatus {
  ok: boolean;
  /** Raison stable de l'indisponibilité : "not_configured" | "timeout" | "error". */
  reason?: string;
}

/** Indique si les variables d'environnement R2 sont complètes, sans lever d'exception.
 *  Avec S3_ENDPOINT_OVERRIDE (SeaweedFS local), le stockage est TOUJOURS configuré. */
export function isR2Configured(): boolean {
  if (S3_ENDPOINT_OVERRIDE) return true;
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET,
  );
}

/**
 * Sonde légère du stockage R2 : une seule requête ListObjects (MaxKeys=1)
 * bornée par un timeout court. Objectif : rendre visible une panne
 * autrement invisible (audit 25-d : /api/health/infra renvoyait ok:true
 * sans jamais vérifier R2).
 *
 * Cette sonde ne lève JAMAIS d'exception : un healthcheck doit rester
 * consommable même quand le stockage est hors service. Les env absentes
 * sont un état explicite ({ ok: false, reason: "not_configured" }), pas
 * une erreur.
 */
export async function pingR2(timeoutMs = 3_000): Promise<R2HealthStatus> {
  if (!isR2Configured()) return { ok: false, reason: "not_configured" };
  try {
    const { bucket } = getConfig();
    await getClient().send(
      new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }),
      { abortSignal: AbortSignal.timeout(timeoutMs) },
    );
    return { ok: true };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const message = error instanceof Error ? error.message : String(error);
    if (name === "AbortError" || name === "TimeoutError" || /timeout|timed out|abort/i.test(message)) {
      return { ok: false, reason: "timeout" };
    }
    return { ok: false, reason: "error" };
  }
}
