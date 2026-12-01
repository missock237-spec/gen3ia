import { NextRequest, NextResponse } from "next/server";

import { ensureIdentity, publicIdentity } from "@/lib/identity/service";
import { getWallet } from "@/lib/billing/wallet";
import { clearSessionCookieHeader, readSessionCookie } from "@/lib/server/session-cookie";
import { logger } from "@/lib/observability/logger";

/**
 * SONDE DE SESSION — CONNEXION COGNITIVE.
 *
 * GET    : répond à partir du cookie de session signé `gen3ia_session`,
 *          posé par POST /api/connexion/valider après un défi réussi
 *          (provider « cognitif »). Chaque étape de provisioning est
 *          isolée : une panne de la base d'identités ou du wallet NE DOIT
 *          PAS invalider une session par ailleurs valide (bug historique :
 *          "database was deleted" rendait la connexion impossible pour
 *          TOUS les utilisateurs). En mode dégradé, la session est établie,
 *          l'identité/wallet seront provisionnés à la prochaine opportunité.
 * DELETE : efface le cookie (déconnexion).
 *
 * L'ancien POST (vérification d'un ID token Firebase) a été SUPPRIMÉ avec
 * le reste du système d'authentification classique — la session ne se pose
 * plus que par le défi cognitif (lib/connexion-cognitive).
 */

interface SessionWallet {
  currency: string;
  balanceMinor: number;
  availableMinor: number;
  reservedMinor: number;
  welcomeGranted: boolean;
}

interface SessionResponseBody {
  authenticated: boolean;
  /** true : session valide mais provisioning indisponible (mode dégradé). */
  degraded?: boolean;
  user: {
    uid: string;
    email: string | null;
    name: string | null;
    picture: string | null;
    /** Thème persisté dans l'identité R2 (contrat lot 108-c) — champ additionnel. */
    theme?: string;
  };
  /** null uniquement en mode dégradé : le wallet se recharge plus tard. */
  wallet: SessionWallet | null;
}

/**
 * Provisionne identité (base R2) + wallet. Chaque étape est isolée : une panne
 * de la base d'identités ou du wallet NE DOIT PAS invalider une session par
 * ailleurs valide. En mode dégradé la session est établie, l'identité/wallet
 * seront provisionnés à la prochaine opportunité.
 */
async function provisionnerUtilisateur(token: {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  provider?: string;
}): Promise<{ wallet: SessionWallet | null; degraded: boolean; theme?: string }> {
  let degraded = false;
  let wallet: SessionWallet | null = null;
  let theme: string | undefined;

  try {
    const identity = await ensureIdentity({
      uid: token.uid,
      email: token.email ?? null,
      displayName: token.name ?? null,
      photoURL: token.picture ?? null,
      provider: token.provider || "cognitif",
    });
    theme = publicIdentity(identity).theme;
  } catch (error) {
    degraded = true;
    logger.warn({ err: error, uid: token.uid }, "auth.session.identity_provision_failed_degraded");
  }

  try {
    const snap = await getWallet(token.uid);
    wallet = {
      currency: snap.currency,
      balanceMinor: snap.balanceMinor,
      availableMinor: snap.availableMinor,
      reservedMinor: snap.reservedMinor,
      welcomeGranted: snap.welcomeGranted,
    };
  } catch (error) {
    degraded = true;
    logger.warn({ err: error, uid: token.uid }, "auth.session.wallet_provision_failed_degraded");
  }

  return { wallet, degraded, theme };
}

export async function GET(request: NextRequest) {
  const session = readSessionCookie(request.headers.get("cookie"));
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  const { wallet, degraded, theme } = await provisionnerUtilisateur({
    uid: session.uid,
    email: session.email ?? undefined,
    name: session.name ?? undefined,
    picture: session.picture ?? undefined,
    provider: session.provider,
  });

  const body: SessionResponseBody = {
    authenticated: true,
    ...(degraded ? { degraded: true } : {}),
    user: {
      uid: session.uid,
      email: session.email,
      name: session.name,
      picture: session.picture,
      ...(theme ? { theme } : {}),
    },
    wallet,
  };
  return NextResponse.json(body);
}

export async function DELETE() {
  return new NextResponse(null, {
    status: 204,
    headers: { "Set-Cookie": clearSessionCookieHeader() },
  });
}
