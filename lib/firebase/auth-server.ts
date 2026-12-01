import { createHmac, timingSafeEqual } from "node:crypto";

import { readSessionCookie } from "@/lib/server/session-cookie";

/**
 * CONNEXION COGNITIVE — Vérification serveur des requêtes (remplace
 * DÉFINITIVEMENT l'authentification Firebase).
 *
 * L'ancien système (inscription/connexion e-mail+mot de passe, OAuth
 * Google/GitHub, ID tokens RS256 Google) a été SUPPRIMÉ du projet.
 * La seule manière d'obtenir une session est désormais le DÉFI
 * COGNITIF (lib/connexion-cognitive) :
 *  1. Bearer : jeton d'accès `cog.` émis après un défi réussi
 *     (HMAC serveur, 1 h) ;
 *  2. Cookie `gen3ia_session` : même émetteur (provider « cognitif »).
 *
 * Les deux fonctions gardent leur signature d'origine : les 30 surfaces
 * API qui les consomment restent protégées à l'identique.
 */

/** Compatibilité d'objet avec l'ancien DecodedIdToken (consommateurs inchangés). */
export interface DecodedIdTokenCompat {
  uid: string;
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  firebase: { identities: Record<string, unknown>; sign_in_provider: string };
  [key: string]: unknown;
}

/* --------------------------- Jetons cognitifs --------------------------- */

const PREFIXE_JETON = "cog.";
const DUREE_JETON_S = 3600; // 1 h — le défi cognitif se rejoue bien plus souvent qu'un mot de passe.

function cleJeton(): Buffer {
  // Même dérivation que le cookie de session (une seule source de vérité).
  const explicite = process.env.SESSION_SECRET?.trim();
  if (explicite) {
    return createHmac("sha256", `gen3ia-session-secret|${explicite}`).update("jeton-cognitif").digest();
  }
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n") ?? "";
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL ?? "";
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "demo-gen3ia";
  return createHmac("sha256", `${projectId}|${clientEmail}|${privateKey}`).update("jeton-cognitif").digest();
}

/** Émet un jeton d'accès cognitif (après défi réussi uniquement). */
export function emettreJetonCognitif(uid: string, etiquete: string): { jeton: string; exp: number } {
  const exp = Math.floor(Date.now() / 1000) + DUREE_JETON_S;
  const corps = Buffer.from(
    JSON.stringify({ uid, sub: uid, email: null, name: etiquete, provider: "cognitif", exp }),
  ).toString("base64url");
  const signature = createHmac("sha256", cleJeton()).update(corps).digest("base64url");
  return { jeton: `${PREFIXE_JETON}${corps}.${signature}`, exp };
}

function verifierJetonInterne(token: string): DecodedIdTokenCompat {
  if (!token.startsWith(PREFIXE_JETON)) throw new Error("Format de jeton inconnu (jetons Firebase supprimés du projet).");
  const [corps, signature] = token.slice(PREFIXE_JETON.length).split(".");
  if (!corps || !signature) throw new Error("Jeton malformé.");
  const attendu = createHmac("sha256", cleJeton()).update(corps).digest("base64url");
  const fourni = Buffer.from(signature, "base64url");
  const valide = Buffer.from(attendu, "base64url");
  if (fourni.length !== valide.length || !timingSafeEqual(fourni, valide)) throw new Error("Signature de jeton invalide.");
  const payload = JSON.parse(Buffer.from(corps, "base64url").toString("utf8")) as { uid: string; sub: string; email: string | null; name: string | null; provider: string; exp: number };
  if (payload.exp <= Math.floor(Date.now() / 1000)) throw new Error("Jeton expiré.");
  return {
    uid: payload.uid,
    sub: payload.sub,
    email: payload.email ?? undefined,
    name: payload.name ?? undefined,
    firebase: { identities: {}, sign_in_provider: payload.provider },
  };
}

/**
 * Vérifie un jeton Bearer — DÉSORMAIS COGNITIF UNIQUEMENT.
 * (Signature inchangée : anciens appelants non modifiés.)
 */
export async function verifyFirebaseToken(authorizationHeader: string | null): Promise<DecodedIdTokenCompat> {
  if (!authorizationHeader) throw new Error("Missing authorization header.");
  if (!authorizationHeader.startsWith("Bearer ")) throw new Error("Invalid authorization scheme.");
  const token = authorizationHeader.slice(7).trim();
  if (!token) throw new Error("Missing authorization token.");
  return verifierJetonInterne(token);
}

/* --------------------------- Porte d'entrée des routes --------------------------- */

/**
 * Authentification de requête par Bearer cognitif OU cookie de session
 * signé. (Signature inchangée : 30 surfaces API protégées à l'identique.)
 */
export async function verifyFirebaseAuth(
  request: Request | { headers: { get(name: string): string | null } },
): Promise<DecodedIdTokenCompat> {
  const authorization = request.headers.get("authorization");
  if (authorization && authorization.toLowerCase().startsWith("bearer ")) {
    try {
      return await verifyFirebaseToken(authorization);
    } catch {
      // Jeton absent/invalide : on tente le cookie avant d'échouer.
    }
  }

  const session = readSessionCookie(request.headers.get("cookie"));
  if (session) {
    return {
      uid: session.uid,
      sub: session.uid,
      email: session.email ?? undefined,
      name: session.name ?? undefined,
      picture: session.picture ?? undefined,
      firebase: { identities: {}, sign_in_provider: session.provider },
    } as DecodedIdTokenCompat;
  }

  throw new Error("Missing authorization header.");
}
