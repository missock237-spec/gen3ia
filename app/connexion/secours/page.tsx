"use client";

/**
 * CONNEXION COGNITIVE — RÉCUPÉRATION HORS-BANDE (Phase 5).
 *
 * Le code de secours (généré à l'enrôlement, affiché une seule fois)
 * resynchronise le compteur d'état C, lève le verrouillage et permet de
 * redéfinir la règle mentale en cas d'oubli.
 */

import { useState, type ReactElement } from "react";

export function PageSecours(): ReactElement {
  const [compteId, setCompteId] = useState("");
  const [code, setCode] = useState("");
  const [resultat, setResultat] = useState<{ ok: boolean; message: string } | null>(null);
  const [charge, setCharge] = useState(false);

  const envoyer = async () => {
    setCharge(true);
    setResultat(null);
    try {
      const rep = await fetch("/api/connexion/secours", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ compteId: compteId.trim(), code: code.trim() }),
      });
      const corps = (await rep.json()) as { ok?: boolean; message?: string; erreur?: string };
      setResultat({ ok: corps.ok === true, message: corps.message ?? corps.erreur ?? "réponse inattendue" });
    } catch {
      setResultat({ ok: false, message: "serveur injoignable" });
    } finally {
      setCharge(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold text-slate-100">Récupération par code de secours</h1>
      <p className="text-sm text-slate-400">Resynchronise le compteur d&apos;état, lève le verrouillage et autorise un nouveau parcours d&apos;enrôlement.</p>
      <label className="flex flex-col gap-1 text-sm text-slate-300">
        Identifiant de compte
        <input value={compteId} onChange={(e) => setCompteId(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100" />
      </label>
      <label className="flex flex-col gap-1 text-sm text-slate-300">
        Code de secours
        <input value={code} onChange={(e) => setCode(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono tracking-widest text-slate-100" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" />
      </label>
      <button onClick={() => void envoyer()} disabled={charge} className="rounded-lg bg-amber-600 px-5 py-2.5 font-medium text-white hover:bg-amber-500 disabled:opacity-50">
        {charge ? "Vérification…" : "Utiliser le code de secours"}
      </button>
      {resultat && (
        <p className={`rounded-lg border p-3 text-sm ${resultat.ok ? "border-emerald-800 bg-emerald-950/60 text-emerald-300" : "border-rose-900 bg-rose-950/60 text-rose-300"}`}>
          {resultat.message}
          {resultat.ok && <> <a href="/enrolement" className="ml-1 underline">Redéfinir ma règle mentale</a></>}
        </p>
      )}
      <a href="/connexion" className="text-sm text-slate-400 underline">Retour à la connexion</a>
    </main>
  );
}

export default PageSecours;
