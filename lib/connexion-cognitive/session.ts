import "server-only";

/**
 * CONNEXION COGNITIVE — ÉMISSION DE SESSION (Phase 4).
 *
 * Après un défi RÉUSSI uniquement : cookie `gen3ia_session` signé
 * (provider « cognitif ») + jeton Bearer court (1 h). L'objet session
 * reste compatible avec toute la plateforme (requireUser, verifyFirebaseAuth).
 */

import { sessionCookieHeader, SESSION_MAX_AGE_SECONDS, type SessionPayload } from "@/lib/server/session-cookie";
import { emettreJetonCognitif } from "@/lib/firebase/auth-server";
import type { CompteCognitif } from "./defi";

export interface SessionCognitiveEmise {
  readonly cookieHeader: string;
  readonly jeton: string;
  readonly expJeton: number;
  readonly dureeSessionS: number;
}

/** Émet la session complète (cookie + jeton) pour un compte authentifié. */
export function emettreSession(compte: CompteCognitif): SessionCognitiveEmise {
  const payload: Omit<SessionPayload, "exp"> = {
    uid: compte.id,
    email: null, // plus d'e-mail : l'inscription classique n'existe plus
    name: compte.etiquete,
    picture: null,
    provider: "cognitif",
    mfa: false, // le défi cognitif EST le facteur de connaissance
  };
  const { jeton, exp } = emettreJetonCognitif(compte.id, compte.etiquete);
  return {
    cookieHeader: sessionCookieHeader(payload),
    jeton,
    expJeton: exp,
    dureeSessionS: SESSION_MAX_AGE_SECONDS,
  };
}
