"use client";

import { useMemo, useState } from "react";

import {
  FOURNISSEURS_DATASETS,
  MODALITES_DATASETS,
  type ModaliteDataset,
} from "@/lib/training/fournisseurs-datasets";

/* ------------------------------------------------------------------ */
/* CARTE « FOURNISSEURS DE DATASETS GRATUITS » — Studio d'entraînement   */
/* ------------------------------------------------------------------ */
/* Demande propriétaire 2026-12-17 : 10 fournisseurs publics gratuits    */
/* pour entraîner les modèles IA des utilisateurs. La carte est une      */
/* bibliothèque de référence : chaque fournisseur pointe vers sa source  */
/* officielle (nouvel onglet) et indique licence, accès et usages dans   */
/* l'Atelier. Filtre par modalité pour choisir selon le modèle visé.     */

const LIBELLES_MODALITES: Record<ModaliteDataset, string> = {
  texte: "Texte",
  conversations: "Conversations",
  code: "Code",
  audio: "Voix / audio",
  image: "Image",
  tabulaire: "Tabulaire",
  web: "Web",
};

export function FournisseursDatasetsCarte() {
  const [modalite, setModalite] = useState<ModaliteDataset | "toutes">("toutes");

  const fournisseurs = useMemo(
    () =>
      modalite === "toutes"
        ? FOURNISSEURS_DATASETS
        : FOURNISSEURS_DATASETS.filter((f) => f.modalites.includes(modalite)),
    [modalite],
  );

  return (
    <section
      aria-label="Fournisseurs de datasets gratuits"
      className="mx-auto w-full max-w-5xl px-4 py-10"
    >
      <div className="rounded-xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Fournisseurs de datasets gratuits</h2>
            <p className="mt-1 text-xs opacity-70">
              10 sources publiques et gratuites pour entraîner vos modèles IA dans l&apos;Atelier —
              texte, conversations, code, voix, image, tabulaire et web.
            </p>
          </div>
          <span className="rounded-full border border-[var(--g3-border)] px-3 py-1 text-xs font-semibold">
            {fournisseurs.length}/{FOURNISSEURS_DATASETS.length} fournisseurs
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Filtrer par modalité">
          <button
            type="button"
            onClick={() => setModalite("toutes")}
            aria-pressed={modalite === "toutes"}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
              modalite === "toutes"
                ? "border-transparent bg-[var(--g3-accent)] text-black"
                : "border-[var(--g3-border)] hover:bg-[var(--g3-surface-strong)]"
            }`}
          >
            Toutes
          </button>
          {MODALITES_DATASETS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setModalite(m)}
              aria-pressed={modalite === m}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                modalite === m
                  ? "border-transparent bg-[var(--g3-accent)] text-black"
                  : "border-[var(--g3-border)] hover:bg-[var(--g3-surface-strong)]"
              }`}
            >
              {LIBELLES_MODALITES[m]}
            </button>
          ))}
        </div>

        <ul className="mt-5 grid gap-4 md:grid-cols-2">
          {fournisseurs.map((f) => (
            <li
              key={f.id}
              className="flex flex-col gap-2 rounded-lg border border-[var(--g3-border)] p-4 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <a
                  href={f.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[var(--g3-info)] underline underline-offset-2"
                >
                  {f.nom} ↗
                </a>
                <span className="rounded-full border border-[var(--g3-border)] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide opacity-80">
                  Gratuit
                </span>
              </div>
              <p className="text-xs opacity-80">{f.description}</p>
              <dl className="grid gap-1 text-xs">
                <div className="flex gap-1">
                  <dt className="font-semibold opacity-60">Volume :</dt>
                  <dd>{f.volume}</dd>
                </div>
                <div className="flex gap-1">
                  <dt className="font-semibold opacity-60">Langues :</dt>
                  <dd>{f.langues}</dd>
                </div>
                <div className="flex gap-1">
                  <dt className="font-semibold opacity-60">Licence :</dt>
                  <dd>{f.licence}</dd>
                </div>
                <div className="flex gap-1">
                  <dt className="font-semibold opacity-60">Accès :</dt>
                  <dd>{f.acces}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-1">
                {f.modalites.map((m) => (
                  <span
                    key={m}
                    className="rounded border border-[var(--g3-border)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-70"
                  >
                    {LIBELLES_MODALITES[m]}
                  </span>
                ))}
              </div>
              <p className="text-xs opacity-70">
                <span className="font-semibold">Pour entraîner :</span> {f.usages.join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
