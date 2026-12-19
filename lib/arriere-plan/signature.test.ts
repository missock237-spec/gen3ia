/* ------------------------------------------------------------------ */
/* TESTS SIGNATURE ARRIÈRE-PLAN — HMAC, fenêtre temporelle, anti-rejeu, */
/* identifiants. Chaque refus est vérifié avec sa raison exacte.        */
/* ------------------------------------------------------------------ */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  CacheNonces,
  estIdentifiantTache,
  hasherIdempotence,
  signerPayload,
  verifierEnveloppe,
} from "./signature";

const SECRET = "secret-partage-tres-long-minimum-32-caracteres";
const MAINTENANT = 1_734_000_000_000;

describe("signature — enveloppe app ⇄ ouvrier VPS", () => {
  it("round-trip : une enveloppe signée est vérifiée et restitue le payload", () => {
    const enveloppe = signerPayload({ action: "soumettre", question: "bonjour" }, SECRET, {
      maintenant: MAINTENANT,
    });
    const resultat = verifierEnveloppe(enveloppe, SECRET, { maintenant: MAINTENANT });
    expect(resultat.ok).toBe(true);
    if (resultat.ok) {
      expect(resultat.payload.action).toBe("soumettre");
      expect(resultat.payload.question).toBe("bonjour");
    }
  });

  it("un corps altéré est refusé (signature invalide)", () => {
    const enveloppe = signerPayload({ action: "soumettre", question: "bonjour" }, SECRET, {
      maintenant: MAINTENANT,
    });
    const falsifie = { ...enveloppe, corps: enveloppe.corps.slice(0, -2) + "AA" };
    const resultat = verifierEnveloppe(falsifie, SECRET, { maintenant: MAINTENANT });
    expect(resultat).toMatchObject({ ok: false, raison: "signature_invalide" });
  });

  it("un secret différent est refusé", () => {
    const enveloppe = signerPayload({ action: "lire" }, SECRET, { maintenant: MAINTENANT });
    const resultat = verifierEnveloppe(enveloppe, "autre-secret-tres-long-minimum-32-chars", {
      maintenant: MAINTENANT,
    });
    expect(resultat).toMatchObject({ ok: false, raison: "signature_invalide" });
  });

  it("une enveloppe hors fenêtre temporelle est refusée (anti-rejeu)", () => {
    const enveloppe = signerPayload({ action: "lire" }, SECRET, { maintenant: MAINTENANT });
    const resultat = verifierEnveloppe(enveloppe, SECRET, {
      maintenant: MAINTENANT + 6 * 60_000,
    });
    expect(resultat).toMatchObject({ ok: false, raison: "fenetre_temporelle" });
  });

  it("une enveloppe REJOUÉE (même nonce, même fenêtre) est refusée", () => {
    const nonces = new CacheNonces();
    const enveloppe = signerPayload({ action: "soumettre" }, SECRET, {
      maintenant: MAINTENANT,
    });
    const premier = verifierEnveloppe(enveloppe, SECRET, { maintenant: MAINTENANT, nonces });
    expect(premier.ok).toBe(true);
    const rejouee = verifierEnveloppe(enveloppe, SECRET, { maintenant: MAINTENANT + 1_000, nonces });
    expect(rejouee).toMatchObject({ ok: false, raison: "rejeu" });
  });

  it("un corps qui n'est pas du JSON est refusé (signature pourtant valide)", () => {
    // On fabrique une enveloppe SIGNÉE proprement dont le corps est du
    // non-JSON : le refus doit venir du parse, pas de la signature.
    const corps = Buffer.from("pas du json", "utf8").toString("base64url");
    const horodatage = MAINTENANT;
    const nonce = "nonce-corps-non-json";
    const hmac = createHmac("sha256", SECRET);
    hmac.update(corps);
    hmac.update(String(horodatage));
    hmac.update(nonce);
    const bricole = { corps, horodatage, nonce, signature: hmac.digest("base64url") };
    const resultat = verifierEnveloppe(bricole, SECRET, { maintenant: MAINTENANT });
    expect(resultat).toMatchObject({ ok: false, raison: "corps" });
  });

  it("signerPayload refuse un payload trop volumineux (plafond de taille)", () => {
    const gros = { data: "x".repeat(80_000) };
    expect(() => signerPayload(gros, SECRET, { maintenant: MAINTENANT })).toThrow(/trop volumineux/);
  });

  it("signerPayload refuse un secret trop court", () => {
    expect(() => signerPayload({ a: 1 }, "court", { maintenant: MAINTENANT })).toThrow(/Secret/);
  });

  it("structure manquante / type impropre : refus sans exception", () => {
    expect(verifierEnveloppe(null, SECRET, { maintenant: MAINTENANT })).toMatchObject({ ok: false });
    expect(verifierEnveloppe("chaîne", SECRET, { maintenant: MAINTENANT })).toMatchObject({ ok: false });
    expect(verifierEnveloppe({}, SECRET, { maintenant: MAINTENANT })).toMatchObject({ ok: false });
  });
});

describe("signature — identifiants et empreintes", () => {
  it("estIdentifiantTache : UUID v4 seul accepté — injection de chemin refusée", () => {
    const uuid = "9f1c7f9e-0b3c-4a2d-8c1f-2e5d6b7a8f90";
    expect(estIdentifiantTache(uuid)).toBe(true);
    expect(estIdentifiantTache("../../etc/passwd")).toBe(false);
    expect(estIdentifiantTache("../tache")).toBe(false);
    expect(estIdentifiantTache("")).toBe(false);
    expect(estIdentifiantTache(123)).toBe(false);
    // Un UUID v4 falsifié par un segment hors bornes est refusé.
    expect(estIdentifiantTache("9f1c7f9e-0b3c-4a2d-8c1f-2e5d6b7a8f9g")).toBe(false);
  });

  it("hasherIdempotence : déterministe, sensible à la clé, jamais la clé brute", () => {
    const h1 = hasherIdempotence("conversation:123:2026-12-20");
    expect(h1).toBe(hasherIdempotence("conversation:123:2026-12-20"));
    expect(h1).not.toBe(hasherIdempotence("conversation:124:2026-12-20"));
    expect(h1).not.toContain("conversation");
    expect(h1).toHaveLength(32);
  });
});
