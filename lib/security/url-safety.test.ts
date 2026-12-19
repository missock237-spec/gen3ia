/* ------------------------------------------------------------------ */
/* TESTS FETCH SERVEUR BLINDÉ (session 13 — remédiation H2/H3) :        */
/*   • hôtes privés/loopback/métadonnées REFUSÉS (même résolus) ;        */
/*   • une redirection vers un hôte privé est REFUSÉE à chaque saut ;    */
/*   • une redirection légitime vers un hôte public est suivie ;         */
/*   • les URLs avec credentials intégrés sont refusées.                 */
/* ------------------------------------------------------------------ */
import { afterEach, describe, expect, it, vi } from "vitest";

import { assertPublicHttpUrl, fetchPublicHttp } from "./url-safety";

function serveurRedirection(destination: string, statut = 302): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(null, {
        status: statut,
        headers: { location: destination },
      }) as unknown as Response,
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("url-safety — fetchPublicHttp (remédiation SSRF)", () => {
  it("refuse le loopback et les plages privées (validation directe)", async () => {
    await expect(assertPublicHttpUrl("http://127.0.0.1:8080/admin")).rejects.toThrow(/private/i);
    await expect(assertPublicHttpUrl("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(/private/i);
    await expect(assertPublicHttpUrl("http://10.0.0.5/interne")).rejects.toThrow(/private/i);
    await expect(assertPublicHttpUrl("http://192.168.1.1/box")).rejects.toThrow(/private/i);
  });

  it("refuse les URLs avec credentials intégrés", async () => {
    await expect(assertPublicHttpUrl("https://admin:pass@example.com/")).rejects.toThrow(/credentials/i);
  });

  it("la fetch servie refuse un hôte privé SANS aucune requête réseau", async () => {
    const fetchEspion = vi.fn();
    vi.stubGlobal("fetch", fetchEspion);
    await expect(fetchPublicHttp("http://127.0.0.1:9000/secret")).rejects.toThrow(/private/i);
    expect(fetchEspion).not.toHaveBeenCalled(); // refus AVANT tout fetch
  });

  it("une redirection vers un hôte privé est REFUSÉE au saut suivant", async () => {
    // IP publiques littérales (1.1.1.1 = Cloudflare) : aucun DNS requis en test.
    serveurRedirection("http://169.254.169.254/latest/meta-data/");
    await expect(fetchPublicHttp("http://1.1.1.1/aller")).rejects.toThrow(/private/i);
  });

  it("une redirection légitime vers un hôte public est suivie (saut revalidé)", async () => {
    const fetchFactice = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://8.8.8.8/fin" } }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchFactice);
    const reponse = await fetchPublicHttp("http://1.1.1.1/depart");
    expect(reponse.status).toBe(200);
    expect(fetchFactice).toHaveBeenCalledTimes(2);
    expect(String((fetchFactice.mock.calls[1] as unknown[])[0])).toContain("8.8.8.8");
  });

  it("boucle de redirections infinie : bornée à 3 sauts (pas de martèlement)", async () => {
    const fetchFactice = vi.fn(async () =>
      new Response(null, { status: 302, headers: { location: "http://1.1.1.1/boucle" } }));
    vi.stubGlobal("fetch", fetchFactice);
    await expect(fetchPublicHttp("http://1.1.1.1/boucle")).rejects.toThrow(/redirections/i);
    expect(fetchFactice).toHaveBeenCalledTimes(4); // 1 + 3 sauts
  });
});
