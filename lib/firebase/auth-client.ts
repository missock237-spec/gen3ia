"use client";

/**
 * ADAPTATEUR D'IDENTITÉ — CONNEXION COGNITIVE.
 *
 * L'ancien système d'authentification (Firebase Auth : e-mail/mot de
 * passe, Google, GitHub, réinitialisation) a été SUPPRIMÉ du projet.
 * La seule voie d'authentification est le défi cognitif
 * (lib/connexion-cognitive) : la session est posée par le serveur au
 * moment où le défi est résolu.
 *
 * Ce module conserve l'INTERFACE historique (authFetch, useAuth,
 * useSessionAvailable, sonde dédupliquée…) pour les composants qui
 * consomment l'état de session — mais il ne contient PLUS AUCUNE
 * logique de connexion par identifiants.
 */

import { useEffect, useState } from "react";

/* --------------------------- État d'identité --------------------------- */

export interface UtilisateurCognitif {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

export interface AuthState {
  user: UtilisateurCognitif | null;
  loading: boolean;
}

/** Réponse de la sonde GET /api/auth/session (serveur). */
interface SessionServeur {
  authenticated?: boolean;
  user?: { uid?: string; name?: string | null } | null;
}

export function useAuth(): AuthState {
  const [user, setUser] = useState<UtilisateurCognitif | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let annule = false;
    void (async () => {
      try {
        const rep = await fetch("/api/auth/session", { cache: "no-store", signal: AbortSignal.timeout(12_000) });
        if (rep.ok) {
          const corps = (await rep.json()) as SessionServeur;
          if (!annule && corps.authenticated && corps.user?.uid) {
            setUser({ uid: corps.user.uid, displayName: corps.user.name ?? null, email: null, photoURL: null });
          }
        }
      } catch {
        /* réseau : reste non connecté */
      }
      if (!annule) setLoading(false);
    })();
    return () => {
      annule = true;
    };
  }, []);

  return { user, loading };
}

/* --------------------------- Jeton cognitif --------------------------- */

const CLE_JETON = "gen3ia-jeton-cognitif";

/** Le jeton d'accès émis après un défi réussi (1 h). */
export function jetonCognitif(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(CLE_JETON);
}

/* --------------------------- Sonde de session dédupliquée --------------------------- */

export interface SessionProbeResult {
  ok: boolean;
  status: number;
}

const SESSION_PROBE_TTL_MS = 60_000;

let sondeSession: { at: number; promesse: Promise<SessionProbeResult> } | null = null;

function executerSondeSession(): Promise<SessionProbeResult> {
  return (async () => {
    let dernierStatus = 0;
    for (let essai = 1; essai <= 2; essai++) {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store", signal: AbortSignal.timeout(12_000) });
        dernierStatus = response.status;
        if (response.ok) return { ok: true, status: response.status };
        if (response.status < 500) {
          if (essai < 2) await attendre(500);
          else return { ok: false, status: response.status };
        }
      } catch {
        /* réseau : reprise utile si la panne est transitoire */
      }
      if (essai < 2) await attendre(600);
    }
    return { ok: false, status: dernierStatus };
  })();
}

/** Sonde la session serveur (réponse partagée par onglet, fenêtre 60 s). */
export async function sonderSessionServeur(force = false): Promise<SessionProbeResult> {
  const now = Date.now();
  if (!force && sondeSession && now - sondeSession.at < SESSION_PROBE_TTL_MS) {
    return sondeSession.promesse;
  }
  const promesse = executerSondeSession();
  sondeSession = { at: now, promesse };
  return promesse;
}

/** Invalide la sonde partagée (après un défi réussi ou un logout). */
export function invalidateSessionProbe(): void {
  sondeSession = null;
}

/** Session présente ? true / false / null (indéterminé). */
export function useSessionAvailable(): boolean | null {
  const { user, loading } = useAuth();
  const [serverSession, setServerSession] = useState<boolean | null>(null);

  useEffect(() => {
    if (user) {
      setServerSession(null);
      return;
    }
    if (loading) return;
    let cancelled = false;
    void sonderSessionServeur().then((resultat) => {
      if (!cancelled) setServerSession(resultat.ok);
    });
    return () => {
      cancelled = true;
    };
  }, [user, loading]);

  if (user) return true;
  if (loading) return null;
  return serverSession;
}

/* --------------------------- fetch authentifié --------------------------- */

export interface AuthFetchOptions {
  timeoutMs?: number;
  retry?: boolean;
}

/** Lit un corps JSON sans jamais lever. */
export async function readJsonSafely<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function fetchUneFois(input: RequestInfo | URL, init: RequestInit | undefined, opts: AuthFetchOptions | undefined): Promise<Response> {
  const signal = opts?.timeoutMs
    ? (init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(opts.timeoutMs)]) : AbortSignal.timeout(opts.timeoutMs))
    : init?.signal;

  // Jeton cognitif en Bearer (émis après un défi réussi) ; le cookie de
  // session signé reste la source de vérité de secours côté serveur.
  const token = jetonCognitif();
  if (token) {
    const headers = new Headers(init?.headers ?? undefined);
    if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
    return fetch(input, { ...init, headers, signal, credentials: init?.credentials ?? "same-origin" });
  }
  return fetch(input, { ...init, signal, credentials: init?.credentials ?? "same-origin" });
}

/**
 * fetch authentifié de la plateforme : jeton cognitif en Bearer si
 * présent, sinon cookie de session. Retry (1x) sur 502/503/504 pour les
 * verbes idempotents. Aucune référence au SDK Firebase.
 */
export async function authFetch(input: RequestInfo | URL, init?: RequestInit, opts?: AuthFetchOptions): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const idempotent = method === "GET" || method === "HEAD";
  const peutRetenter = opts?.retry ?? idempotent;
  try {
    const response = await fetchUneFois(input, init, opts);
    if (peutRetenter && (response.status === 502 || response.status === 503 || response.status === 504)) {
      await attendre(500);
      return fetchUneFois(input, init, opts);
    }
    return response;
  } catch (error) {
    if (opts?.timeoutMs && error instanceof DOMException && error.name === "TimeoutError") throw error;
    if (init?.signal?.aborted) throw error;
    if (!peutRetenter) throw error;
    await attendre(500);
    return fetchUneFois(input, init, opts);
  }
}

/* --------------------------- Déconnexion / redirections --------------------------- */

/** Ferme la session serveur et purge l'état cognitif local. */
export async function logout(): Promise<void> {
  try {
    await fetch("/api/auth/session", { method: "DELETE" });
  } catch {
    /* le cookie expire de toute façon */
  }
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(CLE_JETON);
    window.localStorage.removeItem("gen3ia-compte-cognitif");
    invalidateSessionProbe();
  }
}

/** N'accepte qu'un chemin interne relatif (« /… ») — bloque les URL externes. */
export function sanitizeRedirect(target?: string | null): string | null {
  if (!target) return null;
  if (!target.startsWith("/") || target.startsWith("//")) return null;
  try {
    const base = "https://gen3ia.internal";
    if (new URL(target, base).origin !== base) return null;
  } catch {
    return null;
  }
  return target;
}

/** Lit le paramètre ?next= de l'URL courante (côté client). */
export function readNextRedirect(): string | null {
  if (typeof window === "undefined") return null;
  return sanitizeRedirect(new URLSearchParams(window.location.search).get("next"));
}

/** Messages d'erreur utilisateur (codes cognitifs + réseau). */
export function traduireErreurAuth(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = String((error as { message: unknown }).message);
    if (message.includes("Failed to fetch") || message.includes("NetworkError")) return "Serveur injoignable — vérifiez votre connexion.";
    if (message.includes("timeout") || message.includes("Timeout")) return "Délai dépassé — relancez le défi cognitif.";
    return message;
  }
  return "Erreur inconnue — relancez le défi cognitif.";
}

function attendre(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
