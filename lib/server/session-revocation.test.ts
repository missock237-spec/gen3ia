/* ------------------------------------------------------------------ */
/* TESTS RÉVOCATION DE SESSION (session 13 — remédiation H4) :          */
/*   • fail-closed : production SANS SESSION_SECRET → refus de signer ;  */
/*   • iat est toujours présent dans les cookies émis ;                  */
/*   • le registre invalide les cookies émis avant la révocation ;       */
/*   • fail-open sur panne Firestore (l'HMAC reste la 1re barrière).     */
/* ------------------------------------------------------------------ */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const firestore = vi.hoisted(() => {
  const docs = new Map<string, { minIat: number }>();
  const etat = { panne: false };
  return {
    etat,
    docs,
    collection: (nom: string) => ({
      doc: (id: string) => ({
        get: async () => {
          if (etat.panne) throw new Error("Firestore down");
          return {
            exists: docs.has(id),
            data: () => (docs.has(id) ? docs.get(id) : undefined),
          };
        },
        set: async (donnees: { minIat: number }) => {
          if (etat.panne) throw new Error("Firestore down");
          docs.set(id, { minIat: Number(donnees.minIat ?? 0) });
        },
      }),
    }),
  };
});

vi.mock("@/lib/firebase/admin", () => ({
  adminDb: { collection: (nom: string) => firestore.collection(nom) },
}));

import { signSessionPayload, verifySessionCookie } from "./session-cookie";
import { revoquerSessionsAvant, sessionRevoquee } from "./session-revocation";

describe("session — remédiation H4 (fail-closed + révocation)", () => {
  beforeEach(() => {
    delete process.env.SESSION_SECRET;
    vi.stubEnv("NODE_ENV", "production");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllEnvs;
    delete process.env.SESSION_SECRET;
  });

  it("PRODUCTION sans SESSION_SECRET : la signature REFUSE (fabrication impossible)", () => {
    expect(() => signSessionPayload({ uid: "u1", email: null, name: null, picture: null, provider: "r2" }))
      .toThrow(/SESSION_SECRET/);
  });

  it("PRODUCTION avec SESSION_SECRET : cookie signé, iat présent, vérification OK", () => {
    vi.stubEnv("SESSION_SECRET", "x".repeat(48));
    const cookie = signSessionPayload({ uid: "u1", email: null, name: null, picture: null, provider: "r2" });
    const payload = verifySessionCookie(cookie);
    expect(payload?.uid).toBe("u1");
    expect(typeof payload?.iat).toBe("number");
    expect((payload?.iat ?? 0)).toBeGreaterThan(0);
  });

  it("le registre invalide les cookies émis AVANT la révocation (logout réel)", async () => {
    vi.stubEnv("SESSION_SECRET", "y".repeat(48));
    const avant = Math.floor(Date.now() / 1000) - 3_600; // cookie émis il y a 1 h
    const cookie = signSessionPayload({ uid: "v1", email: null, name: null, picture: null, provider: "r2", iat: avant });
    expect(verifySessionCookie(cookie)?.uid).toBe("v1");
    expect(await sessionRevoquee("v1", avant)).toBe(false); // rien de révoqué
    const maintenant = Math.floor(Date.now() / 1000);
    await revoquerSessionsAvant("v1", maintenant); // logout / vol suspecté
    expect(await sessionRevoquee("v1", avant)).toBe(true); // cookie préexistant : mort
    expect(await sessionRevoquee("v1", maintenant + 10)).toBe(false); // reconnexion : vivante
  });

  it("fail-open : panne Firestore → la session reste valable (1re barrière = HMAC)", async () => {
    vi.stubEnv("SESSION_SECRET", "z".repeat(48));
    firestore.etat.panne = true;
    try {
      expect(await sessionRevoquee("panne-1", 1234)).toBe(false);
    } finally {
      firestore.etat.panne = false;
    }
  });

  it("cookies historiques sans iat : hors registre, non révoqués (rétrocompatibilité)", async () => {
    expect(await sessionRevoquee("ancien-1", undefined)).toBe(false);
  });
});
