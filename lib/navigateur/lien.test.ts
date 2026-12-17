import { describe, expect, it } from "vitest";

import { CHEMIN_NAVIGATEUR, estLienExterne, urlNavigateur } from "./lien";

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
});
