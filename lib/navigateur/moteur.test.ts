import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import {
  ErreurNavigateur,
  extraireLiensPage,
  visiterUrl,
} from "./moteur";

/* ------------------------------------------------------------------ */
/* MOTEUR NAVIGATEUR — banc de test sur RÉSEAU RÉEL local               */
/* ------------------------------------------------------------------ */
/* Un serveur HTTP réel (node:http) écoute sur le loopback et sert des   */
/* pages de test ; visiterUrl est appelé avec autoriserLocalhost:true    */
/* (réservé aux tests) pour que la garde SSRF laisse passer le loopback. */
/* Les refus SSRF sont testés séparément SANS autoriserLocalhost : la    */
/* garde réelle (assertPublicHttpUrl) s'applique.                        */

const PAGE_HTML = `<!doctype html>
<html lang="fr"><head>
<meta charset="utf-8">
<title>Article de test gen3</title>
<meta property="og:title" content="Article de test gen3">
<meta property="og:description" content="Description OpenGraph de la page de test du navigateur gen3.">
<meta property="article:published_time" content="2026-12-17T10:00:00Z">
</head><body>
<nav><a href="/accueil">Accueil</a></nav>
<article>
  <h1>Article de test gen3</h1>
  <p>Paragraphe principal suffisamment long pour que l'extracteur de contenu principal le retienne : le navigateur gen3
  lit réellement la page, en extrait le texte lisible et les liens, et les présente à l'utilisateur dans la vue lecture.</p>
  <p>Second paragraphe de contenu pour densifier la mesure de densité de texte : les menus et pieds de page sont exclus
  par l'extracteur, seul le contenu principal survit à la sélection par densité.</p>
  <a href="/page-liée">Lien interne</a>
  <a href="https://exemple-externe.test/autre">Lien externe</a>
  <a href="#ancre">Ancre locale</a>
  <a href="mailto:bureau@gen3ia.online">Courriel</a>
  <a href="javascript:void(0)">Script</a>
</article>
<footer><a href="/mentions">Mentions</a></footer>
</body></html>`;

let serveur: Server;
let port = 0;

function url(chemin: string): string {
  return `http://127.0.0.1:${port}${chemin}`;
}

beforeAll(async () => {
  serveur = createServer((req, res) => {
    const chemin = (req.url ?? "/").split("?")[0];
    if (chemin === "/page") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(PAGE_HTML);
    } else if (chemin === "/redirige") {
      res.writeHead(302, { Location: "/cible" });
      res.end();
    } else if (chemin === "/cible") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><head><title>Cible de redirection</title></head><body><p>Page atteinte après redirection réelle.</p></body></html>");
    } else if (chemin === "/absente") {
      res.writeHead(404, { "Content-Type": "text/html" });
      res.end("<html><body><p>Page introuvable</p></body></html>");
    } else if (chemin === "/donnees.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, source: "navigateur gen3" }));
    } else if (chemin === "/lent") {
      // Ne répond JAMAIS : test du délai (AbortController réel).
      return;
    } else if (chemin === "/massif") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("x".repeat(300_000));
    } else if (chemin === "/image.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    } else if (chemin === "/latin1") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=iso-8859-1" });
      res.end(Buffer.from("Café intégral français : éàèç", "latin1"));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resoudre) => serveur.listen(0, "127.0.0.1", resoudre));
  port = (serveur.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resoudre) => serveur.close(() => resoudre()));
});

const optsLocales = { autoriserLocalhost: true, renduChromium: false } as const;

describe("visiterUrl — visite réelle sur serveur local", () => {
  it("visite une page HTML réelle : titre, méta, texte, liens filtrés", async () => {
    const page = await visiterUrl(url("/page"), optsLocales);
    expect(page.ok).toBe(true);
    expect(page.statutHttp).toBe(200);
    expect(page.methode).toBe("http");
    expect(page.urlFinale).toBe(url("/page"));
    expect(page.titre).toBe("Article de test gen3");
    expect(page.description).toContain("Description OpenGraph");
    expect(page.datePublication).toBe("2026-12-17T10:00:00Z");
    expect(page.texte).toContain("Paragraphe principal");
    expect(page.texte).toContain("Second paragraphe");
    expect(page.dureeMs).toBeGreaterThanOrEqual(0);
    // Liens : absolus, dédupliqués, ancres/mailto/javascript exclus.
    const hrefs = page.liens.map((l) => l.href);
    expect(hrefs).toContain(url("/accueil"));
    expect(hrefs).toContain(url("/page-li%C3%A9e")); // new URL percent-encode l'accent
    expect(hrefs).toContain("https://exemple-externe.test/autre");
    expect(hrefs).not.toContain(url("/accueil#ancre"));
    expect(page.liens.some((l) => l.href.includes("mailto"))).toBe(false);
    expect(page.liens.some((l) => l.href.startsWith("javascript"))).toBe(false);
    // Drapeaux interne/externe corrects.
    const interne = page.liens.find((l) => l.href === url("/accueil"));
    expect(interne?.externe).toBe(false);
    const externe = page.liens.find((l) => l.href === "https://exemple-externe.test/autre");
    expect(externe?.externe).toBe(true);
    expect(externe?.texte).toBe("Lien externe");
  });

  it("suit une redirection réelle et revalide chaque saut", async () => {
    const page = await visiterUrl(url("/redirige"), optsLocales);
    expect(page.urlFinale).toBe(url("/cible"));
    expect(page.titre).toBe("Cible de redirection");
    expect(page.texte).toContain("Page atteinte après redirection");
  });

  it("signale honnêtement une page 404 (ok=false, statut conservé)", async () => {
    const page = await visiterUrl(url("/absente"), optsLocales);
    expect(page.ok).toBe(false);
    expect(page.statutHttp).toBe(404);
  });

  it("affiche un contenu JSON/texte brut (page non HTML)", async () => {
    const page = await visiterUrl(url("/donnees.json"), optsLocales);
    expect(page.ok).toBe(true);
    expect(page.texte).toContain('"source":"navigateur gen3"');
    expect(page.titre).toBe("donnees.json");
    expect(page.note).toBeUndefined();
  });

  it("décode réellement le latin1 annoncé", async () => {
    const page = await visiterUrl(url("/latin1"), optsLocales);
    expect(page.texte).toContain("Café intégral français : éàèç");
  });

  it("tronque un corps massif (lecture plafonnée réelle)", async () => {
    const page = await visiterUrl(url("/massif"), { ...optsLocales, maxOctets: 1_000 });
    expect(page.tronque).toBe(true);
    expect(page.texte.length).toBeLessThanOrEqual(20_000);
  });

  it("tronque le texte au plafond de caractères", async () => {
    const page = await visiterUrl(url("/massif"), { ...optsLocales, maxCaracteres: 500 });
    expect(page.texte.length).toBe(500);
    expect(page.tronque).toBe(true);
  });

  it("note honnête pour un contenu non textuel (PNG)", async () => {
    const page = await visiterUrl(url("/image.png"), optsLocales);
    expect(page.texte).toBe("");
    expect(page.note).toContain("non textuel");
  });

  it("échoue proprement en DUREE_DEPASSEE sur une page muette", async () => {
    await expect(
      visiterUrl(url("/lent"), { ...optsLocales, timeoutMs: 300 }),
    ).rejects.toMatchObject({ name: "ErreurNavigateur", code: "DUREE_DEPASSEE" });
  });
});

describe("visiterUrl — garde SSRF réelle (sans autoriserLocalhost)", () => {
  it("refuse les URLs non http(s)", async () => {
    await expect(visiterUrl("ftp://example.com/fichier")).rejects.toMatchObject({ code: "URL_INVALIDE" });
  });

  it("refuse un port non web", async () => {
    await expect(visiterUrl("https://example.com:8080/page")).rejects.toMatchObject({ code: "PORT_REFUSE" });
  });

  it("refuse les credentials embarqués", async () => {
    await expect(visiterUrl("https://user:pass@example.com/")).rejects.toMatchObject({ code: "HOTE_PRIVE" });
  });

  it("refuse les IPs privées, loopback et metadata cloud", async () => {
    await expect(visiterUrl("http://127.0.0.1/x")).rejects.toMatchObject({ code: "HOTE_PRIVE" });
    await expect(visiterUrl("http://169.254.169.254/latest/meta-data/")).rejects.toMatchObject({ code: "HOTE_PRIVE" });
    await expect(visiterUrl("http://10.0.0.5/x")).rejects.toMatchObject({ code: "HOTE_PRIVE" });
    await expect(visiterUrl("http://192.168.1.10/x")).rejects.toMatchObject({ code: "HOTE_PRIVE" });
    await expect(visiterUrl("http://localhost/x")).rejects.toMatchObject({ code: "HOTE_PRIVE" });
    await expect(visiterUrl("http://metadata.google.internal/computeMetadata/v1/")).rejects.toMatchObject({ code: "HOTE_PRIVE" });
  });

  it("refuse une URL malformée ou trop longue", async () => {
    await expect(visiterUrl("http://[invalid")).rejects.toMatchObject({ code: "URL_INVALIDE" });
    await expect(visiterUrl(`https://example.com/${"a".repeat(3_000)}`)).rejects.toMatchObject({ code: "URL_INVALIDE" });
  });
});

describe("extraireLiensPage — extraction pure", () => {
  it("résout les liens relatifs en absolu et plafonne", () => {
    const liens = extraireLiensPage(PAGE_HTML, "https://site.test/dossier/page.html", 200);
    const hrefs = liens.map((l) => l.href);
    expect(hrefs).toContain("https://site.test/accueil");
    expect(hrefs).toContain("https://exemple-externe.test/autre");
    expect(liens.find((l) => l.href === "https://site.test/accueil")?.externe).toBe(false);
    expect(liens.find((l) => l.href === "https://exemple-externe.test/autre")?.externe).toBe(true);
  });

  it("plafonne au nombre de liens demandé", () => {
    const html = Array.from({ length: 50 }, (_, i) => `<a href="/p/${i}">lien ${i}</a>`).join("");
    expect(extraireLiensPage(html, "https://site.test/", 10)).toHaveLength(10);
    expect(extraireLiensPage(html, "https://site.test/", 200)).toHaveLength(50);
  });
});

describe("ErreurNavigateur", () => {
  it("porte le code et le nom canoniques", () => {
    const erreur = new ErreurNavigateur("RESEAU", "test");
    expect(erreur).toBeInstanceOf(Error);
    expect(erreur.code).toBe("RESEAU");
    expect(erreur.name).toBe("ErreurNavigateur");
  });
});
