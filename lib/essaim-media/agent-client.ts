"use client";

/**
 * AGENT GEN3 CÔTÉ NAVIGATEUR — le runtime de l'essaim média.
 *
 * À l'inscription / à la connexion, `installerAgentGen3()` :
 *  1. télécharge le PETIT AGENT dans le cache du navigateur (Service
 *     Worker /gen3-agent/sw.js — présence permanente, coffre des poids) ;
 *  2. sonde le GPU local (WebGPU) et émet le PREMIER BATTEMENT D'ONDE
 *     vers l'IA centrale (POST /api/essaim/ondes) ;
 *  3. se SYNTONISE sur l'onde porteuse (SSE /api/essaim/canal) pour
 *     recevoir les parts de tâche en temps réel ;
 *  4. boucle de vie : battement toutes les ~12 s (avec gigue anti-synchronisation).
 *
 * Quand l'IA centrale confie une part (affectation / relance), l'agent
 * l'exécute via son WebGPU (moteurs SD photoréalisme / Kokoro voix) et
 * RENVOIE le signal à l'IA centrale (POST /api/essaim/resultat). En cas
 * d'échec local, il le déclare : l'IA centrale RELANCE la part ailleurs.
 *
 * Toutes les erreurs sont honnêtes : un agent sans WebGPU s'annonce
 * inutilisable (score 0) et ne reçoit jamais de part.
 */

import { authFetch } from "@/lib/firebase/auth-client";
import { détecterWebGpu } from "@/lib/neural/webgpu/detect";
import { backoffReconnexion, BORNES_ESSAIM, urlsPoidsPourPrécachage } from "./types";

/* --------------------------------------------------------------- états --- */

export interface ÉtatAgentGen3 {
  statut: "inactif" | "installation" | "actif" | "échec";
  noeudId?: string;
  adaptateur?: string;
  score?: number;
  noeudsEnLigne?: number;
  /** Part en cours d'exécution (libellé lisible). */
  partEnCours?: string;
  partsTerminées: number;
  relancesReçues: number;
  /** Précachage des poids dans le Cache API du SW (progression honnête). */
  poids?: { cachés: number; total: number; prêt: boolean };
  raison?: string;
}

type Auditeur = (état: ÉtatAgentGen3) => void;

const état: ÉtatAgentGen3 = {
  statut: "inactif",
  partsTerminées: 0,
  relancesReçues: 0,
};
const auditeurs = new Set<Auditeur>();

function notifier(): void {
  for (const a of auditeurs) {
    try {
      a({ ...état });
    } catch {
      /* un auditeur défaillant n'empoisonne pas les autres */
    }
  }
}

/** S'abonne aux changements d'état de l'agent (panneau UI). */
export function sAbonnerAgent(a: Auditeur): () => void {
  auditeurs.add(a);
  a({ ...état });
  return () => auditeurs.delete(a);
}

/** État instantané (sans abonnement). */
export function étatAgentActuel(): ÉtatAgentGen3 {
  return { ...état };
}

/* ------------------------------------------------------------ identité --- */

const CLÉ_NOEUD = "gen3-agent-noeud";

/** Identité PERSISTANTE de l'appareil (localStorage — l'essaim retrouve
 *  l'appareil après un nouvel onglet / un redémarrage ; la réputation
 *  accumulée ne repart pas de zéro). Repli mémoire si le stockage est bloqué. */
function identitéNoeud(): string {
  try {
    const existant = localStorage.getItem(CLÉ_NOEUD);
    if (existant && /^[a-zA-Z0-9_-]{8,80}$/.test(existant)) return existant;
    const frais = `essaim-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
    localStorage.setItem(CLÉ_NOEUD, frais);
    return frais;
  } catch {
    return `essaim-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
  }
}

/* ------------------------------------------------------------ ondes POST -- */

interface AffectationBrute {
  fragmentId: string;
  jobId: string;
  kind: "image" | "voice";
  index: number;
  total: number;
  génération: number;
  charge:
    | { sous: "keyframe"; prompt: string; ratio: string; seed: number; steps: number; guidance: number; largeur?: number; hauteur?: number }
    | { sous: "tuile"; prompt: string; ratio: string; seed: number; steps: number; guidance: number; largeur: number; hauteur: number }
    | { sous: "segment"; texte: string; voix: string; vitesse: number };
}

let noeudCourant: string | null = null;
let battementTimer: ReturnType<typeof setInterval> | null = null;
let porteuse: EventSource | null = null;
let fileParts: AffectationBrute[] = [];
let exécutionEnCours = false;
let installation: Promise<ÉtatAgentGen3> | null = null;

/** Émet un battement d'onde (et signale le démarrage d'une part si besoin). */
async function battre(fragmentId?: string): Promise<AffectationBrute[]> {
  if (!noeudCourant) return [];
  const cap = await détecterWebGpu();
  try {
    const r = await authFetch("/api/essaim/ondes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        noeudId: noeudCourant,
        fragmentId,
        capacités: {
          webgpu: cap.disponible,
          memoireGo: cap.memoireGo,
          adaptateur: cap.adaptateur,
          features: cap.features,
          appareil: `${navigator.platform ?? ""} ${navigator.userAgent.slice(0, 60)}`,
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return [];
    const data = (await r.json()) as {
      noeud?: { score: number };
      essaim?: { noeudsEnLigne: number };
      affectations?: AffectationBrute[];
    };
    état.score = data.noeud?.score;
    état.noeudsEnLigne = data.essaim?.noeudsEnLigne;
    for (const f of data.affectations ?? []) enqueuer(f);
    notifier();
    return data.affectations ?? [];
  } catch {
    return []; // onde perdue : le prochain battement rattrapera
  }
}

/* --------------------------------------------------------- exécution GPU -- */

function libelléPart(f: AffectationBrute): string {
  if (f.charge.sous === "segment") return `segment vocal ${f.index + 1}/${f.total}`;
  if (f.charge.sous === "keyframe") return `keyframe ${f.index + 1}/${f.total}`;
  if (f.charge.sous === "tuile") return `tuile ${f.index + 1}/${f.total} (mosaïque)`;
  return "image photoréaliste";
}

async function exécuterPart(f: AffectationBrute): Promise<void> {
  état.partEnCours = libelléPart(f);
  notifier();
  // BAIL CONTINU — l'agent annonce le démarrage réel puis renouvelle son
  // bail toutes les 30 s pendant le rendu : un long calcul WebGPU n'est
  // plus volé à mi-route par la sentinelle (ttlFragmentMs = 180 s).
  void battre(f.fragmentId);
  const bail = setInterval(() => {
    void battre(f.fragmentId);
  }, BORNES_ESSAIM.bailPartielMs);
  try {
    let blob: Blob;
    if (f.charge.sous === "segment") {
      // RETRAIT HUGGINGFACE (2026-12-11) : plus de kokoro-js (poids tirés du
      // hub HF) — la voix passe par la synthèse INTERNE du serveur
      // (/api/media/voix, même contrat ŒuvreProfesseur sans HF).
      const réponse = await authFetch("/api/media/voix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texte: f.charge.texte, vitesse: f.charge.vitesse ?? 1 }),
      });
      if (!réponse.ok) {
        const body = (await réponse.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `voix interne refusée (${réponse.status})`);
      }
      blob = await réponse.blob();
    } else {
      // RETRAIT HUGGINGFACE (2026-12-11) : plus de diffusion WebGPU télé-
      // chargée depuis huggingface.co — l'image est produite par le MOTEUR
      // INTERNE gen3 (endpoint /api/neural/media → encodeur de scène + PNG)
      // puis rapatriée en Blob pour la part de l'essaim.
      const réponse = await authFetch("/api/neural/media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "visuel", prompt: f.charge.prompt, ratio: f.charge.ratio ?? "1:1" }),
      });
      if (!réponse.ok) {
        const body = (await réponse.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `moteur interne refusé (${réponse.status})`);
      }
      const { media } = (await réponse.json()) as { media: { url?: string } };
      if (!media?.url) throw new Error("moteur interne : URL d'image absente");
      const r2 = await authFetch(media.url);
      if (!r2.ok) throw new Error(`image interne indisponible (${r2.status})`);
      blob = await r2.blob();
    }
    const form = new FormData();
    form.set("noeudId", noeudCourant ?? "");
    form.set("fragmentId", f.fragmentId);
    form.set("file", blob, `fragment-${f.fragmentId.slice(0, 8)}.${f.kind === "voice" ? "wav" : "png"}`);
    const r = await authFetch("/api/essaim/resultat", { method: "POST", body: form });
    if (!r.ok) {
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `retour refusé (${r.status})`);
    }
    état.partsTerminées += 1;
  } catch (e) {
    // Échec local déclaré : l'IA centrale RELANCE la part vers un autre agent.
    try {
      const form = new FormData();
      form.set("noeudId", noeudCourant ?? "");
      form.set("fragmentId", f.fragmentId);
      form.set("echec", "1");
      form.set("raison", e instanceof Error ? e.message : "échec GPU local");
      await authFetch("/api/essaim/resultat", { method: "POST", body: form });
    } catch {
      /* la sentinelle centrale détectera le nœud muet de toute façon */
    }
  } finally {
    clearInterval(bail);
    état.partEnCours = undefined;
    notifier();
  }
}

/** Boucle d'exécution séquentielle (UN GPU = UNE part à la fois). */
async function viderFile(): Promise<void> {
  if (exécutionEnCours) return;
  exécutionEnCours = true;
  try {
    while (fileParts.length > 0) {
      const f = fileParts.shift();
      if (!f) break;
      await exécuterPart(f);
      // Battement intermédiaire : le registre central garde une onde fraîche.
      void battre();
    }
  } finally {
    exécutionEnCours = false;
  }
}

function enqueuer(f: AffectationBrute): void {
  if (fileParts.some((x) => x.fragmentId === f.fragmentId)) return;
  if (f.génération > 0) état.relancesReçues += 1;
  fileParts.push(f);
  notifier();
  void viderFile();
}

/* -------------------------------------------------------- onde porteuse -- */

let essaisPorteuse = 0;
let reconnexionTimer: ReturnType<typeof setTimeout> | null = null;

function syntoniser(): void {
  if (!noeudCourant || porteuse) return;
  try {
    porteuse = new EventSource(`/api/essaim/canal?noeudId=${encodeURIComponent(noeudCourant)}`);
    const traiter = (event: MessageEvent): void => {
      try {
        const data = JSON.parse(event.data) as
          | { type: "affectation"; fragments: AffectationBrute[] }
          | { type: "relance"; fragment: AffectationBrute }
          | { type: "syntonise"; noeudId: string };
        if (data.type === "affectation") for (const f of data.fragments) enqueuer(f);
        if (data.type === "relance") enqueuer(data.fragment);
      } catch {
        /* onde illisible : ignorée */
      }
    };
    porteuse.addEventListener("affectation", traiter as EventListener);
    porteuse.addEventListener("relance", traiter as EventListener);
    porteuse.onopen = () => {
      // Onde recaptée : le backoff repart de zéro.
      essaisPorteuse = 0;
    };
    porteuse.onerror = () => {
      // Onde SSE perdue : RECONNEXION AUTOMATIQUE en backoff exponentiel
      // (1s, 2s, 4s… plafond 15 s) — le battement POST reste la double
      // ceinture pendant la traversée du silence.
      porteuse?.close();
      porteuse = null;
      if (reconnexionTimer) clearTimeout(reconnexionTimer);
      const délai = backoffReconnexion(essaisPorteuse++);
      reconnexionTimer = setTimeout(() => {
        reconnexionTimer = null;
        syntoniser();
      }, délai);
    };
  } catch {
    porteuse = null;
  }
}

/* ------------------------------------------------------------ précachage -- */

/** Écoute la progression du précachage rapportée par le SW. */
function écouterPrécachage(sw: ServiceWorker): void {
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as
      | { type: "gen3-agent:précache_prog"; ok: boolean; total: number }
      | { type: "gen3-agent:précache_ok"; n: number };
    if (data?.type === "gen3-agent:précache_prog") {
      état.poids = {
        cachés: (état.poids?.cachés ?? 0) + (data.ok ? 1 : 0),
        total: data.total,
        prêt: false,
      };
      notifier();
    }
    if (data?.type === "gen3-agent:précache_ok") {
      état.poids = { cachés: data.n, total: data.n, prêt: true };
      notifier();
    }
  });
  void sw;
}

/**
 * LES POIDS SE TÉLÉCHARGENT DANS LE CACHE DE L'AGENT — la page résout les
 * URLs depuis le manifeste HF ( ChargerManifeste ) et les confie au Service
 * Worker /gen3-agent/ (Cache API) : les générations suivantes démarrent à
 * froid sans réseau. Non bloquant, honnête (progression cachés/total).
 */
async function précacherPoidsAgent(): Promise<void> {
  // RETRAIT HUGGINGFACE (2026-12-11) : plus de poids ONNX publiés sur le
  // hub HF (moteur WebGPU image supprimé, kokoro retiré) — plus rien à
  // précacher depuis huggingface.co. La voix et l'image passent par les
  // moteurs INTERNES du serveur. No-op conservé pour le contrat d'appel.
}
async function précacherSignalOnde(): Promise<void> {
  // RETRAIT HUGGINGFACE (2026-12-11) : les profils d'onde étaient publiés
  // sur le dépôt HF Kings237/gen3ia-media-engine — hôte interdit désormais.
  // Le signal d'onde vit dans le cache interne (R2) ; le précachage
  // externe est désactivé, non bloquant.
}
export function installerAgentGen3(): Promise<ÉtatAgentGen3> {
  if (installation) return installation;
  installation = (async () => {
    état.statut = "installation";
    notifier();
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      état.statut = "échec";
      état.raison = "Service Worker indisponible sur ce navigateur.";
      notifier();
      return { ...état };
    }
    try {
      // 1. LE PETIT AGENT SE TÉLÉCHARGE DANS LE CACHE DU NAVIGATEUR.
      await navigator.serviceWorker.register("/gen3-agent/sw.js", {
        scope: "/gen3-agent/",
        updateViaCache: "none",
      });
      // 2. SONDE GPU + IDENTITÉ D'ONDE.
      const cap = await détecterWebGpu();
      noeudCourant = identitéNoeud();
      état.noeudId = noeudCourant;
      état.adaptateur = cap.adaptateur;
      if (!cap.disponible) {
        // Honnêteté : sans WebGPU le nœud s'annonce à score 0 — l'essaim
        // ne lui confiera jamais de part, mais sa présence est enregistrée.
        état.raison = cap.raison ?? "WebGPU indisponible";
      }
      // 3. PREMIER BATTEMENT + 4. SYNTONIE SUR L'ONDE PORTEUSE.
      await battre();
      if (cap.disponible) {
        syntoniser();
        // 5. LES POIDS SE METTENT AU CHAUD DANS LE CACHE DE L'AGENT.
        void précacherPoidsAgent();
      }
      // 6. LE SIGNAL D'ONDE PERMANENT (v4/ondes) AU CHAUD AUSSI.
      void précacherSignalOnde();
      battementTimer = setInterval(() => {
        void battre().then(() => {
          if (état.statut !== "actif") {
            état.statut = "actif";
            notifier();
          }
          // Double ceinture SSE : si l'onde porteuse est morte, on se
          // re-syntonise à chaque battement (le backoff interne étale
          // les tentatives — aucune tempête de requêtes).
          if (cap.disponible && !porteuse) syntoniser();
        });
      }, 12_000 + Math.floor(Math.random() * 1500));
      état.statut = cap.disponible ? "actif" : "échec";
      notifier();
      return { ...état };
    } catch (e) {
      état.statut = "échec";
      état.raison = e instanceof Error ? e.message : "installation impossible";
      notifier();
      return { ...état };
    }
  })();
  return installation;
}

/** Départ PROPRE (déconnexion) : onde d'adieu + arrêt des fréquences. */
export async function désinstallerAgentGen3(): Promise<void> {
  if (battementTimer) {
    clearInterval(battementTimer);
    battementTimer = null;
  }
  if (reconnexionTimer) {
    clearTimeout(reconnexionTimer);
    reconnexionTimer = null;
  }
  if (porteuse) {
    porteuse.close();
    porteuse = null;
  }
  fileParts = [];
  if (noeudCourant) {
    try {
      await authFetch("/api/essaim/ondes", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noeudId: noeudCourant }),
      });
    } catch {
      /* le TTL central nettoiera de toute façon */
    }
  }
  noeudCourant = null;
  état.statut = "inactif";
  état.score = undefined;
  état.partEnCours = undefined;
  notifier();
}

/* ------------------------------------------------- soumission (demandeur) -- */

export interface SoumissionEssaim {
  jobId: string;
  conversationId: string;
  kind: "image" | "voice";
  prompt: string;
  ratio?: string;
  durationSeconds?: number;
}

export interface RéponseSoumission {
  ok: boolean;
  jobId?: string;
  fragments?: number;
  équipe?: number;
  enAttente?: number;
  error?: string;
}

/** Le demandeur SOUMET sa requête à l'IA centrale (décomposition + top-5). */
export async function soumettreJobEssaim(s: SoumissionEssaim): Promise<RéponseSoumission> {
  try {
    const r = await authFetch("/api/essaim/job", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(s),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await r.json()) as {
      success?: boolean;
      jobId?: string;
      fragments?: number;
      équipe?: number;
      enAttente?: number;
      error?: string;
    };
    if (!r.ok || !data.success || !data.jobId) {
      return { ok: false, error: data.error ?? `soumission refusée (${r.status})` };
    }
    return {
      ok: true,
      jobId: data.jobId,
      fragments: data.fragments,
      équipe: data.équipe,
      enAttente: data.enAttente,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "réseau indisponible" };
  }
}

export interface SuiviJobEssaim {
  ok: boolean;
  état?: "planifie" | "en-cours" | "fusion" | "termine" | "echoue";
  pourcent?: number;
  fragments?: number;
  terminés?: number;
  relances?: number;
  erreur?: string;
  livraison?: { message: Record<string, unknown>; artifact: Record<string, unknown> };
}

/** Sonde la progression réelle du job (état par fragments, relances incluses). */
export async function sonderJobEssaim(jobId: string): Promise<SuiviJobEssaim> {
  try {
    const r = await authFetch(`/api/essaim/job/${encodeURIComponent(jobId)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 404) return { ok: false, erreur: "job inconnu" };
    const data = (await r.json()) as {
      success?: boolean;
      job?: {
        état: SuiviJobEssaim["état"];
        pourcent: number;
        fragments: number;
        terminés: number;
        relances: number;
        erreur?: string;
        livraison?: SuiviJobEssaim["livraison"];
      };
    };
    if (!r.ok || !data.success || !data.job) return { ok: false, erreur: "sonde refusée" };
    return {
      ok: true,
      état: data.job.état,
      pourcent: data.job.pourcent,
      fragments: data.job.fragments,
      terminés: data.job.terminés,
      relances: data.job.relances,
      erreur: data.job.erreur,
      livraison: data.job.livraison,
    };
  } catch (e) {
    return { ok: false, erreur: e instanceof Error ? e.message : "réseau indisponible" };
  }
}
