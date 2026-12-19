"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * CONSOLE COGNITIVE GCKE — interface administrateur (Partie 11).
 *
 * Toutes les données affichées proviennent des API RÉELLES
 * (/api/knowledge/*) — aucun chiffre écrit en dur (règle d'honnêteté du
 * dépôt, cf. app/capacites). Sections : Cognitive Overview, Knowledge
 * Library, Acquisition & Learning Activity, Verification Center, Knowledge
 * Graph, Memory Explorer, Expert Models, Performance Analytics, Security
 * Center (regroupées en onglets pour un seul chargement léger).
 *
 * Accès : session administrateur Gen3ia requise (les API vérifient).
 */

type Onglet = "overview" | "bibliotheque" | "acquisition" | "verification" | "graphe" | "memoire" | "experts" | "performance" | "securite";

const ONGLETS: Array<{ id: Onglet; label: string }> = [
  { id: "overview", label: "Vue cognitive" },
  { id: "bibliotheque", label: "Bibliothèque" },
  { id: "acquisition", label: "Acquisition & apprentissage" },
  { id: "verification", label: "Vérification" },
  { id: "graphe", label: "Graphe" },
  { id: "memoire", label: "Mémoire privée" },
  { id: "experts", label: "Modèles experts" },
  { id: "performance", label: "Performance" },
  { id: "securite", label: "Sécurité" },
];

interface Santé {
  moteur: string;
  connaissances: { candidates: number; corroborées: number; vérifiées: number; disputées: number; obsolètes: number; total: number };
  pipeline: { tachesAttente: number; deadLetter: number };
  memoireRamMo: number;
  performance?: { latencesMoyennesMs: Record<string, number>; dernièreRam?: { rssMo: number; heapMo: number } };
}

interface RésultatCherche {
  id: string;
  sujet: string;
  predicat: string;
  objet: string;
  statut: string;
  confiance: number;
  fraicheur: number;
  domaine: string;
  sources: string[];
  contexte: string;
  scores: { bm25: number; vectoriel: number; graphe: number; final: number };
}

const couleurStatut: Record<string, string> = {
  verified: "bg-emerald-100 text-emerald-800",
  corroborated: "bg-sky-100 text-sky-800",
  candidate: "bg-amber-100 text-amber-800",
  disputed: "bg-rose-100 text-rose-800",
  outdated: "bg-zinc-200 text-zinc-700",
  rejected: "bg-zinc-200 text-zinc-600",
};

export default function ConsoleCognitivePage() {
  const [onglet, setOnglet] = useState<Onglet>("overview");
  const [santé, setSanté] = useState<Santé | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const chargerSanté = useCallback(async () => {
    try {
      const r = await fetch("/api/knowledge/health", { cache: "no-store" });
      if (!r.ok) throw new Error((await r.json())?.erreur?.message ?? `HTTP ${r.status}`);
      setSanté(await r.json());
      setErreur(null);
    } catch (e) {
      setErreur((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void chargerSanté();
    const minuteur = setInterval(() => void chargerSanté(), 30000);
    return () => clearInterval(minuteur);
  }, [chargerSanté]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-bold">Console cognitive — GCKE</h1>
        <p className="mt-1 text-sm text-zinc-600">
          GEN3IA Cognitive Knowledge Engine — moteur {santé?.moteur ?? "…"} · connaissances universelles vérifiées, pipeline autonome, mémoire privée isolée.
        </p>
      </header>

      {erreur ? (
        <div className="mb-6 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          API cognitive : {erreur} — connectez-vous avec un compte administrateur Gen3ia.
        </div>
      ) : null}

      <nav className="mb-6 flex flex-wrap gap-2">
        {ONGLETS.map((o) => (
          <button
            key={o.id}
            onClick={() => setOnglet(o.id)}
            className={`rounded-full px-3 py-1.5 text-sm transition ${onglet === o.id ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}
          >
            {o.label}
          </button>
        ))}
      </nav>

      {onglet === "overview" ? <VueOverview santé={santé} /> : null}
      {onglet === "bibliotheque" ? <OngletBibliothèque /> : null}
      {onglet === "acquisition" ? <OngletAcquisition /> : null}
      {onglet === "verification" ? <OngletVérification /> : null}
      {onglet === "graphe" ? <OngletGraphe /> : null}
      {onglet === "memoire" ? <OngletMémoire /> : null}
      {onglet === "experts" ? <OngletExperts /> : null}
      {onglet === "performance" ? <OngletPerformance santé={santé} /> : null}
      {onglet === "securite" ? <OngletSécurité /> : null}
    </main>
  );
}

function VueOverview({ santé }: { santé: Santé | null }) {
  if (!santé) return <p className="text-sm text-zinc-500">Chargement des compteurs réels…</p>;
  const c = santé.connaissances;
  const cases = [
    { label: "Vérifiées (3+ sources indépendantes)", valeur: c.vérifiées, classe: "bg-emerald-50 text-emerald-900" },
    { label: "Corroborées (2 sources)", valeur: c.corroborées, classe: "bg-sky-50 text-sky-900" },
    { label: "Candidates (1 source — en attente)", valeur: c.candidates, classe: "bg-amber-50 text-amber-900" },
    { label: "Contestées (conflits ouverts)", valeur: c.disputées, classe: "bg-rose-50 text-rose-900" },
    { label: "Périmées (conservées)", valeur: c.obsolètes, classe: "bg-zinc-100 text-zinc-700" },
    { label: "Tâches en attente / dead-letter", valeur: `${santé.pipeline.tachesAttente} / ${santé.pipeline.deadLetter}`, classe: "bg-indigo-50 text-indigo-900" },
  ];
  return (
    <section>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {cases.map((k) => (
          <div key={k.label} className={`rounded-xl p-4 ${k.classe}`}>
            <div className="text-2xl font-bold">{k.valeur}</div>
            <div className="mt-1 text-xs opacity-80">{k.label}</div>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-zinc-500">
        RAM du processus : {santé.memoireRamMo} Mo (budget VPS 2 Go — le worker est un processus séparé borné à 256 Mo de heap).
      </p>
    </section>
  );
}

function OngletBibliothèque() {
  const [requête, setRequête] = useState("");
  const [résultats, setRésultats] = useState<RésultatCherche[] | null>(null);
  const [occupation, setOccupation] = useState(false);

  const chercher = async () => {
    setOccupation(true);
    try {
      const r = await fetch("/api/knowledge/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requete: requête }),
      });
      const corps = await r.json();
      setRésultats(corps.résultats ?? []);
    } finally {
      setOccupation(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex gap-2">
        <input
          value={requête}
          onChange={(e) => setRequête(e.target.value)}
          placeholder="Recherche hybride (BM25 + vectoriel + graphe)…"
          className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
        />
        <button onClick={chercher} disabled={occupation} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white disabled:opacity-50">
          {occupation ? "…" : "Chercher"}
        </button>
      </div>
      {résultats?.length === 0 ? <p className="text-sm text-zinc-500">Aucun résultat — preuves insuffisantes sur ce sujet.</p> : null}
      {résultats?.map((r) => (
        <article key={r.id} className="rounded-xl border border-zinc-200 p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`rounded-full px-2 py-0.5 text-xs ${couleurStatut[r.statut] ?? "bg-zinc-100"}`}>{r.statut}</span>
            <strong>{r.sujet}</strong>
            <span className="text-zinc-500">--{r.predicat}--&gt;</span>
            <strong>{r.objet}</strong>
            <span className="ml-auto text-xs text-zinc-400">confiance {r.confiance} · fraîcheur {r.fraicheur} · RRF {r.scores.final}</span>
          </div>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-zinc-50 p-2 text-xs text-zinc-700">{r.contexte}</pre>
        </article>
      ))}
    </section>
  );
}

function OngletAcquisition() {
  const [url, setUrl] = useState("");
  const [tacheId, setTacheId] = useState<string | null>(null);
  const [étatTache, setÉtatTache] = useState<string | null>(null);

  const apprendre = async () => {
    const r = await fetch("/api/knowledge/learn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sourceUrl: url }) });
    const corps = await r.json();
    setTacheId(corps.tacheId ?? null);
    if (corps.erreur) setÉtatTache(corps.erreur.message);
  };

  const rafraîchir = async () => {
    if (!tacheId) return;
    const r = await fetch(`/api/knowledge/jobs/${tacheId}`);
    const corps = await r.json();
    setÉtatTache(corps.tache ? `${corps.tache.etat} — essais ${corps.tache.essais}/${corps.tache.maxEssais}${corps.tache.erreur ? ` — ${corps.tache.erreur}` : ""}` : null);
  };

  return (
    <section className="space-y-4">
      <div className="flex gap-2">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://exemple.org/page-à-apprendre" className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm" />
        <button onClick={apprendre} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white">Enfiler l&apos;acquisition</button>
      </div>
      {tacheId ? (
        <div className="rounded-xl border border-zinc-200 p-3 text-sm">
          Tâche <code className="text-xs">{tacheId}</code>
          <button onClick={rafraîchir} className="ml-3 rounded bg-zinc-100 px-2 py-1 text-xs">Rafraîchir</button>
          {étatTache ? <p className="mt-2 text-xs text-zinc-600">{étatTache}</p> : null}
        </div>
      ) : null}
      <p className="text-xs text-zinc-500">
        Le pipeline est idempotent (re-ingérer ne duplique pas), relance avec backoff exponentiel, envoie en dead-letter après 4 échecs, et plafonne les acquisitions (budget horaire GCKE_BUDGET_ACQUISITIONS_HEURE).
      </p>
    </section>
  );
}

function OngletVérification() {
  const [sujet, setSujet] = useState("");
  const [résultat, setRésultat] = useState<string | null>(null);

  const vérifier = async () => {
    const r = await fetch("/api/knowledge/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sujet }) });
    const corps = await r.json();
    setRésultat(JSON.stringify(corps, null, 2).slice(0, 3000));
  };

  return (
    <section className="space-y-4">
      <div className="flex gap-2">
        <input value={sujet} onChange={(e) => setSujet(e.target.value)} placeholder="Sujet à re-vérifier (multi-sources, conflits, fraîcheur)" className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm" />
        <button onClick={vérifier} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white">Vérifier</button>
      </div>
      {résultat ? <pre className="overflow-x-auto rounded-xl bg-zinc-50 p-3 text-xs">{résultat}</pre> : null}
    </section>
  );
}

function OngletGraphe() {
  const [sujet, setSujet] = useState("");
  const [cible, setCible] = useState("");
  const [sortie, setSortie] = useState<string | null>(null);

  const explorer = async (mode: "voisinage" | "chemin") => {
    const r = await fetch("/api/knowledge/relations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sujet, cible, mode }) });
    const corps = await r.json();
    setSortie(JSON.stringify(corps, null, 2).slice(0, 3000));
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <input value={sujet} onChange={(e) => setSujet(e.target.value)} placeholder="Concept de départ" className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm sm:w-auto" />
        <input value={cible} onChange={(e) => setCible(e.target.value)} placeholder="Concept cible (chemin)" className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm sm:w-auto" />
        <button onClick={() => explorer("voisinage")} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white">Voisinage</button>
        <button onClick={() => explorer("chemin")} className="rounded-lg bg-zinc-100 px-4 py-2 text-sm">Chemin (BFS)</button>
      </div>
      {sortie ? <pre className="overflow-x-auto rounded-xl bg-zinc-50 p-3 text-xs">{sortie}</pre> : null}
    </section>
  );
}

function OngletMémoire() {
  const [userId, setUserId] = useState("");
  const [contenu, setContenu] = useState("");
  const [sortie, setSortie] = useState<string | null>(null);

  const lister = async () => {
    const r = await fetch(`/api/knowledge/memory?userId=${encodeURIComponent(userId)}`);
    const corps = await r.json();
    setSortie(JSON.stringify(corps, null, 2).slice(0, 3000));
  };
  const ajouter = async () => {
    const r = await fetch("/api/knowledge/memory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, type: "semantique", contenu }) });
    setSortie(JSON.stringify(await r.json(), null, 2));
  };

  return (
    <section className="space-y-4">
      <p className="text-xs text-zinc-500">Mémoire PRIVÉE par utilisateur — jamais mixée au corpus universel (garantie testée). L&apos;isolation est refusée hors propriétaire.</p>
      <div className="flex flex-wrap gap-2">
        <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="userId" className="rounded-lg border border-zinc-300 px-3 py-2 text-sm" />
        <input value={contenu} onChange={(e) => setContenu(e.target.value)} placeholder="Contenu à mémoriser" className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm sm:w-auto" />
        <button onClick={ajouter} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white">Mémoriser</button>
        <button onClick={lister} className="rounded-lg bg-zinc-100 px-4 py-2 text-sm">Lister</button>
      </div>
      {sortie ? <pre className="overflow-x-auto rounded-xl bg-zinc-50 p-3 text-xs">{sortie}</pre> : null}
    </section>
  );
}

function OngletExperts() {
  const [tâche, setTâche] = useState("recherche");
  const [difficulté, setDifficulté] = useState(0.5);
  const [ram, setRam] = useState(600);
  const [sortie, setSortie] = useState<string | null>(null);

  const sélectionner = async () => {
    const r = await fetch("/api/knowledge/experts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tâche, difficulté, ramDisponibleMo: ram }) });
    setSortie(JSON.stringify(await r.json(), null, 2).slice(0, 2000));
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input value={tâche} onChange={(e) => setTâche(e.target.value)} placeholder="tâche" className="rounded-lg border border-zinc-300 px-3 py-2 text-sm" />
        <label className="text-xs text-zinc-600">difficulté</label>
        <input type="range" min={0} max={1} step={0.1} value={difficulté} onChange={(e) => setDifficulté(Number(e.target.value))} />
        <label className="text-xs text-zinc-600">RAM dispo (Mo)</label>
        <input type="number" value={ram} onChange={(e) => setRam(Number(e.target.value))} className="w-24 rounded border border-zinc-300 px-2 py-1 text-sm" />
        <button onClick={sélectionner} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-white">Sélectionner</button>
      </div>
      {sortie ? <pre className="overflow-x-auto rounded-xl bg-zinc-50 p-3 text-xs">{sortie}</pre> : null}
    </section>
  );
}

function OngletPerformance({ santé }: { santé: Santé | null }) {
  return (
    <section className="space-y-3 text-sm">
      <div className="rounded-xl border border-zinc-200 p-4">
        <h3 className="font-semibold">Ressources du processus (mesures réelles)</h3>
        <p className="mt-1 text-zinc-600">RSS : {santé?.performance?.dernièreRam?.rssMo ?? santé?.memoireRamMo ?? "?"} Mo · heap : {santé?.performance?.dernièreRam?.heapMo ?? "?"} Mo</p>
      </div>
      <div className="rounded-xl border border-zinc-200 p-4">
        <h3 className="font-semibold">Latences moyennes des opérations cognitives</h3>
        {santé?.performance?.latencesMoyennesMs && Object.keys(santé.performance.latencesMoyennesMs).length > 0 ? (
          <ul className="mt-2 space-y-1">
            {Object.entries(santé.performance.latencesMoyennesMs).map(([op, ms]) => (
              <li key={op} className="flex justify-between text-zinc-600">
                <span>{op}</span>
                <span>{ms} ms</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-zinc-500">Aucune opération mesurée depuis le démarrage du processus — lancez une recherche puis revenez.</p>
        )}
      </div>
    </section>
  );
}

function OngletSécurité() {
  const [sortie, setSortie] = useState<string | null>(null);

  const inspecter = async () => {
    // Inspecte la fiabilité des sources + les événements de sécurité réels.
    const r = await fetch("/api/knowledge/health");
    const santé = await r.json();
    setSortie(JSON.stringify({ pipeline: santé.pipeline, connaissances: santé.connaissances, note: "Les injections détectées abaissent la fiabilité de la source (visible via /api/knowledge/sources/{id}) ; les affirmations d'une source dégradée restent candidates jusqu'à corroboration indépendante." }, null, 2));
  };

  return (
    <section className="space-y-3">
      <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-600">
        <li>Isolation : mémoire privée filtrée par userId à chaque lecture (testée — accès cross-utilisateur refusé).</li>
        <li>Injection de prompts : motifs FR/EN détectés à l&apos;acquisition ET sur les questions (mobilisation refusée).</li>
        <li>Empoisonnement : source injectrice dégradée ; ses affirmations restent candidates (jamais publiées directes).</li>
        <li>Secrets : redaction automatique avant stockage (clés API, tokens, PEM).</li>
        <li>Contenu externe : clôturé (SOURCE_EXTERNE, execution interdite) avant injection dans un agent.</li>
      </ul>
      <button onClick={inspecter} className="rounded-lg bg-zinc-100 px-4 py-2 text-sm">Inspecter l&apos;état</button>
      {sortie ? <pre className="overflow-x-auto rounded-xl bg-zinc-50 p-3 text-xs">{sortie}</pre> : null}
    </section>
  );
}
