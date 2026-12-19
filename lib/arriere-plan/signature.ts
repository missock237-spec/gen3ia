/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — SIGNATURE HMAC DES ENVELOPPES (app ⇄ ouvrier    */
/* VPS). Session 10.                                                   */
/*                                                                     */
/* Sécurité (mandat explicite : « sans failles de sécurité ») :        */
/*   • HMAC-SHA256 sur le corps sérialisé — comparaison en TEMPS        */
/*     CONSTANT (timingSafeEqual, longueurs égalisées) ;               */
/*   • fenêtre temporelle ±5 min — une enveloppe rejouée hors fenêtre  */
/*     est refusée ;                                                   */
/*   • NONCE à usage unique : toute enveloppe rejouée avec le même     */
/*     nonce (même dans la fenêtre) est refusée (cache TTL en mémoire) ;*/
/*   • plafond de taille du corps signé (l'ouvrier refuse 413 au-delà) ;*/
/*   • le secret ne provient QUE de l'environnement et n'est JAMAIS    */
/*     journalisé ni renvoyé dans une réponse.                         */
/* ------------------------------------------------------------------ */
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { FENETRE_SIGNATURE_MS } from "./types";

/** Longueur max d'un corps signé (caractères, JSON sérialisé). */
export const TAILLE_CORPS_SIGNE_MAX = 64_000;

/** Enveloppe signée : corps encodé + métadonnées d'intégrité. */
export interface EnveloppeSignee {
  /** JSON sérialisé du payload (base64url). */
  readonly corps: string;
  /** Époque ms de la création. */
  readonly horodatage: number;
  /** Identifiant unique de l'enveloppe (usage unique). */
  readonly nonce: string;
  /** HMAC-SHA256(corps|horodatage|nonce), base64url. */
  readonly signature: string;
}

/** Payload refusé avec la raison exacte (jamais le contenu). */
export type ResultatVerification =
  | { readonly ok: true; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly raison: string };

/** Cache de nonces (anti-rejeu) — en mémoire, purgé à chaque vérification. */
export class CacheNonces {
  private readonly entrees = new Map<string, number>();

  /** true si le nonce était INCONNU (consumé) ; false = rejeu.
   *  `expiration` : date de conservation ; `maintenant` : horloge du purge —
   *  DISSOCIÉS (une entrée ne purge jamais sa propre vérification). */
  consomme(nonce: string, expiration: number, maintenant: number): boolean {
    this.purge(maintenant);
    if (this.entrees.has(nonce)) return false;
    this.entrees.set(nonce, expiration);
    return true;
  }

  private purge(maintenant: number): void {
    for (const [nonce, expiration] of this.entrees) {
      if (expiration <= maintenant) this.entrees.delete(nonce);
    }
  }

  get taille(): number {
    return this.entrees.size;
  }
}

function encoderBase64url(donnees: Buffer): string {
  return donnees.toString("base64url");
}

function signatureDe(corps: string, horodatage: number, nonce: string, secret: string): string {
  const hmac = createHmac("sha256", secret);
  hmac.update(corps);
  hmac.update(String(horodatage));
  hmac.update(nonce);
  return hmac.digest("base64url");
}

function comparaisonConstante(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  // timingSafeEqual exige des longueurs égales : on compare des empreintes
  // de longueur fixe pour ne jamais fuiter la longueur par le rejet précoce.
  const empreinteA = createHash("sha256").update(ba).digest();
  const empreinteB = createHash("sha256").update(bb).digest();
  return timingSafeEqual(empreinteA, empreinteB) && ba.equals(bb);
}

/** Signe un payload (objet JSON-able). Lève si le corps dépasse le plafond. */
export function signerPayload(
  payload: Record<string, unknown>,
  secret: string,
  options: { maintenant?: number; nonce?: string } = {},
): EnveloppeSignee {
  if (!secret || secret.length < 16) {
    throw new Error("Secret d'arrière-plan absent ou trop court (≥ 16 caractères requis).");
  }
  const corps = encoderBase64url(Buffer.from(JSON.stringify(payload), "utf8"));
  if (corps.length > TAILLE_CORPS_SIGNE_MAX) {
    throw new Error("Payload trop volumineux pour une enveloppe signée.");
  }
  const horodatage = options.maintenant ?? Date.now();
  const nonce = options.nonce ?? randomUUID();
  return { corps, horodatage, nonce, signature: signatureDe(corps, horodatage, nonce, secret) };
}

/** Vérifie une enveloppe : structure, taille, fenêtre, HMAC, anti-rejeu. */
export function verifierEnveloppe(
  enveloppe: unknown,
  secret: string,
  options: { maintenant?: number; nonces?: CacheNonces; fenetreMs?: number } = {},
): ResultatVerification {
  if (!secret || secret.length < 16) return { ok: false, raison: "secret_absent" };
  if (typeof enveloppe !== "object" || enveloppe === null) return { ok: false, raison: "structure" };
  const e = enveloppe as Record<string, unknown>;
  const corps = e.corps;
  const horodatage = e.horodatage;
  const nonce = e.nonce;
  const signature = e.signature;
  if (typeof corps !== "string" || corps.length === 0 || corps.length > TAILLE_CORPS_SIGNE_MAX) {
    return { ok: false, raison: "corps" };
  }
  if (typeof horodatage !== "number" || !Number.isFinite(horodatage) || horodatage <= 0) {
    return { ok: false, raison: "horodatage" };
  }
  if (typeof nonce !== "string" || nonce.length === 0 || nonce.length > 128) {
    return { ok: false, raison: "nonce" };
  }
  if (typeof signature !== "string" || signature.length === 0) {
    return { ok: false, raison: "signature" };
  }
  const maintenant = options.maintenant ?? Date.now();
  const fenetre = options.fenetreMs ?? FENETRE_SIGNATURE_MS;
  if (Math.abs(maintenant - horodatage) > fenetre) {
    return { ok: false, raison: "fenetre_temporelle" };
  }
  const attendue = signatureDe(corps, horodatage, nonce, secret);
  if (!comparaisonConstante(signature, attendue)) {
    return { ok: false, raison: "signature_invalide" };
  }
  let decode: string;
  try {
    decode = Buffer.from(corps, "base64url").toString("utf8");
  } catch {
    return { ok: false, raison: "corps" };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(decode);
  } catch {
    return { ok: false, raison: "corps" };
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return { ok: false, raison: "structure" };
  }
  const cache = options.nonces;
  if (cache && !cache.consomme(nonce, maintenant + fenetre, maintenant)) {
    return { ok: false, raison: "rejeu" };
  }
  return { ok: true, payload: payload as Record<string, unknown> };
}

/** Empreinte sha256 (tronquée) d'une clé d'idempotence fournie par le client
 *  — la clé brute n'est JAMAIS stockée (elle peut contenir du contenu libre). */
export function hasherIdempotence(cle: string): string {
  return createHash("sha256").update(cle, "utf8").digest("hex").slice(0, 32);
}

/** UUID v4 strict — tout identifiant hors de ce format est refusé avant
 *  toute utilisation (aucun chemin de fichier n'en est dérivé, mais la
 *  validation reste le premier rempart contre les injections d'identifiant). */
export function estIdentifiantTache(valeur: unknown): valeur is string {
  return (
    typeof valeur === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(valeur)
  );
}

/** Lit le secret partagé app ⇄ ouvrier depuis l'environnement (jamais
 *  journalisé, jamais renvoyé). null si absent : le repli VPS est alors
 *  honnêtement déclaré indisponible (mode appareil seul). */
export function secretArrierePlan(): string | null {
  const brut = process.env.GEN3_ARRIERE_PLAN_SECRET?.trim() ?? "";
  return brut.length >= 16 ? brut : null;
}
