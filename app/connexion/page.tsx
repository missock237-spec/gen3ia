"use client";

/**
 * CONNEXION COGNITIVE — PAGE DE CONNEXION (remplace /login).
 *
 * Le compte de connexion cognitive est stocké localement après
 * l'enrôlement. Aucun identifiant/mot de passe : uniquement le défi
 * visuel + gestuel validé par le serveur (résolution miroir).
 */

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import type { SceneCognitive as SceneCognitiveData } from "@/lib/connexion-cognitive/moteur-scene";
import { SceneCognitive, type ClicCapture } from "@/components/connexion/scene-cognitive";

const CLE_LOCALE = "gen3ia-compte-cognitif";

export function PageConnexion(): ReactElement {
  const [compteId, setCompteId] = useState("");
  const [scene, setScene] = useState<SceneCognitiveData | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [succes, setSucces] = useState(false);
  const [charge, setCharge] = useState(false);

  useEffect(() => {
    const memorise = typeof window !== "undefined" ? window.localStorage.getItem(CLE_LOCALE) : null;
    if (memorise) setCompteId(memorise);
  }, []);

  const demanderDefi = useCallback(async (id: string) => {
    setCharge(true);
    setErreur(null);
    setMessage(null);
    setScene(null);
    try {
      const rep = await fetch("/api/connexion/defi", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ compteId: id }),
      });
      const corps = (await rep.json()) as { ok?: boolean; scene?: SceneCognitiveData; erreur?: string };
      if (!rep.ok || !corps.scene) {
        setErreur(corps.erreur ?? "défi indisponible");
        return;
      }
      setScene(corps.scene);
    } catch {
      setErreur("serveur injoignable");
    } finally {
      setCharge(false);
    }
  }, []);

  const soumettre = useCallback(async (clics: ClicCapture[]) => {
    if (!scene) return;
    try {
      const rep = await fetch("/api/connexion/valider", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ compteId, seed: scene.seed, clics }),
      });
      const corps = (await rep.json()) as { ok?: boolean; erreur?: string; raisons?: string[]; verrouille?: boolean; jeton?: string; message?: string };
      if (corps.ok && corps.jeton) {
        if (typeof window !== "undefined") {
          window.localStorage.setItem("gen3ia-jeton-cognitif", corps.jeton);
        }
        setSucces(true);
        setMessage(corps.message ?? "Connexion réussie");
        return;
      }
      setMessage(corps.verrouille ? "Compte verrouillé — utilisez le code de secours ou attendez." : null);
      setErreur(corps.erreur ?? (corps.raisons?.join(" · ") ?? "validation refusée"));
      // Nouvelle tentative : un NOUVEAU défi est requis (graine à usage unique).
      setScene(null);
    } catch {
      setErreur("serveur injoignable");
    }
  }, [compteId, scene]);

  if (succes) {
    return (
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-semibold text-emerald-400">Connexion cognitive réussie</h1>
        <p className="text-slate-300">{message}</p>
        <Link href="/" className="rounded-lg bg-emerald-600 px-5 py-2.5 font-medium text-white hover:bg-emerald-500">Entrer sur la plateforme</Link>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-5 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-slate-100">Connexion cognitive</h1>
        <p className="text-sm text-slate-400">
          Appliquez votre règle mentale à la scène : deux clics dans l&apos;ordre appris à l&apos;enrôlement.
          Si le cadre pulse <strong>deux fois</strong>, insérez votre clic leurre à la position convenue.
        </p>
      </header>

      <section className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <label className="flex flex-col gap-1 text-sm text-slate-300">
          Identifiant de compte cognitif
          <input
            value={compteId}
            onChange={(e) => setCompteId(e.target.value)}
            placeholder="cog-…"
            className="w-64 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
          />
        </label>
        <button
          onClick={() => {
            if (compteId.trim().length >= 4) {
              window.localStorage.setItem(CLE_LOCALE, compteId.trim());
              void demanderDefi(compteId.trim());
            } else {
              setErreur("identifiant trop court");
            }
          }}
          disabled={charge}
          className="rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {charge ? "Chargement…" : scene ? "Nouveau défi" : "Obtenir le défi"}
        </button>
        <Link href="/enrolement" className="text-sm text-indigo-300 underline-offset-2 hover:underline">Pas encore enrôlé ? Créer une règle mentale</Link>
        <Link href="/connexion/secours" className="text-sm text-slate-400 underline-offset-2 hover:underline">Code de secours</Link>
      </section>

      {erreur && <p className="rounded-lg border border-rose-900 bg-rose-950/60 p-3 text-sm text-rose-300">{erreur}</p>}
      {message && !erreur && <p className="rounded-lg border border-amber-900 bg-amber-950/60 p-3 text-sm text-amber-300">{message}</p>}

      {scene && (
        <section className="flex flex-col gap-3">
          <SceneCognitive
            scene={scene}
            clicsAttendus={scene.signalLpn ? 3 : 2}
            onTermine={(clics) => void soumettre(clics)}
            aide="le cadre pulse deux fois → clic leurre requis"
          />
        </section>
      )}
    </main>
  );
}

export default PageConnexion;
