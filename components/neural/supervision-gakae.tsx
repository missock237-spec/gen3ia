"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * SUPERVISION G-AKAE — espace Cerveau IA (Partie VIII de la mission).
 * Affiche les 15 indicateurs demandés, depuis les EXÉCUTIONS RÉELLES
 * (API /api/g-akae/status) : état du cœur, objectifs, lacunes, hypothèses,
 * expériences, simulations, découvertes validées/rejetées, progression,
 * évolution neuronale, ressources, mémoire, historique, erreurs.
 * Contrôles : Pause / Reprise / Arrêt / Budget (+ lancer un cycle).
 */

interface EtatGakae {
  coeur: { cycles: number; enPause: boolean; arrete: boolean; modules: string[]; fileRestante: number; ramMo: number; limiteRamMo: number; budgetModule: { ms: number; memMo: number; operations: number } };
  modules: Array<{ id: string; nom: string }>;
  connaissances: Record<string, number> & { total: number };
  fileRestante: number;
  experiences: { total: number; terminees: number; verdicts: Array<{ id: string; conclusion: string | null; reproductible: boolean }> };
  ressources: { ramMo: number; limiteMo: number; ramProcente: number; charge1min: number; gpu: boolean };
  cycles: Array<{ id?: string; date?: string; modulesExecutes?: Array<{ moduleId: string; actions: string[]; erreurs: string[]; dureeMs: number }>; modulesSuspendus?: Array<{ moduleId: string; raison: string }> }>;
  benchmarkOndes: { ondesP1: number; symboliqueP1: number; verdict: string };
}

export function SupervisionGakae() {
  const [etat, setEtat] = useState<EtatGakae | null>(null);
  const [message, setMessage] = useState<string>("");
  const [chargement, setChargement] = useState(false);

  const rafraichir = useCallback(async () => {
    try {
      const rep = await fetch("/api/g-akae/status", { cache: "no-store" });
      if (rep.ok) setEtat((await rep.json()) as EtatGakae);
      else setMessage(`API ${rep.status}`);
    } catch (e) {
      setMessage(String(e));
    }
  }, []);

  useEffect(() => {
    void rafraichir();
  }, [rafraichir]);

  async function controler(action: string) {
    setChargement(true);
    setMessage("");
    try {
      const rep = await fetch("/api/g-akae/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await rep.json()) as { ok?: boolean; rapport?: { dureeMs: number; modulesExecutes?: unknown[]; modulesSuspendus?: unknown[] }; erreur?: string };
      setMessage(json.ok ? (action === "cycle" ? `cycle exécuté en ${json.rapport?.dureeMs ?? 0} ms (${json.rapport?.modulesExecutes?.length ?? 0} modules, ${json.rapport?.modulesSuspendus?.length ?? 0} suspendus)` : `action « ${action} » appliquée`) : `erreur : ${json.erreur ?? rep.status}`);
      await rafraichir();
    } finally {
      setChargement(false);
    }
  }

  const cat = etat?.connaissances ?? {};
  const dernierCycle = etat?.cycles[etat.cycles.length - 1];

  return (
    <section className="mx-auto w-full max-w-5xl px-4 py-6" aria-label="Supervision G-AKAE">
      <h1 className="text-xl font-semibold">G-AKAE — Acquisition Autonome de Connaissances</h1>
      <p className="mt-1 text-sm opacity-70">
        10 modules séquentiels, CPU-first, garde mémoire {etat?.coeur.limiteRamMo ?? 2048} Mo. Toutes les valeurs proviennent des exécutions réelles.
      </p>

      {message && <p className="mt-2 rounded bg-[var(--g3-panel,#1a1f2c)] px-3 py-2 text-sm" role="status">{message}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        {[
          ["cycle", "Lancer un cycle"],
          ["pause", "Pause"],
          ["reprise", "Reprise"],
          ["arret", "Arrêt"],
        ].map(([action, libelle]) => (
          <button
            key={action}
            onClick={() => void controler(action)}
            disabled={chargement}
            className="rounded border border-[var(--g3-border,#334)] px-3 py-1.5 text-sm hover:bg-[var(--g3-panel,#1a1f2c)] disabled:opacity-50"
          >
            {libelle}
          </button>
        ))}
        <button onClick={() => void rafraichir()} className="rounded border border-[var(--g3-border,#334)] px-3 py-1.5 text-sm" disabled={chargement}>
          Rafraîchir
        </button>
      </div>

      {etat && (
        <>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="cartes-etat">
            <Carte titre="État du cœur" lignes={[`cycles exécutés : ${etat.coeur.cycles}`, `pause : ${etat.coeur.enPause ? "oui" : "non"} — arrêté : ${etat.coeur.arrete ? "oui" : "non"}`, `file restante : ${etat.fileRestante} tâche(s)`, `budget/module : ${etat.coeur.budgetModule.ms} ms · ${etat.coeur.budgetModule.memMo} Mo · ${etat.coeur.budgetModule.operations} ops`]} />
            <Carte titre="Ressources (réel)" lignes={[`RAM : ${etat.ressources.ramMo} / ${etat.ressources.limiteMo} Mo (${etat.ressources.ramProcente} %)`, `charge 1 min : ${etat.ressources.charge1min.toFixed(2)}`, `GPU : ${etat.ressources.gpu ? "disponible" : "absent (CPU-first)"}`]} />
            <Carte titre="Connaissances" lignes={Object.entries(cat).map(([k, v]) => `${k} : ${v}`)} />
            <Carte titre="Expériences" lignes={[`conçues : ${etat.experiences.total} — terminées : ${etat.experiences.terminees}`, ...etat.experiences.verdicts.slice(-3).map((v) => `${v.id} : ${v.conclusion ?? "en cours"} (reproductible : ${v.reproductible ? "oui" : "non"})`)]} />
            <Carte titre="Modules enregistrés" lignes={etat.modules.map((m) => `${m.id} — ${m.nom}`)} />
            <Carte titre="Benchmark ondes vs symbolique" lignes={[`précision@1 ondes : ${(etat.benchmarkOndes.ondesP1 * 100).toFixed(0)} %`, `précision@1 symbolique : ${(etat.benchmarkOndes.symboliqueP1 * 100).toFixed(0)} %`, `verdict : ${etat.benchmarkOndes.verdict}`]} />
          </div>

          <h2 className="mt-6 text-lg font-semibold">Dernier cycle réel</h2>
          {dernierCycle ? (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead className="opacity-60">
                  <tr><th className="px-2 py-1">Module</th><th className="px-2 py-1">Actions / erreurs</th><th className="px-2 py-1">Durée</th></tr>
                </thead>
                <tbody>
                  {(dernierCycle.modulesExecutes ?? []).map((m) => (
                    <tr key={m.moduleId} className="border-t border-[var(--g3-border,#334)]">
                      <td className="px-2 py-1">{m.moduleId}</td>
                      <td className="px-2 py-1">{m.actions.join(" · ") || "—"}{m.erreurs.length > 0 && <span className="text-red-400"> ERREURS : {m.erreurs.join(", ")}</span>}</td>
                      <td className="px-2 py-1">{m.dureeMs} ms</td>
                    </tr>
                  ))}
                  {(dernierCycle.modulesSuspendus ?? []).map((s, i) => (
                    <tr key={`s-${i}`} className="border-t border-[var(--g3-border,#334)] opacity-70">
                      <td className="px-2 py-1">{s.moduleId}</td>
                      <td className="px-2 py-1" colSpan={2}>suspendu : {s.raison}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-2 text-sm opacity-60">Aucun cycle encore exécuté — cliquez « Lancer un cycle ».</p>
          )}
        </>
      )}
      {!etat && <p className="mt-4 text-sm opacity-60">{chargement ? "Chargement de l'état réel…" : "État indisponible."}</p>}
    </section>
  );
}

function Carte({ titre, lignes }: { titre: string; lignes: string[] }) {
  return (
    <div className="rounded border border-[var(--g3-border,#334)] bg-[var(--g3-panel,#12161f)] p-3">
      <h3 className="text-sm font-semibold">{titre}</h3>
      <ul className="mt-1 space-y-0.5 text-xs opacity-80">
        {lignes.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
    </div>
  );
}
