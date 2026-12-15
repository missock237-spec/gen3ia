"use client";

/**
 * GÉNÉRATEUR DE SITES COMPLETS (it.169 — dataset sites_web) — composant
 * client de la page /sites.
 *
 * TOUT tourne dans le navigateur : aucune requête serveur, aucun secret.
 * gen3 compose un site web AUTONOME (un seul fichier HTML responsive,
 * accessible, SEO, dark mode) depuis le cadre appris du dataset sites_web
 * (14 archétypes × 8 industries), plus le module TSX équivalent.
 * Déterministe : même demande → même site.
 */

import { useMemo, useState } from "react";

import { DATASET_SITES_WEB, INDUSTRIES_SITES } from "@/lib/gen3/dataset-sites-web";
import {
  TYPES_PROJET,
  famillesCouvertes,
  genererCodeSite,
  genererSiteHtmlComplet,
  type TypeProjet,
} from "@/lib/gen3/generateur-sites";

const LES_TYPES = Object.keys(TYPES_PROJET) as TypeProjet[];
const LES_INDUSTRIES = Object.keys(INDUSTRIES_SITES);

export default function SitesGenerateur() {
  const [type, setType] = useState<TypeProjet>("site-vitrine");
  const [nom, setNom] = useState("Café Goma");
  const [industrie, setIndustrie] = useState<string>("restauration");
  const [description, setDescription] = useState("Un lieu chaleureux au cœur de la ville.");

  const html = useMemo(
    () => genererSiteHtmlComplet({ type, nom, industrie, description }),
    [type, nom, industrie, description],
  );
  const tsx = useMemo(
    () =>
      genererCodeSite({
        type,
        nom,
        industrie,
        contexte: "next",
        accessibilite: true,
        stockageLocal: TYPES_PROJET[type].avecEtatPersistable,
      }),
    [type, nom, industrie],
  );

  const telechargerHtml = () => {
    const blob = new Blob([html.html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = html.fichier;
    a.click();
    URL.revokeObjectURL(url);
  };

  const telechargerTsx = () => {
    const blob = new Blob([tsx.code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = tsx.fichier.split("/").pop() ?? "site.tsx";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Formulaire de demande */}
      <section className="space-y-3 rounded-xl border p-4" aria-labelledby="demande-titre">
        <h2 id="demande-titre" className="text-lg font-semibold">
          Votre demande
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            Type de site / app
            <select
              value={type}
              onChange={(e) => setType(e.target.value as TypeProjet)}
              className="mt-1 w-full rounded border px-3 py-2"
            >
              {LES_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPES_PROJET[t].label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Industrie (design system)
            <select
              value={industrie}
              onChange={(e) => setIndustrie(e.target.value)}
              className="mt-1 w-full rounded border px-3 py-2"
            >
              {LES_INDUSTRIES.map((i) => (
                <option key={i} value={i}>
                  {INDUSTRIES_SITES[i].label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Nom
            <input
              value={nom}
              onChange={(e) => setNom(e.target.value)}
              className="mt-1 w-full rounded border px-3 py-2"
              maxLength={48}
            />
          </label>
          <label className="block text-sm">
            Description (SEO, 160 car.)
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded border px-3 py-2"
              maxLength={200}
            />
          </label>
        </div>
        <p className="text-xs text-[var(--g3-muted, #8b8b9e)]">
          Cadre appris : {DATASET_SITES_WEB.nbExemples} exemples d&apos;entraînement, {famillesCouvertes().length}{" "}
          archétypes × {LES_INDUSTRIES.length} industries. Déterministe : même demande → même site.
        </p>
      </section>

      {/* Aperçu HTML autonome */}
      <section className="space-y-3" aria-labelledby="apercu-titre">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="apercu-titre" className="text-lg font-semibold">
            Aperçu du site complet — {html.fichier}
          </h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={telechargerHtml}
              className="rounded bg-[var(--g3-accent, #6c7bff)] px-4 py-2 text-sm font-medium text-white"
            >
              Télécharger le HTML ({Math.round(html.html.length / 1024)} Ko)
            </button>
            <button
              type="button"
              onClick={telechargerTsx}
              className="rounded border px-4 py-2 text-sm"
            >
              Télécharger le module TSX
            </button>
          </div>
        </div>
        <iframe
          title={`Aperçu du site généré : ${html.titre}`}
          srcDoc={html.html}
          sandbox="allow-same-origin"
          className="h-[28rem] w-full rounded-xl border bg-white"
        />
        <ul className="list-disc space-y-1 pl-5 text-xs text-[var(--g3-muted, #8b8b9e)]">
          {html.notes.slice(0, 4).map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </section>

      {/* Code TSX */}
      <section className="space-y-2" aria-labelledby="code-titre">
        <h2 id="code-titre" className="text-lg font-semibold">
          Module TSX équivalent — {tsx.fichier}
        </h2>
        <pre className="max-h-96 overflow-auto rounded-xl border p-4 text-xs leading-relaxed">
          <code>{tsx.code}</code>
        </pre>
        <p className="text-xs text-[var(--g3-muted, #8b8b9e)]">{tsx.instruction}</p>
      </section>
    </div>
  );
}
