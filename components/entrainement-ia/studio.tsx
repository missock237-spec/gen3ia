"use client";

/* ------------------------------------------------------------------ */
/* STUDIO D'ENTRAÎNEMENT DES IA UTILISATEURS PAR GEN3 (mandat             */
/* 2026-12-18) — flux complet : envoi de l'IA → vérification abonnement   */
/* → 4 étapes mesurées → test → verdict → historique/reprise.             */
/* ------------------------------------------------------------------ */
import React from "react";

import type { DossierEntrainementIA, MesuresEtape, ResultatExamen, ResultatTestIA } from "@/lib/entrainement-ia/types";
import { LIBELLES_ETAPES } from "@/lib/entrainement-ia/types";

interface ReponseEnvoi {
  ok?: boolean;
  error?: string;
  dossier?: DossierEntrainementIA;
  reprise?: boolean;
  palierInitial?: number;
  plan?: string;
}

const PALIER_LIBELLES = [
  "0 · Ne sait rien (départ)",
  "1 · Ébauche",
  "2 · Fragments",
  "3 · Restitution faible",
  "4 · Restitution utile",
  "5 · Restitution fiable",
  "6 · Compréhension émergente",
  "7 · Généralisation partielle",
  "8 · Généralisation solide",
  "9 · Maîtrise",
  "10 · Maîtrise complète",
];

function PalierBadge({ palier }: { palier: number }) {
  const couleur = palier >= 8 ? "bg-emerald-100 text-emerald-800" : palier >= 5 ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-800";
  return <span className={`inline-block rounded-full px-3 py-1 text-xs font-semibold ${couleur}`}>{PALIER_LIBELLES[Math.max(0, Math.min(10, palier))]}</span>;
}

export function StudioEntrainementIA() {
  const [nom, setNom] = React.useState("");
  const [codeSource, setCodeSource] = React.useState("");
  const [entrainementExterne, setEntrainementExterne] = React.useState(false);
  const [dossier, setDossier] = React.useState<DossierEntrainementIA | null>(null);
  const [reprise, setReprise] = React.useState(false);
  const [palierInitial, setPalierInitial] = React.useState<number | null>(null);
  const [plan, setPlan] = React.useState<string>("");
  const [derniereMesure, setDerniereMesure] = React.useState<MesuresEtape | ResultatExamen | null>(null);
  const [question, setQuestion] = React.useState("");
  const [test, setTest] = React.useState<ResultatTestIA | null>(null);
  const [occupe, setOccupe] = React.useState(false);
  const [erreur, setErreur] = React.useState("");
  const [notes, setNotes] = React.useState("");

  const appele = async <T,>(url: string, corps: Record<string, unknown>): Promise<T> => {
    setOccupe(true);
    setErreur("");
    try {
      const reponse = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corps),
      });
      const json = (await reponse.json()) as T & { error?: string };
      if (!reponse.ok || json.error) throw new Error(json.error || "Échec de la requête");
      return json;
    } catch (e) {
      setErreur((e as Error).message);
      throw e;
    } finally {
      setOccupe(false);
    }
  };

  const envoyerIA = async () => {
    try {
      const r = await appele<ReponseEnvoi>("/api/entrainement-ia/envoyer", { nom, codeSource, mode: "code-source", entrainementExterne });
      setDossier(r.dossier ?? null);
      setReprise(r.reprise === true);
      setPalierInitial(r.palierInitial ?? null);
      setPlan(r.plan ?? "");
      setDerniereMesure(null);
      setTest(null);
    } catch { /* erreur affichée */ }
  };

  const executerEtape = async (etape: "injection" | "supervision" | "examen") => {
    if (!dossier) return;
    try {
      const r = await appele<{ resultat: MesuresEtape | ResultatExamen; dossier: DossierEntrainementIA }>("/api/entrainement-ia/etapes", { dossierId: dossier.id, etape });
      setDerniereMesure(r.resultat);
      setDossier(r.dossier);
    } catch { /* erreur affichée */ }
  };

  const tester = async () => {
    if (!dossier) return;
    try {
      const r = await appele<{ reponse: string; palier: number; scoreConfiance: number }>("/api/entrainement-ia/test", { dossierId: dossier.id, question });
      setTest({ reponse: r.reponse, palier: (Math.max(0, Math.min(10, r.palier)) as ResultatTestIA["palier"]), scoreConfiance: r.scoreConfiance });
    } catch { /* erreur affichée */ }
  };

  const verdict = async (decision: "continuer" | "arreter", retourInjection: boolean) => {
    if (!dossier) return;
    try {
      const r = await appele<{ dossier: DossierEntrainementIA }>("/api/entrainement-ia/verdict", { dossierId: dossier.id, decision, notes, retourInjection });
      setDossier(r.dossier);
      setDerniereMesure(null);
    } catch { /* erreur affichée */ }
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header>
        <h1 className="text-2xl font-bold sm:text-3xl">Entraînement de votre IA par Gen3</h1>
        <p className="mt-2 text-sm text-gray-600">
          Envoyez l&apos;IA (code source JS) dans l&apos;environnement Gen3 : Gen3 vérifie votre abonnement actuel,
          puis l&apos;entraîne en 4 étapes mesurées — injection de datasets de qualité dans le code source,
          supervision conversationnelle, examen réel inédit, puis votre verdict. Vos IA sont mémorisées :
          la même IA revient à son palier atteint, jamais à zéro. Une IA déjà entraînée ailleurs est
          évaluée avant tout : son palier de départ est une mesure, pas une promesse.
        </p>
      </header>

      {erreur ? <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{erreur}</p> : null}

      {/* ENVOI */}
      {!dossier ? (
        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold">1 · Envoyer votre IA dans Gen3</h2>
          <p className="mt-1 text-xs text-gray-500">
            Le code source doit définir : <code>repondre(question)</code>, <code>apprendre(paires)</code>,
            et idéalement <code>etat()</code> / <code>charger(etat)</code> pour la reprise. Exécution en
            sandbox strict (aucun accès au système).
          </p>
          <label className="mt-4 block text-sm font-medium" htmlFor="nom-ia">Nom de l&apos;IA</label>
          <input id="nom-ia" value={nom} onChange={(e) => setNom(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" placeholder="Mon assistant métier" />
          <label className="mt-3 block text-sm font-medium" htmlFor="code-ia">Code source</label>
          <textarea id="code-ia" value={codeSource} onChange={(e) => setCodeSource(e.target.value)} rows={10} spellCheck={false}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-xs" placeholder="function repondre(question) { ... }" />
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={entrainementExterne} onChange={(e) => setEntrainementExterne(e.target.checked)} />
            Cette IA a déjà été entraînée ailleurs (Gen3 mesurera son niveau avant de commencer)
          </label>
          <button type="button" onClick={envoyerIA} disabled={occupe || nom.length < 3 || codeSource.length < 20}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40">
            {occupe ? "Vérification…" : "Envoyer à Gen3"}
          </button>
        </section>
      ) : (
        <>
          {/* DOSSIER */}
          <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{dossier.nom}</h2>
                <p className="text-xs text-gray-500">
                  Empreinte <code className="break-all">{dossier.empreinte}</code> · plan {plan || "—"} ·
                  {reprise ? " DOSSIER REPRIS (jamais de zéro)" : " nouveau dossier"}
                </p>
              </div>
              <PalierBadge palier={dossier.palierCourant} />
            </div>
            <ul className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <li className="rounded-lg bg-gray-50 p-3"><span className="block text-lg font-bold">{dossier.totalPairesInjectees.toLocaleString("fr-FR")}</span>paires injectées</li>
              <li className="rounded-lg bg-gray-50 p-3"><span className="block text-lg font-bold">{dossier.totalPairesSupervisees.toLocaleString("fr-FR")}</span>paires supervisées</li>
              <li className="rounded-lg bg-gray-50 p-3"><span className="block text-lg font-bold">{dossier.examens.length}</span>examens réels</li>
              <li className="rounded-lg bg-gray-50 p-3"><span className="block text-lg font-bold">{dossier.verdicts.length}</span>verdicts</li>
            </ul>
            {palierInitial !== null && palierInitial > 0 ? (
              <p className="mt-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800">
                IA déjà entraînée ailleurs : niveau initial MESURÉ par examen réel → départ au palier {palierInitial}.
              </p>
            ) : null}
          </section>

          {/* LES 4 ÉTAPES */}
          <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-semibold">Le pipeline en 4 étapes (mesures réelles)</h2>
            <ol className="mt-3 space-y-2 text-sm">
              {(Object.keys(LIBELLES_ETAPES) as Array<keyof typeof LIBELLES_ETAPES>).map((etape) => (
                <li key={etape} className={`rounded-lg p-3 ${dossier.etapeActuelle === etape ? "bg-blue-50 ring-1 ring-blue-300" : "bg-gray-50"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{LIBELLES_ETAPES[etape]}</span>
                    {etape !== "verdict" && dossier.statut !== "termine" && dossier.statut !== "attente-verdict" ? (
                      <button type="button" onClick={() => executerEtape(etape)} disabled={occupe}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40">
                        Exécuter
                      </button>
                    ) : null}
                    {dossier.etapeActuelle === etape ? <span className="text-xs font-semibold text-blue-700">← étape courante</span> : null}
                  </div>
                </li>
              ))}
            </ol>
            {derniereMesure ? (
              <pre className="mt-4 max-h-64 overflow-auto rounded-lg bg-gray-900 p-4 text-xs text-emerald-300">
                {JSON.stringify(derniereMesure, null, 2)}
              </pre>
            ) : null}
          </section>

          {/* TEST UTILISATEUR */}
          <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-semibold">Testez le résultat de votre IA</h2>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Posez une question à votre IA…"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <button type="button" onClick={tester} disabled={occupe || question.length < 2}
                className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-40">
                Tester
              </button>
            </div>
            {test ? (
              <div className="mt-3 rounded-lg bg-gray-50 p-3 text-sm">
                <p className="font-medium">Réponse de votre IA :</p>
                <p className="mt-1 whitespace-pre-wrap">{test.reponse}</p>
                <p className="mt-1 text-xs text-gray-500">palier {test.palier} · confiance {test.scoreConfiance === 1 ? "réponse donnée" : "aveu d'ignorance"}</p>
              </div>
            ) : null}
          </section>

          {/* VERDICT */}
          {dossier.statut === "attente-verdict" || dossier.statut === "en-cours" ? (
            <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-semibold">Votre verdict — continuer ou arrêter ?</h2>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Notes (optionnel) — ce que l'IA fait bien / mal"
                className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => verdict("continuer", false)} disabled={occupe}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40">
                  Continuer (supervision)
                </button>
                <button type="button" onClick={() => verdict("continuer", true)} disabled={occupe}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-40">
                  Continuer avec de nouveaux datasets
                </button>
                <button type="button" onClick={() => verdict("arreter", false)} disabled={occupe}
                  className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-40">
                  Arrêter (palier archivé)
                </button>
              </div>
              <p className="mt-2 text-xs text-gray-500">
                En arrêtant, le palier actuel est archivé : si vous ramenez cette même IA plus tard,
                Gen3 reprend exactement là — jamais depuis le début.
              </p>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
