"use client";

import { useEffect, useRef, useState } from "react";

/**
 * PAGE LIVE ORDINATEUR — l&apos;utilisateur voit CE QUE gen3 FAIT en temps réel
 * : chaque capture observée, chaque décision planifiée, chaque verdict de
 * garde (destructive refusée sans confirmation) et chaque résultat. Les
 * actions destructives en attente confirment depuis ICI via le pont.
 */
type Evenement = {
  type: string;
  session?: string;
  texte?: string;
  description?: string;
  tailleOctets?: number;
  detail?: string;
  autorisee?: boolean;
  justification?: string;
  bilan?: string;
  action?: { type: string; params?: Record<string, string | number> };
};

const ETIQUETTES: Record<string, string> = {
  consigne: "📥 Consigne reçue",
  capture: "🖥️ Capture d'écran observée",
  decision: "🧠 Décision planifiée",
  verdict: "🛡️ Verdict de la garde",
  resultat: "⚙️ Action exécutée",
  fin: "✅ Fin de consigne",
  connecte: "🔌 Pont connecté",
  indisponible: "⚠️ Pont absent",
  audit: "📜 Journal d'audit",
};

export default function PageOrdinateur() {
  const [evenements, setEvenements] = useState<Evenement[]>([]);
  const [consigne, setConsigne] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const basDePage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const source = new EventSource("/api/ordinateur/flux");
    source.onmessage = (m) => {
      const e = JSON.parse(m.data) as Evenement;
      setEvenements((precedents) => [...precedents.slice(-199), e]);
      if (basDePage.current) basDePage.current.scrollIntoView({ behavior: "smooth" });
    };
    source.onerror = () => source.close();
    return () => source.close();
  }, []);

  async function envoyerConsigne() {
    if (!consigne.trim() || envoi) return;
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await fetch("/api/ordinateur/consigne", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consigne: consigne.trim() }),
      });
      const j = (await r.json()) as { ok: boolean; detail?: string };
      if (!j.ok) setErreur(j.detail ?? "échec de la consigne");
    } catch {
      setErreur("serveur injoignable");
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <main style={{ maxWidth: 920, margin: "0 auto", padding: "clamp(1rem, 4vw, 2.5rem)", fontFamily: "system-ui, sans-serif" }}>
      <h1 style={{ fontSize: "clamp(1.5rem, 5vw, 2.2rem)" }}>Ordinateur — gen3 aux commandes, en direct</h1>
      <p style={{ opacity: 0.8, lineHeight: 1.6 }}>
        gen3 observe l&apos;écran de votre machine via le pont local, planifie chaque action, la passe à la
        garde — les actions destructives exigent votre confirmation, jamais d&apos;automatisme — puis l&apos;exécute
        par le pont. Tout ce flux est visible ici pendant qu&apos;il se produit.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "1rem 0" }}>
        <input
          value={consigne}
          onChange={(e) => setConsigne(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && envoyerConsigne()}
          placeholder="Ex. : recherche carte graphique pas chère"
          style={{ flex: "1 1 320px", padding: "0.7rem 1rem", borderRadius: 10, border: "1px solid #ccc", fontSize: "1rem" }}
        />
        <button
          onClick={envoyerConsigne}
          disabled={envoi || !consigne.trim()}
          style={{ padding: "0.7rem 1.4rem", borderRadius: 10, border: "none", background: envoi ? "#999" : "#2563eb", color: "#fff", fontSize: "1rem", cursor: envoi ? "wait" : "pointer" }}
        >
          {envoi ? "en cours…" : "Envoyer à gen3"}
        </button>
      </div>
      {erreur && <p style={{ color: "#b91c1c" }}>{erreur}</p>}
      <div style={{ border: "1px solid #e5e7eb", borderRadius: 12, padding: "1rem", minHeight: 300, background: "#fafafa" }}>
        {evenements.length === 0 && <p style={{ opacity: 0.6 }}>En attente d&apos;événements… (connectez le pont local)</p>}
        {evenements.map((e, i) => (
          <div key={i} style={{ padding: "0.5rem 0", borderBottom: "1px dashed #e5e7eb", lineHeight: 1.5 }}>
            <strong>{ETIQUETTES[e.type] ?? e.type}</strong>
            {e.texte && <span> — « {e.texte} »</span>}
            {e.description && <span> — {e.description} ({e.tailleOctets} octets)</span>}
            {e.action && <span> — {e.action.type} {e.action.params ? JSON.stringify(e.action.params) : ""}</span>}
            {e.justification && <span style={{ opacity: 0.7 }}> — {e.justification}</span>}
            {typeof e.autorisee === "boolean" && (
              <span style={{ color: e.autorisee ? "#15803d" : "#b91c1c" }}> — {e.autorisee ? "autorisée" : "REFUSÉE"}{e.detail ? ` : ${e.detail}` : ""}</span>
            )}
            {e.detail && typeof e.autorisee !== "boolean" && <span> — {e.detail}</span>}
            {e.bilan && <span> — {e.bilan}</span>}
          </div>
        ))}
        <div ref={basDePage} />
      </div>
    </main>
  );
}
