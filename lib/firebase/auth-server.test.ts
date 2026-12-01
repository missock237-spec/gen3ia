import { describe, expect, it } from "vitest";

/**
 * CONNEXION COGNITIVE — tests de l'émetteur/vérificateur de jetons.
 * L'ancienne vérification JWT RS256 Firebase (certificats Google) a été
 * SUPPRIMÉE du projet : ces tests verrouillent le nouveau jeton `cog.`
 * (HMAC serveur, 1 h) émis après un défi réussi.
 */

import { emettreJetonCognitif, verifyFirebaseAuth, verifyFirebaseToken } from "./auth-server";

function requeteAvecCookie(cookie: string | null): { headers: { get(name: string): string | null } } {
  return { headers: { get: (name: string) => (name === "cookie" ? cookie : null) } };
}

describe("jeton cognitif — émission et vérification", () => {
  it("jeton émis → vérifié : identité et provider corrects", async () => {
    const { jeton, exp } = emettreJetonCognitif("cog-abc123", "poste-perso");
    expect(jeton).toMatch(/^cog\./);
    expect(exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    const decode = await verifyFirebaseToken(`Bearer ${jeton}`);
    expect(decode.uid).toBe("cog-abc123");
    expect(decode.name).toBe("poste-perso");
    expect(decode.firebase.sign_in_provider).toBe("cognitif");
  });

  it("rejette les entrées invalides (schéma, jeton Firebase, signature modifiée)", async () => {
    await expect(verifyFirebaseToken(null)).rejects.toThrow("Missing authorization header");
    await expect(verifyFirebaseToken("Basic abc")).rejects.toThrow("Invalid authorization scheme");
    await expect(verifyFirebaseToken("Bearer ")).rejects.toThrow("Missing authorization token");
    // Un ID token Firebase (3 segments, pas de préfixe cog.) est refusé :
    // l'ancien système n'existe plus.
    await expect(verifyFirebaseToken("Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln")).rejects.toThrow("jetons Firebase supprimés");
    const { jeton } = emettreJetonCognitif("cog-sig", "x");
    const falsifie = jeton.slice(0, -4) + (jeton.slice(-4) === "AAAA" ? "BBBB" : "AAAA");
    await expect(verifyFirebaseToken(`Bearer ${falsifie}`)).rejects.toThrow("Signature de jeton invalide");
  });

  it("jeton expiré → refus honnête", async () => {
    const original = Date.now;
    Date.now = () => 1_000_000; // époque figée → exp dans le passé relatif
    try {
      const { jeton } = emettreJetonCognitif("cog-old", "x");
      Date.now = () => 1_000_000 + 3700_000; // +1h02 → expiré
      await expect(verifyFirebaseToken(`Bearer ${jeton}`)).rejects.toThrow("expiré");
    } finally {
      Date.now = original;
    }
  });
});

describe("porte verifyFirebaseAuth — Bearer cognitif ou cookie de session", () => {
  it("cookie de session provider cognitif → identité rendue (fallback opérationnel)", async () => {
    const { signSessionPayload } = await import("@/lib/server/session-cookie");
    const cookie = `gen3ia_session=${signSessionPayload({ uid: "cog-cookie", email: null, name: "session", picture: null, provider: "cognitif" })}`;
    const identite = await verifyFirebaseAuth(requeteAvecCookie(cookie));
    expect(identite.uid).toBe("cog-cookie");
    expect(identite.firebase.sign_in_provider).toBe("cognitif");
  });

  it("ni Bearer ni cookie → refus", async () => {
    await expect(verifyFirebaseAuth(requeteAvecCookie(null))).rejects.toThrow("Missing authorization header");
  });
});
