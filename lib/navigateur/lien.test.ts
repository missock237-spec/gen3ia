import { describe, expect, it } from "vitest";

import { CHEMIN_NAVIGATEUR, estLienExterne, extraireUrlsMessage, urlNavigateur } from "./lien";

describe("lien navigateur", () => {
  it("identifie les liens externes http(s) uniquement", () => {
    expect(estLienExterne("https://example.com")).toBe(true);
    expect(estLienExterne("http://example.com/page")).toBe(true);
    expect(estLienExterne("HTTPS://EXAMPLE.COM")).toBe(true);
    expect(estLienExterne("  https://example.com  ")).toBe(true);
    expect(estLienExterne("/api/media/abc")).toBe(false);
    expect(estLienExterne("/billing")).toBe(false);
    expect(estLienExterne("ftp://example.com")).toBe(false);
    expect(estLienExterne("javascript:alert(1)")).toBe(false);
    expect(estLienExterne("")).toBe(false);
  });

  it("réécrit les liens externes vers le navigateur intégré", () => {
    const reel = urlNavigateur("https://example.com/article?x=1&y=2");
    expect(reel.startsWith(`${CHEMIN_NAVIGATEUR}?url=`)).toBe(true);
    const cible = new URL(reel, "https://gen3ia.online");
    expect(cible.pathname).toBe(CHEMIN_NAVIGATEUR);
    expect(cible.searchParams.get("url")).toBe("https://example.com/article?x=1&y=2");
  });

  it("laisse les chemins internes inchangés", () => {
    expect(urlNavigateur("/api/media/abc")).toBe("/api/media/abc");
    expect(urlNavigateur("/billing")).toBe("/billing");
  });

  it("encodage aller-retour fidèle (caractères spéciaux)", () => {
    const original = "https://fr.wikipedia.org/wiki/IA_générative#Histoire_(2026)";
    const reel = urlNavigateur(original);
    const cible = new URL(reel, "https://gen3ia.online");
    expect(cible.searchParams.get("url")).toBe(original);
  });

  it("extrait les URLs d'un message utilisateur (one-clic navigateur)", () => {
    expect(extraireUrlsMessage("regarde https://example.com/article et dis-moi")).toEqual([
      "https://example.com/article",
    ]);
    // Ponctuation finale détachée (parenthèse, point, guillemet).
    expect(extraireUrlsMessage("c'est ici (https://example.com/a).")).toEqual(["https://example.com/a"]);
    // Déduplication.
    expect(extraireUrlsMessage("https://a.test https://a.test")).toEqual(["https://a.test"]);
    // Plafond à 2 URLs (budget identique à web-context).
    expect(
      extraireUrlsMessage("https://a.test https://b.test https://c.test"),
    ).toEqual(["https://a.test", "https://b.test"]);
    // Pas de faux positifs : rien de collé, rien de trop court.
    expect(extraireUrlsMessage("aucun lien ici")).toEqual([]);
    expect(extraireUrlsMessage("http://a.b")).toEqual([]);
    expect(extraireUrlsMessage("")).toEqual([]);
    // Le chemins internes ne sont PAS des liens externes.
    expect(extraireUrlsMessage("voir /api/media/abc")).toEqual([]);
  });
});
