import { describe, expect, it } from "vitest";
import { lirePage, htmlVersTexte, titreDeHtml } from "./client-web";
import { rechercherSurLeWeb, parseResultatsDuckDuckGo } from "./recherche-web";
import { analyserSite } from "./analyse-site";
import { evaluerSource, croiserSources, purifierUrl } from "./verification-sources";

/** Garde SSRF injectable : même sémantique locale (HTTP(S), pas d'identifiants,
 * pas de localhost / IP privée) SANS résolution DNS — pour des tests hors-ligne. */
const gardeLocal = async (valeur: string): Promise<URL> => {
  const u = new URL(valeur);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Only HTTP(S) URLs are allowed.");
  if (["localhost", "127.0.0.1", "10.0.0.1", "169.254.169.254"].includes(u.hostname)) throw new Error("Access to private/local hosts is blocked.");
  return u;
};

function fetcherFactice(pages: Record<string, { statut?: number; corps: string; enTetes?: Record<string, string> }>) {
  return (async (entree: RequestInfo | URL): Promise<Response> => {
    const cle = entree.toString();
    const page = pages[cle];
    if (!page) return new Response("introuvable", { status: 404 });
    const enTetes = new Headers({ "content-type": "text/html", ...(page.enTetes ?? {}) });
    if (page.statut === undefined || page.statut === 200) {
      return new Response(page.corps, { status: page.statut ?? 200, headers: enTetes });
    }
    return new Response(page.corps, { status: page.statut, headers: enTetes });
  }) as typeof fetch;
}

describe("client web gen3 (SSRF, robots.txt, cache, limites)", () => {
  it("lit une page, débalise le HTML et extrait le titre", async () => {
    const fetcher = fetcherFactice({
      "https://exemple.test/article": { corps: "<html><head><title>Guide des outils gen3</title></head><body><script>alert(1)</script><p>Bonjour &amp; bienvenue.</p></body></html>", enTetes: { "content-length": "120" } },
      "https://exemple.test/robots.txt": { corps: "User-agent: *\nDisallow: /admin\n" },
    });
    const { page, raison } = await lirePage("https://exemple.test/article", { gardeUrl: gardeLocal, fetcher });
    expect(raison).toBeUndefined();
    expect(page!.titre).toBe("Guide des outils gen3");
    expect(page!.texte).toContain("Bonjour & bienvenue");
    expect(page!.texte).not.toContain("alert(1)");
  });

  it("RESPECTE robots.txt (Disallow honoré, motif explicite, aucune requête sur la page)", async () => {
    let pageDemandee = false;
    const fetcher = (async (e: RequestInfo | URL) => {
      if (e.toString().includes("/admin")) pageDemandee = true;
      return new Response(e.toString().includes("robots") ? "User-agent: *\nDisallow: /admin\n" : "secret", { status: 200 });
    }) as typeof fetch;
    const { page, raison } = await lirePage("https://site.test/admin/panneau", { gardeUrl: gardeLocal, fetcher });
    expect(page).toBeNull();
    expect(raison).toContain("robots.txt");
    expect(pageDemandee).toBe(false); // la page interdite n'a JAMAIS été demandée
  });

  it("refuse les cibles privées AVANT toute requête (garde SSRF)", async () => {
    let requetes = 0;
    const fetcher = (async () => { requetes += 1; return new Response("x", { status: 200 }); }) as typeof fetch;
    const { page, raison } = await lirePage("http://169.254.169.254/metadata", { gardeUrl: gardeLocal, fetcher });
    expect(page).toBeNull();
    expect(raison).toContain("SSRF");
    expect(requetes).toBe(0); // zéro octet envoyé vers la cible interdite
  });

  it("sert depuis le CACHE à la seconde lecture (politesse serveur)", async () => {
    let appels = 0;
    const fetcher = (async (e: RequestInfo | URL) => {
      appels += 1;
      return new Response(e.toString().includes("robots") ? "" : "<title>cache</title>contenu", { status: 200 });
    }) as typeof fetch;
    const premiere = await lirePage("https://cache.test/page", { gardeUrl: gardeLocal, fetcher });
    const seconde = await lirePage("https://cache.test/page", { gardeUrl: gardeLocal, fetcher });
    expect(premiere.page!.depuisCache).toBe(false);
    expect(seconde.page!.depuisCache).toBe(true);
    expect(appels).toBe(2); // page + robots une seule fois chacun
  });

  it("les échecs sont MOTIVÉS (404, trop volumineux)", async () => {
    const fetcher = fetcherFactice({
      "https://erreurs.test/404": { statut: 404, corps: "" },
      "https://erreurs.test/gros": { corps: "x".repeat(10), enTetes: { "content-length": "9000000" } },
    });
    const a = await lirePage("https://erreurs.test/404", { gardeUrl: gardeLocal, fetcher });
    expect(a.raison).toContain("404");
    const b = await lirePage("https://erreurs.test/gros", { gardeUrl: gardeLocal, fetcher });
    expect(b.raison).toContain("volumineuse");
  });

  it("débalisage HTML : entités décodées, script/style retirés", () => {
    expect(htmlVersTexte("<style>p{}</style><p>A &lt;B&gt; &amp; C&#39;s</p>")).toBe("A <B> & C's");
    expect(titreDeHtml("<title>T&amp;T</title>")).toBe("T&T");
  });
});

const FIXTURE_DDG = `
<div class="result">
  <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fowasp.org%2Fcheatsheet">Fiche sécurité OWASP</a>
  <a class="result__snippet" href="#">Référence de sécurité reconnue</a>
</div>
<div class="result">
  <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fowasp.org%2Fautre">Autre page OWASP</a>
  <a class="result__snippet" href="#">Même domaine</a>
</div>
<div class="result">
  <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fblog.inconnu.test%2Fnote">Note obscure</a>
  <a class="result__snippet" href="#">Domaine non catalogué</a>
</div>
<div class="result">
  <a class="result__a" href="//duckduckgo.com/l/?uddg=http%3A%2F%2F127.0.0.1%2Fprive">Cible privée</a>
  <a class="result__snippet" href="#">Ne doit JAMAIS sortir</a>
</div>`;

describe("recherche web gen3 (parsage, dédup, SSRF, fiabilité)", () => {
  it("parse les résultats DuckDuckGo et décode les URLs encapsulées", () => {
    const resultats = parseResultatsDuckDuckGo(FIXTURE_DDG);
    expect(resultats).toHaveLength(4);
    expect(resultats[0]!.url).toBe("https://owasp.org/cheatsheet");
    expect(resultats[0]!.titre).toBe("Fiche sécurité OWASP");
    expect(resultats[2]!.resume).toBe("Domaine non catalogué");
  });

  it("recherche : dédup par domaine, cible privée ÉCARTÉE, fiabilité calculée, rangée", async () => {
    const fetcher = fetcherFactice({ "https://html.duckduckgo.com/html/?q=outils%20s%C3%A9curit%C3%A9": { corps: FIXTURE_DDG } });
    const sortie = await rechercherSurLeWeb("outils sécurité", { fetcher, gardeUrl: gardeLocal, delaiMs: 2000 });
    expect(sortie.motifEchec).toBeUndefined();
    const urls = sortie.resultats.map((r) => r.url);
    expect(urls).toContain("https://owasp.org/cheatsheet");
    expect(urls.filter((u) => u.includes("owasp.org"))).toHaveLength(1); // dédup domaine
    expect(urls.join(" ")).not.toContain("127.0.0.1"); // SSRF écarté
    expect(sortie.resultats[0]!.fiabilite.score).toBeGreaterThanOrEqual(sortie.resultats[sortie.resultats.length - 1]!.fiabilite.score - 0.01);
    expect(sortie.resultats.find((r) => r.url.includes("owasp"))!.fiabilite.verdict).toBe("fiable");
  });

  it("échec réseau → liste vide MOTIVÉE (jamais de résultat fabriqué)", async () => {
    const fetcher = (async () => { throw new Error("délai dépassé"); }) as typeof fetch;
    const sortie = await rechercherSurLeWeb("anything", { fetcher, gardeUrl: gardeLocal });
    expect(sortie.resultats).toHaveLength(0);
    expect(sortie.motifEchec).toContain("indisponible");
  });

  it("requêtes hors bornes refusées honnêtement", async () => {
    expect((await rechercherSurLeWeb("a", { gardeUrl: gardeLocal })).motifEchec).toContain("trop courte");
    expect((await rechercherSurLeWeb("x".repeat(301), { gardeUrl: gardeLocal })).motifEchec).toContain("trop longue");
  });
});

describe("analyse de site gen3 (sécurité + UX vérifiables)", () => {
  const PAGE_BONNE = {
    url: "https://bon.test/",
    enTetes: {
      "content-security-policy": "default-src 'self'",
      "strict-transport-security": "max-age=31536000",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    },
    html: `<html lang="fr"><head><title>Documentation gen3 complète</title><meta name="viewport" content="width=device-width"><meta name="description" content="docs"></head>
      <body><img src="/logo.png" alt="Logo gen3"><form method="post"><input id="courriel" type="text"></form></body></html>`,
  };
  const PAGE_DEGRADÉE = {
    url: "http://mauvais.test/",
    enTetes: {},
    html: `<html><head><title>x</title></head><body><img src="http://cdn.mauvais.test/a.png"><img src="b.png"><form><input type="password"></form></body></html>`,
  };

  it("une page bien configurée obtient des scores élevés et des constats positifs", () => {
    const r = analyserSite(PAGE_BONNE);
    expect(r.scoreSecurite).toBeGreaterThanOrEqual(90);
    expect(r.scoreUx).toBeGreaterThanOrEqual(90);
    expect(r.constatsSecurite.join(" ")).toContain("✓ content-security-policy");
    expect(r.constatsSecurite.join(" ")).toContain("✓ aucun contenu mixte");
    expect(r.constatsUx.join(" ")).toContain("✓ langue déclarée");
  });

  it("une page dégradée est PINNÉE constat par constat (pas de note magique)", () => {
    const r = analyserSite(PAGE_DEGRADÉE);
    expect(r.scoreSecurite).toBeLessThan(40);
    expect(r.scoreUx).toBeLessThan(50);
    expect(r.constatsSecurite.join(" ")).toContain("CSP absente");
    expect(r.constatsSecurite.join(" ")).toContain("mot de passe sur HTTP");
    expect(r.constatsUx.join(" ")).toContain("sans attribut alt");
    expect(r.constatsUx.join(" ")).toContain("lang absente");
    expect(r.constatsUx.join(" ")).toContain("viewport absente");
  });
});

describe("vérification des sources gen3", () => {
  it("HTTPS + domaine réputé → fiable ; HTTP + IP brute → douteuse", () => {
    const fiable = evaluerSource({ url: "https://owasp.org/cheatsheet", date: new Date().toISOString() });
    expect(fiable.verdict).toBe("fiable");
    expect(fiable.motifs.join(" ")).toContain("réputé");
    const douteuse = evaluerSource({ url: "http://93.184.216.34/rumeur" });
    expect(douteuse.verdict).toBe("douteuse");
    expect(douteuse.motifs.join(" ")).toMatch(/HTTP non chiffré|IP brute/);
  });

  it("purifie les paramètres de suivi (utm_* supprimés, contenu conservé)", () => {
    const propre = purifierUrl("https://exemple.test/a?utm_source=x&id=7");
    expect(propre).toContain("id=7");
    expect(propre).not.toContain("utm_");
  });

  it("croisement : 2 domaines fiables → confirmé ; 1 seul → mono-source", () => {
    const confirme = croiserSources([{ url: "https://owasp.org/a" }, { url: "https://wikipedia.org/b" }]);
    expect(confirme.verdict).toBe("confirmé");
    const mono = croiserSources([{ url: "https://owasp.org/a" }, { url: "https://owasp.org/b" }]);
    expect(mono.verdict).toBe("mono-source");
    expect(mono.domaines).toBe(1);
  });

  it("URL malformée → douteuse avec motif (jamais de crash)", () => {
    expect(evaluerSource({ url: "pas-une-url" }).verdict).toBe("douteuse");
  });
});
