"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { CHEMIN_NAVIGATEUR } from "@/lib/navigateur/lien";
import type { PageNaviguee } from "@/lib/navigateur/moteur";

/* ------------------------------------------------------------------ */
/* NAVIGATEUR WEB INTÉGRÉ GEN3 — page /navigateur                       */
/* ------------------------------------------------------------------ */
/* Demande propriétaire 2026-12-17 : « ajoute un navigateur web à gen3    */
/* d'où gen3 pourra l'utiliser et aussi les utilisateurs, mais ils        */
/* doivent l'utiliser lorsque gen3 envoie un lien — si l'utilisateur      */
/* clique sur le lien, la page s'ouvre directement via le navigateur. »   */
/*                                                                        */
/* Flux : gen3 envoie un lien → la conversation le réécrit vers            */
/* `/navigateur?url=…` → le clic ouvre CETTE page → le contenu est         */
/* récupéré par le moteur navigateur (API /api/navigateur/visiter) et      */
/* affiché en VUE LECTURE dans gen3. Les liens de la page restent DANS     */
/* le navigateur gen3 (clic → nouvelle visite interne), pas de sortie      */
/* de gen3. La visite est facturée au titre de l'effort « chat_outils »    */
/* (3 crédits/jour) et plafonnée par quota.                               */

interface EtatVisite {
  chargement: boolean;
  page?: PageNaviguee;
  erreur?: string;
}

function formatteurDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

function Visualiseur() {
  const params = useSearchParams();
  const routeur = useRouter();
  const url = params.get("url") ?? "";
  const [etat, setEtat] = useState<EtatVisite>({ chargement: false });
  const derniereUrl = useRef<string>("");

  const visiter = useCallback(async (cible: string) => {
    setEtat({ chargement: true });
    try {
      const res = await fetch("/api/navigateur/visiter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: cible }),
      });
      const corps = (await res.json().catch(() => ({}))) as { page?: PageNaviguee; error?: string };
      if (!res.ok || !corps.page) {
        setEtat({ chargement: false, erreur: corps.error ?? `Visite impossible (HTTP ${res.status}).` });
        return;
      }
      setEtat({ chargement: false, page: corps.page });
    } catch {
      setEtat({ chargement: false, erreur: "Réseau indisponible : la visite n'a pas pu démarrer." });
    }
  }, []);

  useEffect(() => {
    if (!url || url === derniereUrl.current) return;
    derniereUrl.current = url;
    void visiter(url);
  }, [url, visiter]);

  /** Un lien de la page reste DANS le navigateur gen3. */
  const naviguerVers = useCallback(
    (href: string) => {
      routeur.replace(`${CHEMIN_NAVIGATEUR}?url=${encodeURIComponent(href)}`);
    },
    [routeur],
  );

  if (!url) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4">
        <div className="max-w-md rounded-xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-6 text-center">
          <h1 className="text-lg font-bold">Navigateur gen3</h1>
          <p className="mt-2 text-sm opacity-80">
            Ce navigateur s&apos;ouvre à partir d&apos;un lien envoyé par gen3 : quand gen3 vous
            transmet une adresse, cliquez dessus — la page s&apos;ouvre directement ici, en vue
            lecture, sans quitter gen3.
          </p>
          <p className="mt-3 text-xs opacity-60">
            Vous pouvez aussi demander à gen3 d&apos;ouvrir ou de lire une page : le lien qu&apos;il
            vous répond s&apos;affichera dans ce navigateur intégré.
          </p>
        </div>
      </div>
    );
  }

  const { chargement, page, erreur } = etat;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6">
      {/* Barre d'adresse du navigateur intégré */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-3">
        <button
          type="button"
          onClick={() => routeur.back()}
          className="rounded-md border border-[var(--g3-border)] px-3 py-1.5 text-sm font-semibold hover:bg-[var(--g3-surface-strong)]"
          aria-label="Retour à la conversation"
        >
          ← Retour
        </button>
        <input
          readOnly
          value={url}
          aria-label="Adresse de la page visitée"
          className="min-w-0 flex-1 rounded-md border border-[var(--g3-border)] bg-[var(--g3-bg)] px-3 py-1.5 text-sm opacity-90"
        />
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md border border-[var(--g3-border)] px-3 py-1.5 text-sm font-semibold hover:bg-[var(--g3-surface-strong)]"
        >
          Ouvrir l&apos;original ↗
        </a>
      </div>

      {chargement ? (
        <p className="mt-6 animate-pulse text-sm opacity-70">Le navigateur gen3 visite la page…</p>
      ) : null}

      {erreur ? (
        <div className="mt-6 rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm" role="alert">
          {erreur}
        </div>
      ) : null}

      {page && !chargement ? (
        <article className="mt-6 rounded-xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-6">
          <div className="flex flex-wrap items-center gap-2 text-xs opacity-70">
            <span className="rounded-full border border-[var(--g3-border)] px-2 py-0.5 font-semibold">
              {page.ok ? `HTTP ${page.statutHttp}` : `HTTP ${page.statutHttp} (page non atteinte)`}
            </span>
            <span>via {page.methode === "chromium" ? "rendu Chromium" : "HTTP direct"}</span>
            <span>· {page.dureeMs} ms</span>
            {page.tronque ? <span>· contenu tronqué (plafond du navigateur)</span> : null}
          </div>

          {page.titre ? <h1 className="mt-3 text-2xl font-bold leading-tight">{page.titre}</h1> : null}
          {page.description ? <p className="mt-2 text-sm opacity-80">{page.description}</p> : null}
          {page.auteur || page.datePublication ? (
            <p className="mt-2 text-xs opacity-60">
              {page.auteur ? `Par ${page.auteur}` : ""}
              {page.auteur && page.datePublication ? " · " : ""}
              {formatteurDate(page.datePublication)}
            </p>
          ) : null}
          {page.note ? <p className="mt-3 text-xs italic opacity-70">{page.note}</p> : null}

          {page.texte ? (
            <p className="mt-4 whitespace-pre-line text-[15px] leading-relaxed">{page.texte}</p>
          ) : (
            <p className="mt-4 text-sm opacity-70">Aucun texte lisible extrait de cette page.</p>
          )}

          {page.liens.length > 0 ? (
            <section className="mt-6 border-t border-[var(--g3-border)] pt-4" aria-label="Liens de la page">
              <h2 className="text-sm font-bold">Liens de la page ({page.liens.length}) — restez dans le navigateur gen3</h2>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {page.liens.map((lien) => (
                  <li key={lien.href}>
                    <button
                      type="button"
                      onClick={() => naviguerVers(lien.href)}
                      className="w-full rounded-lg border border-[var(--g3-border)] p-2 text-left text-xs hover:bg-[var(--g3-surface-strong)]"
                    >
                      <span className="block truncate font-semibold text-[var(--g3-info)]">
                        {lien.texte || lien.href}
                      </span>
                      <span className="block truncate opacity-60">{lien.href}</span>
                      {lien.externe ? (
                        <span className="mt-1 inline-block rounded border border-[var(--g3-border)] px-1 text-[10px] font-semibold uppercase opacity-70">
                          Externe
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </article>
      ) : null}
    </div>
  );
}

export default function NavigateurPage() {
  return (
    <div className="min-h-full bg-[var(--g3-bg)] text-[var(--g3-text)]">
      <Suspense
        fallback={<p className="p-6 text-sm opacity-70">Chargement du navigateur gen3…</p>}
      >
        <Visualiseur />
      </Suspense>
    </div>
  );
}
