import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";

/**
 * CLIENT SEAWEEFS — base de données souveraine de gen3 (VPS).
 *
 * SeaweedFS tourne sur le VPS (infra/seaweedfs/docker-compose.yml) :
 * master (:9333) + volume (données sur le disque /opt/seaweedfs/data/volumes)
 * + filer (métadonnées sur disque, :8888) + passerelle S3 (:8333).
 * L'app (pm2, même hôte) parle S3 « path-style » à 127.0.0.1:8333 — chaque
 * objet écrit est CONSERVÉ SUR LE DISQUE DU VPS (réplication 000, un seul
 * volume local : souveraineté totale, zéro cloud tiers).
 *
 * Deux niveaux d'usage :
 *   · bas niveau : putObject / getObject / deleteObject / listObjects (binaires) ;
 *   · « base de documents » : sauverDoc / lireDoc / supprimerDoc / listerDocs —
 *     chaque enregistrement est un fichier JSON géré par SeaweedFS
 *     (collections/<collection>/<id>.json), persistant sur le disque du VPS.
 *
 * Configuration (avec valeurs par défaut adaptées au VPS) :
 *   · SEAWEEFS_S3_ENDPOINT (défaut http://127.0.0.1:8333) ;
 *   · SEAWEEFS_S3_BUCKET (défaut gen3db) ;
 *   · SEAWEEFS_ACCESS_KEY_ID / SEAWEEFS_SECRET_ACCESS_KEY (défaut « anonymous » —
 *     la passerelle S3 locale n'a pas d'identités configurées).
 *
 * Même discipline de timeouts que lib/storage/r2.ts (audit 10-10) : connexion
 * 5 s, réponse 20 s, 3 tentatives SDK — une panne SeaweedFS devient une
 * exception rapide et classifiée, jamais une requête qui pends indéfiniment.
 */
const SEAWEEFS_HTTP_HANDLER = new NodeHttpHandler({
  connectionTimeout: 5_000,
  socketTimeout: 20_000,
});

/** Bucket par défaut de la base gen3 (créé à la volée, idempotent). */
export const SEAWEEFS_BUCKET = process.env.SEAWEEFS_S3_BUCKET || "gen3db";

/** Endpoint de la passerelle S3 SeaweedFS (VPS local). */
export const SEAWEEFS_ENDPOINT =
  process.env.SEAWEEFS_S3_ENDPOINT || "http://127.0.0.1:8333";

function getClient(): S3Client {
  return new S3Client({
    region: "us-east-1",
    endpoint: SEAWEEFS_ENDPOINT,
    // SeaweedFS n'a pas de DNS virtual-host : accès path-style OBLIGATOIRE.
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.SEAWEEFS_ACCESS_KEY_ID || "anonymous",
      secretAccessKey: process.env.SEAWEEFS_SECRET_ACCESS_KEY || "anonymous",
    },
    requestHandler: SEAWEEFS_HTTP_HANDLER,
    maxAttempts: 3,
  });
}

let bucketAssure: Promise<void> | null = null;

/** Crée le bucket gen3 s'il n'existe pas (idempotent, résultat mis en cache). */
export async function ensureBucket(): Promise<void> {
  if (!bucketAssure) {
    bucketAssure = getClient()
      .send(new CreateBucketCommand({ Bucket: SEAWEEFS_BUCKET }))
      .then(() => undefined)
      .catch((err) => {
        const name = String((err as { name?: string }).name ?? "");
        if (name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists") return;
        bucketAssure = null; // réessai possible au prochain appel
        throw err;
      });
  }
  return bucketAssure;
}

/** Écrit un objet binaire dans la base gen3 (persisté sur le disque du VPS). */
export async function putObject(options: {
  key: string;
  body: Uint8Array | Buffer;
  contentType?: string;
}): Promise<void> {
  await ensureBucket();
  await getClient().send(
    new PutObjectCommand({
      Bucket: SEAWEEFS_BUCKET,
      Key: options.key,
      Body: options.body,
      ContentType: options.contentType || "application/octet-stream",
      ContentLength: options.body.byteLength,
    }),
  );
}

/**
 * Lit un objet sans jamais bufferiser plus que maxBytes (garde mémoire
 * identique à downloadFromR2) ; dépassement → exception avant consommation.
 */
export async function getObject(key: string, maxBytes = 100 * 1024 * 1024): Promise<Buffer> {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new Error("Limite de lecture SeaweedFS invalide");
  await ensureBucket();
  const response = await getClient().send(
    new GetObjectCommand({ Bucket: SEAWEEFS_BUCKET, Key: key }),
  );
  if (!response.Body) throw new Error("Objet SeaweedFS sans corps");
  const destroyBody = () =>
    (response.Body as unknown as { destroy?: () => void }).destroy?.();
  if (typeof response.ContentLength === "number" && response.ContentLength > maxBytes) {
    destroyBody();
    throw new Error("Objet SeaweedFS dépasse la limite de lecture configurée");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      destroyBody();
      throw new Error("Objet SeaweedFS dépasse la limite de lecture configurée");
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, total);
}

/** Métadonnées d'un objet, ou null si absent (NotFound/NoSuchKey). */
export async function headObject(
  key: string,
): Promise<{ taille: number; modifieLe: Date } | null> {
  try {
    const r = await getClient().send(
      new HeadObjectCommand({ Bucket: SEAWEEFS_BUCKET, Key: key }),
    );
    return { taille: r.ContentLength ?? 0, modifieLe: r.LastModified ?? new Date(0) };
  } catch (err) {
    const name = String((err as { name?: string }).name ?? "");
    if (name === "NotFound" || name === "NoSuchKey") return null;
    throw err;
  }
}

/** Supprime un objet (opération idempotente côté SeaweedFS). */
export async function deleteObject(key: string): Promise<void> {
  await ensureBucket();
  await getClient().send(new DeleteObjectCommand({ Bucket: SEAWEEFS_BUCKET, Key: key }));
}

/** Liste les objets sous un préfixe (pagination automatique, plafond max). */
export async function listObjects(
  prefix: string,
  max = 1000,
): Promise<{ key: string; taille: number; modifieLe: Date }[]> {
  await ensureBucket();
  const out: { key: string; taille: number; modifieLe: Date }[] = [];
  let token: string | undefined;
  do {
    const page = await getClient().send(
      new ListObjectsV2Command({
        Bucket: SEAWEEFS_BUCKET,
        Prefix: prefix,
        MaxKeys: Math.min(max, 1000),
        ContinuationToken: token,
      }),
    );
    for (const o of page.Contents ?? []) {
      if (o.Key) {
        out.push({ key: o.Key, taille: o.Size ?? 0, modifieLe: o.LastModified ?? new Date(0) });
      }
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token && out.length < max);
  return out.slice(0, max);
}

// ---------------------------------------------------------------------------
// Base de documents : chaque « collection » est un répertoire SeaweedFS,
// chaque enregistrement un fichier JSON sur le disque du VPS.
// ---------------------------------------------------------------------------

const PREFIX_COLLECTIONS = "collections";

function cleDoc(collection: string, id: string): string {
  // Garde-fous basiques : pas de traversée d'arborescence.
  if (!/^[A-Za-z0-9._-]+$/.test(collection) || !/^[A-Za-z0-9._-]+$/.test(id)) {
    throw new Error("Identifiant de collection ou de document invalide");
  }
  return `${PREFIX_COLLECTIONS}/${collection}/${id}.json`;
}

/** Sauve un document JSON (enregistrement) — persisté sur le disque du VPS. */
export async function sauverDoc<T>(collection: string, id: string, doc: T): Promise<void> {
  await putObject({
    key: cleDoc(collection, id),
    body: Buffer.from(JSON.stringify(doc), "utf8"),
    contentType: "application/json",
  });
}

/** Lit un document JSON ; null si absent (jamais d'exception pour « absent »). */
export async function lireDoc<T>(collection: string, id: string): Promise<T | null> {
  try {
    const raw = await getObject(cleDoc(collection, id), 16 * 1024 * 1024);
    return JSON.parse(raw.toString("utf8")) as T;
  } catch (err) {
    const name = String((err as { name?: string }).name ?? "");
    if (name === "NotFound" || name === "NoSuchKey") return null;
    throw err;
  }
}

/** Supprime un document (idempotent). */
export async function supprimerDoc(collection: string, id: string): Promise<void> {
  await deleteObject(cleDoc(collection, id));
}

/** Liste les enregistrements d'une collection (ids + métadonnées). */
export async function listerDocs(
  collection: string,
  max = 1000,
): Promise<{ id: string; taille: number; modifieLe: Date }[]> {
  const prefixe = `${PREFIX_COLLECTIONS}/${collection}/`;
  const objs = await listObjects(prefixe, max);
  return objs
    .filter((o) => o.key.endsWith(".json"))
    .map((o) => ({
      id: o.key.slice(prefixe.length, -".json".length),
      taille: o.taille,
      modifieLe: o.modifieLe,
    }));
}
