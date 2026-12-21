"use client";

/**
 * VOIR EN DIRECT — supervision temps réel de ce que gen3 fait sur l'appareil.
 *
 * Le propriétaire regarde le flux d'écran de l'appareil contrôlé (PC Windows/
 * macOS/Linux via le client installé, ou téléphone Android via ADB — ~1 image/s,
 * même cadence que le moteur), suit le fil des actions et garde la main :
 *  - Pause / Reprendre / Stop (arrêt immédiat) ;
 *  - arrêt SUR une action : toute action sensible s'affiche AVANT exécution
 *    avec Approuver / Modifier / Refuser (HITL) ;
 *  - Modifier : édition des arguments de l'action en attente (coordonnées,
 *    texte, direction, touches…) puis validation → PATCH /actions/[id]/modify.
 *
 * Transport : relais HTTP interne du gateway (frames/latest, ~1 image/s) —
 * aucun WebSocket public requis, aucune frame persistée (TTL 30 s).
 */
import React from "react";
import { useVisionneuseRtc } from "@/components/live/use-visionneuse-rtc";

import type { LiveAction } from "@/lib/live/types";

interface FrameResponse {
  frame: { jpegBase64: string; width: number; height: number; timestamp: number; deviceId: string } | null;
  deviceKind?: "desktop" | "android";
  status?: string;
  pendingAction?: { actionId: string; action: LiveAction; createdAt: number } | null;
  inFlightAction?: { actionId: string; action: LiveAction } | null;
}

interface EntreeJournal {
  id: number;
  heure: string;
  type: "info" | "action" | "resultat" | "attente" | "erreur";
  texte: string;
}

const BADGE_APPAREIL: Record<"desktop" | "android", string> = {
  desktop: "🖥 Ordinateur (Windows/macOS/Linux)",
  android: "📱 Téléphone Android (ADB)",
};

/** Édite les champs d'une action selon son type — HITL concret sans JSON brut. */
function EditeurAction({ action, onValider, surAnnuler }: { action: LiveAction; onValider: (nouvelle: LiveAction) => void; surAnnuler: () => void }) {
  const [brouillon, setBrouillon] = React.useState<Record<string, string>>(() => {
    const champs: Record<string, string> = {};
    const source = action as unknown as Record<string, unknown>;
    for (const cle of ["x", "y", "fromX", "fromY", "toX", "toY", "amount", "ms", "durationMs", "text", "direction", "button"]) {
      if (source[cle] !== undefined) champs[cle] = String(source[cle]);
    }
    if (action.type === "keyboard.combo") champs.keys = action.keys.join(",");
    return champs;
  });
  const [erreur, setErreur] = React.useState("");

  const reconstruire = (): LiveAction | null => {
    try {
      const nombre = (cle: string, defaut?: number) => {
        const brut = brouillon[cle];
        if (brut === undefined || brut === "") return defaut;
        const valeur = Number(brut);
        if (!Number.isFinite(valeur)) throw new Error(`${cle} n'est pas un nombre`);
        return valeur;
      };
      switch (action.type) {
        case "mouse.move":
          return { type: "mouse.move", x: nombre("x", 0)!, y: nombre("y", 0)! };
        case "mouse.click":
          return { type: "mouse.click", button: (brouillon.button as "left" | "middle" | "right") ?? "left", x: nombre("x"), y: nombre("y") };
        case "mouse.drag":
          return { type: "mouse.drag", fromX: nombre("fromX", 0)!, fromY: nombre("fromY", 0)!, toX: nombre("toX", 0)!, toY: nombre("toY", 0)!, button: (brouillon.button as "left" | "middle" | "right") ?? "left", durationMs: nombre("durationMs", 400)! };
        case "mouse.scroll":
          return { type: "mouse.scroll", direction: (brouillon.direction as "up" | "down" | "left" | "right") ?? "down", amount: nombre("amount", 3)! };
        case "keyboard.type":
          return { type: "keyboard.type", text: brouillon.text ?? "" };
        case "keyboard.key":
          return { type: "keyboard.key", key: (action as { key: string }).key };
        case "keyboard.combo":
          return { type: "keyboard.combo", keys: (brouillon.keys ?? "").split(",").map((k) => k.trim()).filter(Boolean).slice(0, 4) };
        case "wait":
          return { type: "wait", ms: nombre("ms", 200)! };
        case "file.read":
          return { type: "file.read", path: (action as { path: string }).path };
        case "file.write":
          return { type: "file.write", path: (action as { path: string }).path, content: (action as { content: string }).content };
        default:
          return action;
      }
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Arguments invalides");
      return null;
    }
  };

  const champ = (cle: string, libelle: string, type = "text") => (
    <label className="block text-xs text-[var(--g3-muted)]">
      {libelle}
      <input
        type={type}
        value={brouillon[cle] ?? ""}
        onChange={(e) => setBrouillon((courant) => ({ ...courant, [cle]: e.target.value }))}
        className="g3-input mt-1 w-full text-xs"
      />
    </label>
  );

  return (
    <div className="mt-2 rounded-xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-3">
      <div className="text-xs font-semibold text-[var(--g3-info)]">Modifier l&apos;action avant validation</div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {action.type === "mouse.move" && (champ("x", "X (px)", "number"), champ("y", "Y (px)", "number"))}
        {action.type === "mouse.click" && (champ("x", "X (px)", "number"), champ("y", "Y (px)", "number"))}
        {action.type === "mouse.drag" && (champ("fromX", "Départ X", "number"), champ("fromY", "Départ Y", "number"), champ("toX", "Arrivée X", "number"), champ("toY", "Arrivée Y", "number"))}
        {action.type === "mouse.scroll" && (champ("direction", "Direction (up/down/left/right)"), champ("amount", "Pas", "number"))}
        {action.type === "keyboard.type" && champ("text", "Texte à taper")}
        {action.type === "keyboard.combo" && champ("keys", "Touches séparées par des virgules")}
        {action.type === "wait" && champ("ms", "Attente (ms)", "number")}
      </div>
      {erreur && <div className="mt-2 text-xs text-[var(--g3-danger-strong)]">{erreur}</div>}
      <div className="mt-3 flex gap-2">
        <button
          onClick={() => {
            const nouvelle = reconstruire();
            if (nouvelle) onValider(nouvelle);
          }}
          className="rounded-lg border border-[var(--g3-success-soft)] bg-[var(--g3-success-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--g3-success-strong)]"
        >
          Enregistrer et approuver
        </button>
        <button onClick={surAnnuler} className="rounded-lg border border-[var(--g3-border)] bg-[var(--g3-surface)] px-3 py-1.5 text-xs text-[var(--g3-muted)]">
          Annuler
        </button>
      </div>
    </div>
  );
}

export function LiveVisionDirecte({ sessionId, onFermer }: { sessionId: string; onFermer: () => void }) {
  const [frameSrc, setFrameSrc] = React.useState<string | null>(null);
  const [appareil, setAppareil] = React.useState<"desktop" | "android">("desktop");
  const [statut, setStatut] = React.useState<string>("");
  const [attente, setAttente] = React.useState<FrameResponse["pendingAction"]>(null);
  const [enVol, setEnVol] = React.useState<FrameResponse["inFlightAction"]>(null);
  const [journal, setJournal] = React.useState<EntreeJournal[]>([]);
  const [erreur, setErreur] = React.useState("");
  const [edition, setEdition] = React.useState(false);
  const [occupe, setOccupe] = React.useState(false);
  const imageRef = React.useRef<HTMLImageElement | null>(null);
  // Flux WebRTC temps réel (mission §4) : toggle utilisateur + viewerToken
  // (affiché à la création de session) — aucune connexion sans geste explicite.
  const [rtcActif, setRtcActif] = React.useState(false);
  const [urlGatewayRtc, setUrlGatewayRtc] = React.useState(process.env.NEXT_PUBLIC_GEN3IA_LIVE_GATEWAY_WS ?? "");
  const [viewerTokenRtc, setViewerTokenRtc] = React.useState("");
  const rtc = useVisionneuseRtc({ urlGateway: urlGatewayRtc, sessionId, viewerToken: viewerTokenRtc, active: rtcActif });
  const journalIdRef = React.useRef(0);
  const dernierStatutRef = React.useRef<string>("");

  const ajouter = React.useCallback((type: EntreeJournal["type"], texte: string) => {
    journalIdRef.current += 1;
    const heure = new Date().toLocaleTimeString("fr-FR", { hour12: false });
    setJournal((courant) => [{ id: journalIdRef.current, heure, type, texte }, ...courant].slice(0, 60));
  }, []);

  // Boucle de relevé : frame + état de session (~1 image/s, cadence moteur).
  React.useEffect(() => {
    let annule = false;
    let minuterie: ReturnType<typeof setTimeout> | undefined;
    const relever = async () => {
      try {
        const response = await fetch(`/api/live/sessions/${encodeURIComponent(sessionId)}/frames/latest`, { cache: "no-store" });
        const data = (await response.json().catch(() => ({}))) as FrameResponse & { error?: string };
        if (annule) return;
        if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
        setErreur("");
        if (data.frame) {
          setFrameSrc(`data:image/jpeg;base64,${data.frame.jpegBase64}`);
        }
        setAppareil(data.deviceKind ?? "desktop");
        setStatut(data.status ?? "");
        if (data.status && data.status !== dernierStatutRef.current) {
          if (dernierStatutRef.current) ajouter("info", `Session : ${dernierStatutRef.current} → ${data.status}`);
          dernierStatutRef.current = data.status;
        }
        // Action sensible qui APPARAIT → entrée de journal + arrêt d'édition obsolète.
        setAttente((precedente) => {
          const identique = precedente?.actionId === data.pendingAction?.actionId;
          if (!identique && data.pendingAction) {
            ajouter("attente", `Action sensible en attente : ${JSON.stringify(data.pendingAction.action).slice(0, 160)}`);
            setEdition(false);
          }
          return data.pendingAction ?? null;
        });
        setEnVol((precedente) => {
          const identique = precedente?.actionId === data.inFlightAction?.actionId;
          if (!identique && data.inFlightAction) ajouter("action", `Action en cours : ${JSON.stringify(data.inFlightAction.action).slice(0, 120)}`);
          return data.inFlightAction ?? null;
        });
      } catch (e) {
        if (!annule) setErreur(e instanceof Error ? e.message : "Relevé impossible");
      } finally {
        if (!annule) minuterie = setTimeout(relever, 1200);
      }
    };
    void relever();
    return () => {
      annule = true;
      if (minuterie) clearTimeout(minuterie);
    };
  }, [sessionId, ajouter]);

  const controler = async (action: "pause" | "resume" | "stop") => {
    setOccupe(true);
    try {
      const response = await fetch(`/api/live/sessions/${encodeURIComponent(sessionId)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Commande refusée");
      ajouter("info", action === "pause" ? "⏸ Pause demandée" : action === "resume" ? "▶ Reprendre demandé" : "⏹ Arrêt immédiat demandé");
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Commande impossible");
    } finally {
      setOccupe(false);
    }
  };

  const approuver = async (actionId: string) => {
    setOccupe(true);
    try {
      const response = await fetch(`/api/live/sessions/${encodeURIComponent(sessionId)}/actions/${actionId}/approve`, { method: "POST" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Approbation refusée");
      ajouter("resultat", "✅ Action approuvée — gen3 l'exécute");
      setAttente(null);
      setEdition(false);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Approbation impossible");
    } finally {
      setOccupe(false);
    }
  };

  const refuser = async (actionId: string) => {
    await controler("stop");
    ajouter("erreur", "Action refusée — session arrêtée");
    void actionId;
  };

  const enregistrerEtApprouver = async (actionId: string, nouvelle: LiveAction) => {
    setOccupe(true);
    try {
      const response = await fetch(`/api/live/sessions/${encodeURIComponent(sessionId)}/actions/${actionId}/modify`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: nouvelle }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Modification refusée");
      ajouter("resultat", "✏️ Action modifiée puis approuvée");
      setAttente(null);
      setEdition(false);
      const reponseApprove = await fetch(`/api/live/sessions/${encodeURIComponent(sessionId)}/actions/${actionId}/approve`, { method: "POST" });
      if (!reponseApprove.ok) {
        const dataApprove = (await reponseApprove.json().catch(() => ({}))) as { error?: string };
        throw new Error(dataApprove.error ?? "Approbation après modification refusée");
      }
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Modification impossible");
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[var(--g3-border)] bg-[var(--g3-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-pulse rounded-full bg-red-500 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-600" />
          </span>
          <span className="text-sm font-semibold">Voir en direct — {BADGE_APPAREIL[appareil]}</span>
          {statut && <span className="rounded-full border border-[var(--g3-border)] px-2 py-0.5 text-[11px] text-[var(--g3-muted)]">{statut}</span>}
        </div>
        <button onClick={onFermer} className="rounded-lg border border-[var(--g3-border)] px-3 py-1.5 text-xs text-[var(--g3-muted)] hover:bg-[var(--g3-elevated)]">
          Fermer la supervision
        </button>
      </div>

      {/* Flux d'écran de l'appareil contrôlé */}
      <div className="mt-3 overflow-hidden rounded-xl border border-[var(--g3-border)] bg-black/90">
        {frameSrc ? (
          // eslint-disable-next-line @next/next/no-img-element -- flux live ~1 image/s (src éphémère, TTL 30 s) : next/image optimiserait des frames jetables et casserait la lecture du flux
          <img ref={imageRef} src={frameSrc} alt="Écran de l'appareil contrôlé par gen3 en direct" className="mx-auto max-h-[420px] w-auto max-w-full" />
        ) : (
          <div className="flex h-48 items-center justify-center text-xs text-neutral-400">
            En attente du flux de l&apos;appareil (le client installé doit être connecté — ~1 image/s)…
          </div>
        )}
      </div>
      <p className="mt-1 text-[10px] text-[var(--g3-faint)]">
        Flux éphémère : rien n&apos;est enregistré (TTL 30 s), même cadence que le moteur de vision.
      </p>

      {/* Flux WebRTC temps réel (mission §4) — média pair à pair, signalisation gateway */}
      <details className="mt-2 rounded-xl border border-[var(--g3-border)] bg-[var(--g3-elevated)] p-3">
        <summary className="cursor-pointer text-xs font-semibold">
          Flux RTC temps réel (H.264 matériel Android) {rtc.phase !== "desactive" && <span className="ml-1 rounded-full border border-[var(--g3-border)] px-2 py-0.5 text-[10px] text-[var(--g3-muted)]">{rtc.phase}</span>}
        </summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <input
            value={urlGatewayRtc}
            onChange={(e) => setUrlGatewayRtc(e.target.value)}
            placeholder="wss://…:8787 (gateway live)"
            className="rounded border border-[var(--g3-border)] bg-[var(--g3-surface)] px-2 py-1.5 text-xs"
          />
          <input
            value={viewerTokenRtc}
            onChange={(e) => setViewerTokenRtc(e.target.value)}
            placeholder="viewerToken (affiché à la création)"
            className="rounded border border-[var(--g3-border)] bg-[var(--g3-surface)] px-2 py-1.5 text-xs"
          />
        </div>
        <button
          onClick={() => setRtcActif((v) => !v)}
          className={"mt-2 rounded-lg px-3 py-1.5 text-xs font-semibold " + (rtcActif ? "border border-[var(--g3-danger-soft)] text-[var(--g3-danger-strong)]" : "border border-[var(--g3-success-soft)] text-[var(--g3-success-strong)]")}
        >
          {rtcActif ? "Couper le flux RTC" : "Activer le flux RTC"}
        </button>
        <video ref={rtc.videoRef} autoPlay playsInline muted className="mt-2 max-h-[420px] w-full rounded-lg bg-black/90" />
        <p className="mt-1 text-[10px] text-[var(--g3-faint)]">{rtc.message}</p>
      </details>

      {/* Contrôles directs */}
      <div className="mt-3 flex flex-wrap gap-2">
        <button disabled={occupe} onClick={() => controler("pause")} className="rounded-lg border border-[var(--g3-warning-soft)] bg-[var(--g3-warning-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--g3-warning-strong)]">
          ⏸ Pause
        </button>
        <button disabled={occupe} onClick={() => controler("resume")} className="rounded-lg border border-[var(--g3-success-soft)] bg-[var(--g3-success-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--g3-success-strong)]">
          ▶ Reprendre
        </button>
        <button disabled={occupe} onClick={() => controler("stop")} className="rounded-lg border border-[var(--g3-danger-soft)] bg-[var(--g3-danger-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--g3-danger-strong)]">
          ⏹ Arrêter gen3
        </button>
      </div>

      {erreur && <div className="mt-3 rounded-xl border border-[var(--g3-danger-soft)] bg-[var(--g3-danger-soft)] p-3 text-xs text-[var(--g3-danger-strong)]">{erreur}</div>}

      {/* Action sensible : approuver / modifier / refuser */}
      {attente && (
        <div className="mt-3 rounded-xl border border-[var(--g3-warning-soft)] bg-[var(--g3-warning-soft)] p-3">
          <div className="text-xs font-semibold text-[var(--g3-warning-strong)]">Action sensible — gen3 attend votre validation</div>
          <div className="mt-1 font-mono text-[11px] text-[var(--g3-warning-strong)]">{JSON.stringify(attente.action)}</div>
          {!edition ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <button disabled={occupe} onClick={() => approuver(attente.actionId)} className="rounded-lg border border-[var(--g3-success-soft)] bg-[var(--g3-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--g3-success-strong)]">
                ✅ Approuver
              </button>
              <button disabled={occupe} onClick={() => setEdition(true)} className="rounded-lg border border-[var(--g3-border)] bg-[var(--g3-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--g3-info)]">
                ✏️ Modifier l&apos;action
              </button>
              <button disabled={occupe} onClick={() => refuser(attente.actionId)} className="rounded-lg border border-[var(--g3-danger-soft)] bg-[var(--g3-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--g3-danger-strong)]">
                ✖ Refuser et arrêter
              </button>
            </div>
          ) : (
            <EditeurAction action={attente.action} onValider={(nouvelle) => void enregistrerEtApprouver(attente.actionId, nouvelle)} surAnnuler={() => setEdition(false)} />
          )}
        </div>
      )}

      {enVol && (
        <div className="mt-3 rounded-xl border border-[var(--g3-secondary-soft)] bg-[var(--g3-secondary-soft)] p-3 text-xs text-[var(--g3-info)]">
          Action en cours (résultat inconnu après interruption) — utilisez « Réessayer » depuis la liste des sessions.
        </div>
      )}

      {/* Fil des actions */}
      <div className="mt-3 max-h-56 overflow-y-auto rounded-xl border border-[var(--g3-border)] bg-[var(--g3-elevated)] p-3">
        <div className="text-xs font-semibold text-[var(--g3-muted)]">Fil des actions</div>
        {journal.length === 0 ? (
          <div className="mt-2 text-[11px] text-[var(--g3-faint)]">Rien à signaler pour l&apos;instant.</div>
        ) : (
          <ul className="mt-2 space-y-1">
            {journal.map((entree) => (
              <li key={entree.id} className="text-[11px] leading-5 text-[var(--g3-text-secondary)]">
                <span className="text-[var(--g3-faint)]">{entree.heure}</span> — {entree.texte}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
