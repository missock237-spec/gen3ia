"use client";

import { CarteImageGen3 } from "./image-gen3";

import { extraireUrlsMessage, urlNavigateur } from "@/lib/navigateur/lien";
// ARRIÈRE-PLAN GEN3 (session 10) : exécution hybride appareil → VPS —
// la tâche survit à un quit/refresh/offline et le résultat est livré
// DANS cette conversation (bail appareil + repli ouvrier VPS signé).
import {
  demarrerBoucleAppareil,
  relayerResultats,
  soumettreTacheArrierePlan,
} from "@/lib/arriere-plan/client-appareil";

/**
 * NOVA CHAT — LA surface de l'IA Gen3ia (accueil /, /chat, /dashboard).
 *
 * REPOSITIONNEMENT « PLATEFORME IA » (demande propriétaire 2026-11-05,
 * architecture Gemini) : la racine du site EST la conversation (comme
 * gemini.google.com) — plus de vitrine SaaS en accueil (elle vit sur
 * /vitrine). Le positionnement des fonctionnalités suit le même schéma :
 *  - la BARRE LATÉRALE embarque l'HISTORIQUE « Récents » (groupé par
 *    date, recherche globale, renommage, suppression) ET la section
 *    « Capacités » — les espaces majeurs de la plateforme (Cerveau IA,
 *    Laboratoire, Données, Automatisations…) rejoignables en un clic,
 *    comme les Gems de Gemini ;
 *  - l'accueil vide est centré (salutation → composer → cartes de
 *    capacités) puis le composer s'ancre en bas dès le 1er message ;
 *  - le compte est accessible en haut à droite (Paramètres, ou
 *    « Se connecter » en mode invité).
 *
 * Toutes nouvelles UI demandée par l'utilisateur, avec les 5 commandes du
 * composer :
 *  1. Bouton d'ENVOI du prompt (devient Arrêter pendant la génération) ;
 *  2. Bouton d'IMPORT DE FICHIERS (upload réel R2 + drag & drop + coller) ;
 *  3. Bouton d'OUTILS (plugins : applications connectées Composio + API
 *     personnelles — les slugs sélectionnés partent dans le tour) ;
 *  4. Bouton de SÉLECTION D'EFFORT (Rapide ⚡ / Équilibré 🎯 / Expert 🧠 —
 *     budget de réflexion du moteur neuronal Gen3) ;
 *  5. Bouton de RECHERCHE WEB (toggle : force une recherche réelle
 *     web.search pour le tour — champ « webSearch » de l'API) ;
 *  6. Bouton AGENT LIVE (demande du propriétaire 2026-10-30 : « le système
 *     agent live doit passer sous le chat pour l'activer dans le chat » ;
 *     it.52 2026-10-31 : « le live doit fonctionner en interne avec gen3 »)
 *     — ouvre l'agent live (vision écran PC / caméra mobile + guidage par
 *     le moteur de vision INTERNE) EN OVERLAY DANS LE CHAT, sans quitter
 *     la conversation. Le panneau est chargé en LAZY (next/dynamic) :
 *     aucun octet du live ne pèse sur le chat tant que l'utilisateur ne
 *     l'active pas (métabolisme cérébral) — et plus AUCUN canal externe
 *     (l'ancien « Gemini Live » à clé opérateur est retiré).
 *
 * Toutes les fonctionnalités d'agents IA passent sous la commande de l'IA :
 * l'utilisateur DEMANDE en langage naturel (« crée un agent commercial
 * nommé Alex », « planifie une tâche chaque lundi », « crée un workflow… »)
 * et le moteur conversationnel exécute réellement (détecteurs
 * déterministes → outils réels → validations humaines si nécessaire).
 *
 * ÉCRITURE PROGRESSIVE : chaque mot écrit par l'IA apparaît
 * progressivement (tampon lissé côté client) — l'IA « écrit » sa réponse
 * au lieu de l'afficher d'un bloc, comme demandé.
 *
 * Backend identique au workspace : POST /api/workspace/conversations[…]
 * (création paresseuse) puis flux NDJSON /messages/stream
 * (message_delta → tampon d'écriture, statuts, résultat, arrêt via
 * AbortController). Le serveur reste l'autorité des messages.
 */

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";

import { ThemeToggle } from "@/components/ui/theme-toggle";
import CarteAutoApprentissage from "@/components/chat/auto-apprentissage-carte";
import IndicateurMoteur from "@/components/chat/indicateur-moteur";
import {
  IndicateurReflexion,
  phaseDepuisEvenement,
  type PhaseReflexion,
} from "./indicateur-reflexion";
import { authFetch } from "@/lib/firebase/auth-client";
import {
  fusionnerHistoriqueServeur,
  messagesDepuisServeur,
  resoudreUidSession,
  type DetailConversationServeur,
  type ConversationServeurMeta,
} from "@/components/chat/sync-historique";
import { safeClientTimezone } from "@/lib/domain/conversations/stream-client";
import { uploadPermanentFiles } from "@/lib/storage/upload-client";
import type { ConversationStreamEvent } from "@/lib/domain/conversations/stream-events";
import { ACCEPT_ATTRIBUTE } from "@/lib/storage/upload-policy";
import { ATTACHMENT_MAX_FILES, ATTACHMENT_MAX_FILE_BYTES } from "@/lib/files/attachment-policy";
import { instantaneFichiers } from "@/lib/files/instantane-fichiers";
import { useVoiceInput } from "./use-voice-input";
import { cancelSpeech, parlerAvecSynchro } from "./voice-speak";
import { useWebGpuMedia } from "./use-webgpu-media";
import "./nova-chat.css";

/**
 * AGENT LIVE SOUS LE CHAT — MOTEUR INTERNE GEN3 (it.52, demande du
 * propriétaire : activation DEPUIS le chat, moteur 100 % interne).
 * Le panneau live (vision écran/caméra + guidage, MÊME pipeline que
 * /live : /api/live/sessions + moteur de vision interne) est chargé
 * DYNAMIQUEMENT — chunk séparé, téléchargé uniquement à l'activation.
 * L'ancien canal externe « Gemini Live » (clé opérateur, service tiers)
 * est RETIRÉ — le live fonctionne désormais en interne avec gen3.
 */
const LiveInternePanel = dynamic(
  () => import("@/components/live/live-interne-panel").then((m) => m.LiveInternePanel),
  {
    ssr: false,
    loading: () => (
      <p className="nova-live-chargement" role="status">Chargement de l&apos;agent live…</p>
    ),
  },
);

/* ================= Configuration ================= */

const CFG = {
  cle: "gen3ia-nova-chat",
  maxCaracteres: 4000,
  seuilCompteur: 3000,
  // Politique UNIFIÉE des pièces jointes (lib/files/attachment-policy.ts) —
  // historiquement 20 Mo et un sélecteur restrictif : les fichiers legitimes
  // (zip, audio, vidéo, code, odt/ods/pptx, 50 Mo) étaient refusés au chat
  // alors que la politique serveur les accepte — « fichier refusé » sans
  // raison. Une seule source de vérité désormais.
  maxFichiers: ATTACHMENT_MAX_FILES,
  maxFichierOctets: ATTACHMENT_MAX_FILE_BYTES,
  maxConvs: 60,
  /** Cadence du tampon d'écriture progressive (ms). */
  cadenceEcriture: 24,
};

/* ---- CONFIDENTIALITÉ (correctif 2026-10-24) ----
 * Le cache local des conversations est SCOPÉ PAR UTILISATEUR : sur un
 * appareil partagé, le compte suivant ne voit JAMAIS le cache du précédent.
 * L'ancienne clé NON scopée (« gen3ia-nova-chat ») est supprimée au montage
 * (migration à sens unique) — elle ne doit jamais survivre à un changement
 * de compte. Avant résolution de l'identité, les écritures vont dans un
 * compartiment « invite » isolé (jamais dans la clé partagée). */
let cleActive = `${CFG.cle}:invite`;

function clePourUtilisateur(uid: string | null | undefined): string {
  return uid ? `${CFG.cle}:u:${uid}` : `${CFG.cle}:invite`;
}

type EffortId = "rapide" | "equilibre" | "expert";

interface EffortDef {
  nom: string;
  ico: string;
  sub: string;
  /** Couple provider/model réel (undefined = routage automatique Gen3). */
  provider?: string;
  model?: string;
}

/** Effort → MOTEUR NEURONAL UNIQUE Gen3 : les trois niveaux ajustent le
 * budget de réflexion du SNN — la même intelligence, trois cadences. */
const EFFORTS: Record<EffortId, EffortDef> = {
  rapide: {
    nom: "Effort rapide",
    ico: "⚡",
    sub: "Réponses instantanées, questions simples",
    provider: "gen3-snn",
    model: "gen3-snn-v1",
  },
  equilibre: {
    nom: "Effort équilibré",
    ico: "🎯",
    sub: "Bon compromis vitesse et qualité",
  },
  expert: {
    nom: "Effort expert",
    ico: "🧠",
    sub: "Raisonnement avancé, analyses longues",
    provider: "gen3-snn",
    model: "gen3-snn-v1",
  },
};

const EFFORT_LABEL_COURT: Record<EffortId, string> = {
  rapide: "Rapide",
  equilibre: "Équilibré",
  expert: "Expert",
};

/** Icônes des applications populaires (repli : « ⧉ »). */
const ICONES_APPS: Record<string, string> = {
  gmail: "✉️",
  googlecalendar: "📅",
  googledrive: "📁",
  googlesheets: "📊",
  slack: "💬",
  notion: "📓",
  github: "🐙",
  whatsapp: "🟢",
  telegram: "✈️",
  discord: "🎧",
  hubspot: "🧲",
  zendesk: "🎫",
  salesforce: "☁️",
  trello: "📋",
  asana: "📐",
  jira: "🧭",
  calendly: "🗓️",
  mailchimp: "🐵",
  stripe: "💳",
  twilio: "📞",
  airtable: "🗂️",
  dropbox: "📦",
  linear: "📏",
  n8n: "⚡",
};

const APPS_SUGGEREES = ["gmail", "googledrive", "googlecalendar", "slack", "notion", "github"] as const;

const iconeApp = (slug: string) => ICONES_APPS[slug] ?? "⧉";

/**
 * CAPACITÉS DE LA PLATEFORME (repositionnement style Gemini — les espaces
 * majeurs rejoignables DEPUIS la conversation, comme les Gems). Chaque
 * destination est une page utilisateur de la liste blanche
 * (lib/security/user-access.ts) : le lien s'ouvre dans la même app, la
 * navigation de retour vers le chat reste naturelle.
 */
const CAPACITES_PLATEFORME = [
  { href: "/neural", label: "Cerveau IA", ico: "🧠" },
  { href: "/lab", label: "Laboratoire", ico: "⚗️" },
  { href: "/data", label: "Données", ico: "🗃️" },
  { href: "/automations", label: "Automatisations", ico: "⏱️" },
  { href: "/integrations", label: "Intégrations", ico: "🔌" },
  { href: "/knowledge", label: "Connaissances", ico: "📚" },
  { href: "/memory", label: "Mémoire", ico: "★" },
  { href: "/storage", label: "Stockage", ico: "📦" },
  { href: "/business", label: "Business", ico: "💼" },
] as const;

const CARTES_ACCUEIL = [
  {
    ico: "✦",
    titre: "Créer un agent",
    desc: "L'IA crée votre agent spécialisé",
    sugg: "Crée un agent commercial nommé Alex",
  },
  {
    ico: "⏱",
    titre: "Automatiser",
    desc: "Tâche planifiée en langage naturel",
    sugg: "Chaque lundi à 9h, prépare-moi un rapport des actualités IA",
  },
  {
    ico: "🌐",
    titre: "Chercher sur le web",
    desc: "Recherche réelle, sources citées",
    sugg: "Fais une recherche web sur les dernières avancées en IA",
  },
  {
    ico: "🎨",
    titre: "Générer une image",
    desc: "Visuels sur l'infrastructure Gen3ia",
    sugg: "Génère une image d'une ville futuriste au coucher du soleil",
  },
];

/* ================= Types locaux ================= */

interface NovaFichierMsg {
  nom: string;
  taille: number;
  type: string;
}

/** Descripteur API d'une pièce jointe du tour (clé R2 permanente + import) —
 *  persisté sur le message utilisateur pour que la RÉGÉNÉRATION re-transmette
 *  EXACTEMENT les mêmes fichiers au lieu d'un tableau vide (bug : tour
 *  régénéré hors sujet, le fichier « ignoré »). */
interface NovaPieceApi {
  filename: string;
  path: string;
  contentType: string;
  sizeBytes: number;
  fileId?: string;
  fileKind?: string;
  charCount?: number;
  rowCount?: number;
}

interface NovaMessage {
  id: string;
  /** Identifiant serveur du message (événements message_complete/done) —
   *  sert à la cible du feedback 👍/👎. */
  serverId?: string;
  role: "user" | "assistant";
  content: string;
  date: number;
  modele?: string;
  erreur?: boolean;
  enCours?: boolean;
  imageUrl?: string;
  /** LIVRAISON AUDIO DURABLE (2026-11-12) : URL canonique re-signée —
   *  lecteur <audio> embarqué dans la bulle, jouable à vie. */
  audioUrl?: string;
  /** Projet vidéo du tour : carte progression/lecteur rendue dans le fil
   *  (URL de lecture fraîche à chaque affichage — jamais présignée figée). */
  videoProjectId?: string;
  fichiers?: NovaFichierMsg[];
  /** Descripteurs des pièces jointes réellement envoyées avec CE message. */
  attachments?: NovaPieceApi[];
  /** Télémétrie brute du tour (événement turn_telemetry — mode debug). */
  telemetrie?: TelemetrieTour;
  /** Retour utilisateur déjà envoyé (anti-double-vote, miroir visuel). */
  feedback?: "up" | "down";
}

/** Télémétrie langage d'un tour (miroir de turn_telemetry côté serveur). */
interface TelemetrieTour {
  moteur: string;
  intention: string;
  scoreResonance: number;
  resonances: Record<string, number>;
  motsCles: string[];
  langage: {
    source: string;
    theme: string | null;
    scoreAppariement: number | null;
    cle: string | null;
    cache: "hit" | "miss" | null;
    /** Session 21 — dérivation pas à pas du compartiment sciences (sinon null) :
     * gen3 montre comment la réponse a été ÉTABLIE, étape par étape. */
    derivation?: readonly { etape: string; detail: string }[] | null;
  };
  latenceMs: number | null;
}

interface NovaConversation {
  id: string;
  /** Identifiant de la conversation côté serveur (créée au 1er message). */
  serverId?: string;
  titre: string;
  messages: NovaMessage[];
  maj: number;
  /** Suggestions de suivi renvoyées par le serveur (événement « done »). */
  suggestions?: string[];
}

interface NovaPiece {
  nom: string;
  taille: number;
  type: string;
  fichier: File;
  apercu: string | null;
}

/** Résultat de la recherche globale (miroir du contrat de la route
 *  /api/workspace/conversations/search) : une conversation retrouvée par
 *  son TITRE (mode « text ») ou par le SENS d'un de ses messages (mode
 *  « semantic », avec un extrait du message retrouvé). */
interface ResultatRechercheGlobale {
  conversationId: string;
  title: string;
  updatedAt: string;
  messageCount: number;
  excerpt?: string;
  role?: string;
  score?: number;
}

/**
 * Import RÉEL d'un fichier téléversé : POST /api/files/import (canal R2
 * { path }) — le serveur convertit le contenu et le persiste en base
 * (collection `importedFiles`), puis renvoie le fileId référencé par le
 * tour. Le contenu converti atteint ainsi le prompt du moteur.
 * HONNÊTETÉ : en cas d'échec (réseau, format non convertible), l'attachment
 * part SANS fileId — le tour continue (jamais bloquant, l'IA répondra sans
 * le contenu converti) et le filet de compatibilité du moteur relira le
 * fichier par son chemin R2.
 */
async function importerFichierImporte(fichier: { path: string; filename: string; contentType: string; sizeBytes: number }): Promise<{
  fileId?: string;
  fileKind?: string;
  charCount?: number;
  rowCount?: number;
}> {
  if (!fichier.path) {
    console.warn("[nova-chat] import impossible : clé de stockage absente pour", fichier.filename);
    return {};
  }
  try {
    const response = await authFetch("/api/files/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: fichier.path,
        filename: fichier.filename,
        contentType: fichier.contentType || "application/octet-stream",
        sizeBytes: fichier.sizeBytes,
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as {
      file?: { id?: string; kind?: string; charCount?: number; rowCount?: number };
    };
    if (!data.file?.id) throw new Error("réponse sans fileId");
    return {
      fileId: data.file.id,
      ...(data.file.kind ? { fileKind: data.file.kind } : {}),
      ...(data.file.charCount !== undefined ? { charCount: data.file.charCount } : {}),
      ...(data.file.rowCount !== undefined ? { rowCount: data.file.rowCount } : {}),
    };
  } catch (erreurImport) {
    console.warn("[nova-chat] import du fichier impossible (envoi sans contenu converti) :", erreurImport);
    return {};
  }
}

/** Application externe connectée (connecteur Composio vérifié). */
interface NovaAppConnectee {
  id: string;
  toolkit: string;
  label: string;
}

/** API personnelle déclarée par l'utilisateur (slug « api-<id> »). */
interface NovaApiPerso {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
}

/* ================= Utilitaires ================= */

function echapper(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inline(s: string): string {
  return s
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    // Liens markdown [texte](url) — AVANT les URLs nues (demande 2026-12-12 :
    // « quand gen3 envoie un lien, l'utilisateur doit pouvoir cliquer » ;
    // demande 2026-12-17 : le clic ouvre la page VIA LE NAVIGATEUR GEN3
    // intégré — urlNavigateur réécrit les liens externes vers /navigateur,
    // les chemins internes passent inchangés)
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]+)\)/g,
      (_m, texte: string, url: string) =>
        `<a href="${urlNavigateur(url)}" target="_blank" rel="noopener noreferrer">${texte}</a>`)
    // URLs nues → lien cliquable ; on exclut ce qui vient d'être converti
    // (href="…" ou texte de lien "…) et on détache la ponctuation finale
    .replace(/(?<!href=")(?<!">)(https?:\/\/[^\s<]+)/g, (m) => {
      let lien = m;
      let suite = "";
      while (/[.,;:!?)»”]$/.test(lien) && lien.length > 8) {
        suite = lien.slice(-1) + suite;
        lien = lien.slice(0, -1);
      }
      return `<a href="${urlNavigateur(lien)}" target="_blank" rel="noopener noreferrer">${lien}</a>${suite}`;
    })
    // Chemins internes nus (/api/…, liens médias durables…) → cliquables
    .replace(/(?<!href=")(?<!">)((?:\/api\/)[^\s<)"']+)/g, (_m, chemin: string) =>
      `<a href="${chemin}" target="_blank" rel="noopener noreferrer">${chemin}</a>`)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
}

function paragraphes(texte: string): string {
  return texte
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((par) => {
      const lignes = par.split("\n");
      if (lignes.every((l) => /^\s*[-•]\s+/.test(l))) {
        return "<ul>" + lignes.map((l) => `<li>${inline(l.replace(/^\s*[-•]\s+/, ""))}</li>`).join("") + "</ul>";
      }
      if (lignes.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
        return "<ol>" + lignes.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ""))}</li>`).join("") + "</ol>";
      }
      return "<p>" + lignes.map(inline).join("<br>") + "</p>";
    })
    .join("");
}

type Bloc = { type: "code"; code: string } | { type: "texte"; html: string };

/** Markdown léger et sûr : le texte est échappé AVANT toute transformation —
 *  aucun HTML brut n'est injecté. */
function blocsMarkdown(texte: string): Bloc[] {
  return texte.split("```").map((bloc, i): Bloc => {
    if (i % 2 === 1) {
      const nl = bloc.indexOf("\n");
      const code = (nl >= 0 ? bloc.slice(nl + 1) : bloc).replace(/\n$/, "");
      return { type: "code", code };
    }
    return { type: "texte", html: paragraphes(echapper(bloc)) };
  });
}

function heure(ts: number): string {
  return new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function formaterTaille(o: number): string {
  if (o < 1024) return o + " o";
  if (o < 1024 * 1024) return Math.round(o / 1024) + " Ko";
  return (o / (1024 * 1024)).toFixed(1) + " Mo";
}

function iconePour(nom: string): string {
  const ext = (nom.split(".").pop() || "").toLowerCase();
  if (["png", "jpg", "jpeg", "webp"].includes(ext)) return "🖼️";
  if (ext === "pdf") return "📕";
  if (["xlsx", "csv"].includes(ext)) return "📊";
  if (ext === "docx") return "📘";
  if (["json", "md", "txt"].includes(ext)) return "📝";
  return "📎";
}

function groupeDe(ts: number): string {
  const d = new Date();
  const aujourdhui = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const jour = 86400000;
  if (ts >= aujourdhui) return "Aujourd'hui";
  if (ts >= aujourdhui - jour) return "Hier";
  if (ts >= aujourdhui - 7 * jour) return "7 derniers jours";
  return "Plus ancien";
}

function suggestionsPour(texte = ""): string[] {
  const t = texte.toLowerCase();
  if (t.includes("agent")) return ["Liste mes agents", "Confie-lui une mission", "Crée un autre agent"];
  if (t.includes("planifi") || t.includes("récurren")) return ["Change l'heure de la tâche", "Liste mes tâches planifiées", "Désactive la tâche"];
  if (t.includes("recherche") || t.includes("web")) return ["Résume les sources en 3 points", "Va plus loin sur le 1er résultat", "Trouve des sources francophones"];
  return ["Résume en 3 points", "Donne-moi un exemple concret", "Quelle est la prochaine étape ?"];
}

function idSuivant(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }
}

function fallbackCopier(texte: string): boolean {
  try {
    const t = document.createElement("textarea");
    t.value = texte;
    t.style.position = "fixed";
    t.style.opacity = "0";
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Charge l'état persisté — tolérant aux données absentes/corrompues. */
function chargerEtat(): { convs: NovaConversation[]; activeId: string | null; effort: EffortId } {
  const vide = { convs: [] as NovaConversation[], activeId: null, effort: "equilibre" as EffortId };
  try {
    const brut = localStorage.getItem(cleActive);
    if (!brut) return vide;
    const d = JSON.parse(brut) as {
      convs?: NovaConversation[];
      activeId?: string | null;
      effort?: string;
    };
    const convs = Array.isArray(d.convs) ? d.convs : [];
    const effort: EffortId = d.effort === "rapide" || d.effort === "expert" ? d.effort : "equilibre";
    return { convs, activeId: d.activeId ?? null, effort };
  } catch {
    return vide;
  }
}

/* ================= Sous-composants ================= */

function BlocCode({ code }: { code: string }) {
  const [copie, setCopie] = React.useState(false);
  const copier = React.useCallback(() => {
    const ok = navigator.clipboard?.writeText
      ? (navigator.clipboard.writeText(code).catch(() => fallbackCopier(code)), true)
      : fallbackCopier(code);
    setCopie(ok);
    window.setTimeout(() => setCopie(false), 1600);
  }, [code]);
  return (
    <pre className="nova-pre">
      <button type="button" className="nova-copier-code" onClick={copier}>
        {copie ? "Copié ✓" : "Copier"}
      </button>
      <code>{code}</code>
    </pre>
  );
}

interface MessageViewProps {
  m: NovaMessage;
  dernierBot: boolean;
  dernierUser: boolean;
  /** RÉFLEXION VIVANTE (demande propriétaire) : phase réelle du flux +
   *  libellé serveur — affichés tant que la bulle est vide (attente). */
  phase: PhaseReflexion;
  libelleFlux: string | null;
  onCopier: (texte: string) => void;
  onRegenerer: () => void;
  onModifier: () => void;
  onFeedback: (m: NovaMessage, note: "up" | "down") => void;
  /** VOIX SYNCHRONISÉE : phrase en cours de lecture dans CE message (null si
   *  ce message n'est pas en lecture) — pilote surlignage + sous-titres. */
  lectureActive: { phrase: string; index: number; total: number } | null;
  onEcouter: () => void;
  onArreterLecture: () => void;
}

/** Défait les <mark> du surlignage précédent (chaque mark redevient du texte
 *  brut, puis les nœuds voisins sont fusionnés — DOM propre à chaque phrase). */
function retablirNoeudsTexte(conteneur: HTMLElement): void {
  conteneur.querySelectorAll("mark.nova-phrase-active").forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
    parent.normalize();
  });
}

/** Entoure CHAQUE occurrence visible de la phrase d'un <mark> : parcours des
 *  nœuds texte uniquement (les balises ne sont jamais recoupées), garde SSR
 *  honnête (les blocs de code ne sont pas surlignés). Une seule occurrence
 *  est surlignée par passage : le sous-titre donne la continuité. */
function surlignerPhrase(conteneur: HTMLElement, phrase: string): void {
  const cible = phrase.trim();
  if (cible.length < 3) return;
  const walker = document.createTreeWalker(conteneur, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest("code, pre, script, style, mark")) return NodeFilter.FILTER_REJECT;
      return node.nodeValue && node.nodeValue.includes(cible) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  let courant = walker.nextNode();
  while (courant) {
    const texte = courant.nodeValue ?? "";
    const index = texte.indexOf(cible);
    if (index >= 0) {
      const avant = document.createTextNode(texte.slice(0, index));
      const mark = document.createElement("mark");
      mark.className = "nova-phrase-active";
      mark.textContent = cible;
      const apres = document.createTextNode(texte.slice(index + cible.length));
      courant.parentNode?.replaceChild(apres, courant);
      apres.parentNode?.insertBefore(mark, apres);
      apres.parentNode?.insertBefore(avant, mark);
      return;
    }
    courant = walker.nextNode();
  }
}

/** Hôte lisible d'un lien pour l'étiquette du bouton navigateur. */
function hoteLisible(lien: string): string {
  try {
    return new URL(lien).hostname;
  } catch {
    return lien.slice(0, 40);
  }
}

const MessageView = React.memo(function MessageView({ m, dernierBot, dernierUser, phase, libelleFlux, onCopier, onRegenerer, onModifier, onFeedback, lectureActive, onEcouter, onArreterLecture }: MessageViewProps) {
  const bot = m.role === "assistant";
  const blocs = React.useMemo(() => (bot ? blocsMarkdown(m.content || "") : []), [bot, m.content]);
  /* NAVIGATEUR EN UN CLIC (demande 2026-12-17) : les liens envoyés par
   * l'utilisateur reçoivent un bouton « Ouvrir dans le navigateur gen3 » —
   * un seul clic active le navigateur intégré (/navigateur). */
  const liensUtilisateur = React.useMemo(() => (bot ? [] : extraireUrlsMessage(m.content || "")), [bot, m.content]);
  const [debugOuvert, setDebugOuvert] = React.useState(false);
  /* VOIX SYNCHRONISÉE : la bulle en lecture reçoit la phrase active — chaque
   * occurrence dans le texte affiché est entourée d'un <mark> via un parcours
   * DOM SÛR (nœuds texte uniquement, jamais de regex sur le HTML). */
  const bulleRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const conteneur = bulleRef.current;
    if (!conteneur) return;
    retablirNoeudsTexte(conteneur);
    if (lectureActive?.phrase) surlignerPhrase(conteneur, lectureActive.phrase);
  }, [lectureActive, blocs, m.content]);

  return (
    <div className={`nova-msg ${bot ? "assistant" : "utilisateur"}`}>
      <div className="nova-avatar" aria-hidden="true">{bot ? "G" : "J"}</div>
      <div className="nova-colonne">
        {m.fichiers && m.fichiers.length > 0 ? (
          <div className="nova-fichiers-msg">
            {m.fichiers.map((f, i) => (
              <span key={i} className="nova-fichier-msg">{iconePour(f.nom)} {f.nom}</span>
            ))}
          </div>
        ) : null}

        <div ref={bulleRef} className={`nova-bulle${lectureActive ? " en-lecture" : ""}`}>
          {bot ? (
            m.enCours && !m.content ? (
              /* RÉFLEXION VIVANTE (demande propriétaire : « gen3 doit montrer
               * qu'il est en pleine réflexion ») : remplace les trois points
               * muets par l'indicateur de phase réelle (libellé annoncé via
               * aria-live, disparaît au premier delta / au done). */
              <IndicateurReflexion phase={phase} libelle={libelleFlux} />
            ) : (
              <>
                {blocs.map((bloc, i) =>
                  bloc.type === "code" ? (
                    <BlocCode key={i} code={bloc.code} />
                  ) : (
                    <div key={i} dangerouslySetInnerHTML={{ __html: bloc.html }} />
                  ),
                )}
                {m.imageUrl ? (
                  // IMAGE VIVANTE (demande propriétaire 2026-12-11) : plein
                  // écran + zoom, édition canvas, téléchargement direct.
                  <CarteImageGen3 src={m.imageUrl} titre="Image générée par Gen3ia" />
                ) : null}
                {m.audioUrl ? (
                  // LIVRAISON AUDIO DURABLE : lecteur embarqué jouable à
                  // vie (l'URL re-signée à chaque résolution — plus de
                  // « l'audio n'a pas été envoyé » après expiration).
                  <audio src={m.audioUrl} controls preload="metadata" className="nova-media-audio" />
                ) : null}
                {m.enCours ? <span className="nova-curseur" aria-hidden="true" /> : null}
              </>
            )
          ) : (
            m.content
          )}
        </div>

        {/* NAVIGATEUR EN UN CLIC (demande 2026-12-17) : quand l'utilisateur
         * envoie un lien à gen3 et veut l'ouvrir, le navigateur web gen3
         * s'active en UN clic — la page s'ouvre en vue lecture intégrée
         * (/navigateur?url=…), sans quitter gen3. */}
        {!bot && liensUtilisateur.length > 0 ? (
          <div className="nova-liens-navigateur">
            {liensUtilisateur.map((lien) => (
              <button
                key={lien}
                type="button"
                className="nova-bouton-navigateur"
                aria-label={`Ouvrir ${lien} dans le navigateur gen3`}
                onClick={() => window.open(urlNavigateur(lien), "_blank", "noopener")}
              >
                🌐 Ouvrir dans le navigateur gen3 · {hoteLisible(lien)}
              </button>
            ))}
          </div>
        ) : null}

        {!m.enCours ? (
          <div className="nova-meta">
            {bot && m.modele ? <span className="modele">{m.modele}</span> : null}
            <span>{heure(m.date)}</span>
            {bot ? (
              <button
                type="button"
                aria-label={lectureActive ? "Arrêter la lecture vocale" : "Écouter ce message à voix haute"}
                className="nova-lecture-bouton"
                onClick={() => (lectureActive ? onArreterLecture() : onEcouter())}
              >
                {lectureActive ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1" /></svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 010 7" /><path d="M18.5 5.5a9 9 0 010 13" /></svg>
                )}
                {lectureActive ? "Arrêter" : "Écouter"}
              </button>
            ) : null}
            <button type="button" aria-label="Copier le message" onClick={() => onCopier(m.content)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></svg>
              Copier
            </button>
            {bot && m.serverId ? (
              <>
                <button
                  type="button"
                  aria-label="Bonne réponse"
                  className={m.feedback === "up" ? "nova-feedback actif" : "nova-feedback"}
                  onClick={() => onFeedback(m, "up")}
                >
                  <svg viewBox="0 0 24 24" fill={m.feedback === "up" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 9V5a3 3 0 00-3-3l-4 9v11h11.28a2 2 0 002-1.7l1.38-9a2 2 0 00-2-2.3zM7 22H4a2 2 0 01-2-2v-7a2 2 0 012-2h3" /></svg>
                </button>
                <button
                  type="button"
                  aria-label="Réponse à améliorer"
                  className={m.feedback === "down" ? "nova-feedback actif" : "nova-feedback"}
                  onClick={() => onFeedback(m, "down")}
                >
                  <svg viewBox="0 0 24 24" fill={m.feedback === "down" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 15v4a3 3 0 003 3l4-9V2H5.72a2 2 0 00-2 1.7l-1.38 9a2 2 0 002 2.3zm7-13h2.67A2.31 2.31 0 0122 4v7a2.31 2.31 0 01-2.33 2H17" /></svg>
                </button>
              </>
            ) : null}
            {bot && m.telemetrie ? (
              <button
                type="button"
                className="nova-feedback"
                aria-expanded={debugOuvert}
                onClick={() => setDebugOuvert((v) => !v)}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 12h-4l-3 9L9 3l-3 9H2" /></svg>
                Neurones
              </button>
            ) : null}
            {bot && dernierBot ? (
              <button type="button" aria-label="Régénérer la réponse" onClick={onRegenerer}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M23 4v6h-6M1 20v-6h6" /><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" /></svg>
                {m.erreur ? "Réessayer" : "Régénérer"}
              </button>
            ) : null}
            {!bot && dernierUser ? (
              <button type="button" aria-label="Modifier le message" onClick={onModifier}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" /></svg>
                Modifier
              </button>
            ) : null}
          </div>
        ) : null}

        {m.telemetrie?.langage?.derivation?.length ? (
          <details className="nova-derivation">
            <summary>Dérivation pas à pas — comment gen3 a ÉTABLI cette réponse</summary>
            <ol>
              {m.telemetrie.langage.derivation.map((e, i) => (
                <li key={i}><strong>{e.etape}</strong> — {e.detail}</li>
              ))}
            </ol>
          </details>
        ) : null}

        {debugOuvert && m.telemetrie ? (
          <div className="nova-telemetrie" role="status">
            <div className="ligne"><span>Source</span><code>{m.telemetrie.langage.source}</code></div>
            <div className="ligne"><span>Intention</span><code>{m.telemetrie.intention}</code></div>
            {m.telemetrie.langage.scoreAppariement !== null ? (
              <div className="ligne"><span>Score d&apos;appariement</span><code>{m.telemetrie.langage.scoreAppariement.toFixed(3)}</code></div>
            ) : null}
            <div className="ligne"><span>Cache</span><code>{m.telemetrie.langage.cache ?? "—"}</code></div>
            <div className="ligne"><span>Résonance max</span><code>{m.telemetrie.scoreResonance.toFixed(3)}</code></div>
            {m.telemetrie.latenceMs !== null ? (
              <div className="ligne"><span>Latence moteur</span><code>{m.telemetrie.latenceMs} ms</code></div>
            ) : null}
            {m.telemetrie.motsCles.length > 0 ? (
              <div className="ligne"><span>Mots-clés</span><code>{m.telemetrie.motsCles.join(", ")}</code></div>
            ) : null}
            {Object.keys(m.telemetrie.resonances).length > 0 ? (
              <div className="ligne"><span>Pools actifs</span><code>{Object.entries(m.telemetrie.resonances).map(([p, v]) => `${p} ${v.toFixed(2)}`).slice(0, 6).join(" · ")}</code></div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
});

/* ================= Page ================= */

export default function NovaChat() {
  /* ---- État React (miroirs refs pour les flux async) ---- */
  const [convs, setConvs] = React.useState<NovaConversation[]>([]);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [effort, setEffort] = React.useState<EffortId>("equilibre");
  const [outils, setOutils] = React.useState<string[]>([]);
  const [rechercheWeb, setRechercheWeb] = React.useState(false);
  // Parité Gemini — Deep Research : orchestration multi-axes (plan →
  // recherches → pages ouvertes → rapport structuré) activée pour un tour.
  const [rechercheProfonde, setRechercheProfonde] = React.useState(false);
  const [fichiers, setFichiers] = React.useState<NovaPiece[]>([]);
  const [saisie, setSaisie] = React.useState("");
  const [recherche, setRecherche] = React.useState("");
  /* RECHERCHE GLOBALE (LOT 13, it.44) : le champ de la sidebar câble la
   * porte sémantique /api/workspace/conversations/search (Qdrant + repli
   * textuel R2) — on retrouve une conversation par le SENS de son contenu,
   * pas seulement par son titre. */
  const [rechercheGlobale, setRechercheGlobale] = React.useState<{
    enCours: boolean;
    mode: "semantic" | "text" | null;
    resultats: ResultatRechercheGlobale[];
    erreur: string | null;
  }>({ enCours: false, mode: null, resultats: [], erreur: null });
  const [enCours, setEnCours] = React.useState(false);
  const [statut, setStatut] = React.useState("Prête — demandez-lui tout");
  /* RÉFLEXION VIVANTE (demande propriétaire : « gen3 doit montrer à
   * l'utilisateur qu'il est en pleine réflexion ») : la phase est déduite
   * UNIQUEMENT des événements réels du flux (status/run_created/step_update)
   * et le libellé serveur prime — aucune phase n'est jamais inventée. */
  const [phaseReflexion, setPhaseReflexion] = React.useState<PhaseReflexion>("reflexion");
  const [libelleFlux, setLibelleFlux] = React.useState<string | null>(null);
  const [sidebarOuverte, setSidebarOuverte] = React.useState(false);
  const [reduite, setReduite] = React.useState(false); // GLM : volet latéral repliable (desktop)
  const [popOutils, setPopOutils] = React.useState(false);
  const [popEffort, setPopEffort] = React.useState(false);
  const [popModele, setPopModele] = React.useState(false); // GLM : sélecteur de modèle/effort (barre haute)
  const [apps, setApps] = React.useState<NovaAppConnectee[] | null>(null);
  const [apisPersos, setApisPersos] = React.useState<NovaApiPerso[]>([]);
  const [chargementApps, setChargementApps] = React.useState(false);
  const [connexionApp, setConnexionApp] = React.useState<string | null>(null);
  const [basVisible, setBasVisible] = React.useState(false);
  const [toast, setToast] = React.useState<{ texte: string; cle: number } | null>(null);
  const [charge, setCharge] = React.useState(false);
  const [dropActif, setDropActif] = React.useState(false);
  /* AGENT LIVE SOUS LE CHAT : voile plein écran activable depuis le
     composer (commande 6) — l'agent live vit DANS le chat. */
  const [liveOuvert, setLiveOuvert] = React.useState(false);
  /* Chat voix : indicateur « lecture vocale en cours » de la réponse IA. */
  const [lectureVocale, setLectureVocale] = React.useState(false);
  /* VOIX SYNCHRONISÉE (demande propriétaire 2026-12-16 : « parler en voix
   * naturelle et en synchronisation avec le texte sur l'écran ») : la phrase
   * EN COURS de lecture, avec l'identifiant du message lu — le fil surligne
   * la phrase dans la bulle et un bandeau sous-titre l'affiche en clair. */
  const [lectureSync, setLectureSync] = React.useState<{ messageId: string; index: number; total: number; phrase: string } | null>(null);
  /* Écouter un message du fil (bouton 🔊 sous la bulle) : lecture phrase par
   * phrase calée sur l'écran ; un second appui (ou ✕) arrête proprement. */
  const ecouterMessage = React.useCallback((messageId: string, contenu: string) => {
    cancelSpeech();
    setLectureVocale(false);
    if (!contenu.trim()) {
      setLectureSync(null);
      return;
    }
    setLectureSync({ messageId, index: 0, total: 0, phrase: "" });
    const lance = parlerAvecSynchro(contenu, {
      onPhrase: (index, total, phrase) => setLectureSync({ messageId, index, total, phrase }),
      onFin: () => setLectureSync(null),
    });
    if (!lance) setLectureSync(null); // synthèse indisponible : reste textuel
  }, []);
  const arreterLecture = React.useCallback(() => {
    cancelSpeech();
    setLectureSync(null);
    setLectureVocale(false);
  }, []);
  /* COMPTE (style Gemini : avatar/entrée compte en haut à droite) :
   * null = identité en cours de résolution (rien d'affiché — aucun
   * clignotement), true = connecté (lien Paramètres), false = invité
   * (bouton « Se connecter »). */
  const [authentifie, setAuthentifie] = React.useState<boolean | null>(null);

  /* MÉDIA WEBGPU — le GPU de l'utilisateur génère (photoréalisme, voix
   * humaine, vidéo). Le hook consomme les événements `webgpu_media` du
   * flux et insère les médias générés localement dans le fil. */
  const mediaWebGpu = useWebGpuMedia({
    onMessage: (message, _artifact) => {
      const id = activeIdRef.current;
      if (!id) return;
      majConvs(
        convsRef.current.map((c) =>
          c.id !== id
            ? c
            : {
                ...c,
                messages: [
                  ...c.messages,
                  {
                    id: message.id,
                    role: "assistant" as const,
                    content: message.content,
                    date: Date.now(),
                    modele: "gen3-media-engine-v1",
                    enCours: false,
                    ...(message.imageUrl ? { imageUrl: message.imageUrl } : {}),
                    ...(message.audioUrl ? { audioUrl: message.audioUrl } : {}),
                  },
                ],
              },
        ),
      );
      descendre();
    },
    onProgress: () => undefined,
    onStatut: (s) => setStatut(s ?? "Prête — demandez-lui tout"),
  });

  const convsRef = React.useRef<NovaConversation[]>([]);
  const activeIdRef = React.useRef<string | null>(null);
  const effortRef = React.useRef<EffortId>("equilibre");
  const outilsRef = React.useRef<Set<string>>(new Set());
  const rechercheWebRef = React.useRef(false);
  const rechercheProfondeRef = React.useRef(false);
  const controleurRef = React.useRef<AbortController | null>(null);
  /* Chat voix : le tour courant a-t-il été initié par la voix (dictée) ?
   * Consumé à la réponse (événement done → TTS) puis réarmé. */
  const dernierTourVocalRef = React.useRef(false);
  const saisieRef = React.useRef<HTMLTextAreaElement | null>(null);
  const messagesRef = React.useRef<HTMLDivElement | null>(null);
  const procheBasRef = React.useRef(true);
  const indexSaisieRef = React.useRef(-1);
  const toastTimerRef = React.useRef<number | null>(null);
  const convCouranteRef = React.useRef<string | null>(null);
  const majMessageRef = React.useRef<
    ((convId: string, msgId: string, maj: (m: NovaMessage) => NovaMessage) => void) | null
  >(null);

  /* ---- Synchronisation refs ⇄ state ---- */
  const majConvs = React.useCallback((next: NovaConversation[]) => {
    convsRef.current = next;
    setConvs(next);
  }, []);

  const majActiveId = React.useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveId(id);
  }, []);

  const majEffort = React.useCallback((id: EffortId) => {
    effortRef.current = id;
    setEffort(id);
  }, []);

  const basculerRechercheWeb = React.useCallback(() => {
    rechercheWebRef.current = !rechercheWebRef.current;
    setRechercheWeb(rechercheWebRef.current);
  }, []);

  // Parité Gemini — bascule du mode Deep Research (par message, comme la
  // recherche web : le bouton s'arme pour le PROCHAIN message puis se désarme).
  const basculerRechercheProfonde = React.useCallback(() => {
    rechercheProfondeRef.current = !rechercheProfondeRef.current;
    setRechercheProfonde(rechercheProfondeRef.current);
  }, []);

  const afficherToast = React.useCallback((texte: string, duree = 2400) => {
    setToast({ texte, cle: Date.now() });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), duree);
  }, []);

  const copierPressePapiers = React.useCallback(
    (texte: string, message = "Copié dans le presse-papiers") => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(texte).then(
          () => afficherToast(message),
          () => {
            if (fallbackCopier(texte)) afficherToast(message);
            else afficherToast("Copie impossible");
          },
        );
      } else if (fallbackCopier(texte)) afficherToast(message);
      else afficherToast("Copie impossible");
    },
    [afficherToast],
  );

  /**
   * FEEDBACK 👍/👎 — POST /api/ai/feedback avec la clé de paire cortex
   * (télémétrie du tour) : le signal humain pilote DIRECTEMENT la plasticité
   * d'usage (👍 renforce, 👎 affaiblit) en plus d'alimenter les leçons qualité.
   */
  const envoyerFeedback = React.useCallback(
    (message: NovaMessage, note: "up" | "down") => {
      const conv = convsRef.current.find((c) => c.id === activeIdRef.current);
      if (!conv?.serverId || !message.serverId) return;
      if (message.feedback) return; // anti-double-vote
      majConvs(
        convsRef.current.map((c) =>
          c.id !== conv.id
            ? c
            : { ...c, messages: c.messages.map((m) => (m.id === message.id ? { ...m, feedback: note } : m)) },
        ),
      );
      void (async () => {
        try {
          const response = await authFetch("/api/ai/feedback", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              conversationId: conv.serverId,
              messageId: message.serverId,
              rating: note,
              ...(message.telemetrie?.langage.cle ? { pairKey: message.telemetrie.langage.cle } : {}),
            }),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          afficherToast(
            note === "up"
              ? "Merci — le cortex renforce cette paire"
              : "Noté — cette réponse perd du poids à chaque rappel",
          );
        } catch {
          // Retire le miroir visuel : l'utilisateur peut réessayer.
          majConvs(
            convsRef.current.map((c) =>
              c.id !== conv.id
                ? c
                : { ...c, messages: c.messages.map((m) => (m.id === message.id ? { ...m, feedback: undefined } : m)) },
            ),
          );
          afficherToast("Feedback non transmis — réessayez");
        }
      })();
    },
    [afficherToast, majConvs],
  );

  /* ---- Persistance ---- */
  const sauvegarder = React.useCallback(() => {
    try {
      const tries = [...convsRef.current].sort((a, b) => b.maj - a.maj).slice(0, CFG.maxConvs);
      localStorage.setItem(
        cleActive,
        JSON.stringify({ convs: tries, activeId: activeIdRef.current, effort: effortRef.current }),
      );
    } catch {
      /* stockage plein ou indisponible : on continue en mémoire */
    }
  }, []);

  /* ---- Chargement initial ---- */
  React.useEffect(() => {
    let annule = false;
    (async () => {
      // CONFIDENTIALITÉ : l'identité est résolue AVANT tout chargement du
      // cache local (deux systèmes d'auth couverts par /api/auth/session).
      let uid: string | null = null;
      try {
        const reponse = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" });
        if (reponse.ok) {
          // FIX sonde vidéo 2026-11-12 : le payload r2 réel porte l'UID
          // SOUS user.uid — la lecture racine corps.uid résolvait JAMAIS
          // l'identité (chat en mode invité en session valide : cache
          // utilisateur, fusion d'historique et rattrapage inopérants).
          uid = resoudreUidSession(await reponse.json());
        }
      } catch {
        uid = null;
      }
      if (annule) return;
      // Compte (haut à droite) : reflète l'identité résolue ci-dessus.
      setAuthentifie(Boolean(uid));
      // Migration à sens unique : l'ancienne clé partagée est supprimée —
      // aucune conversation ne doit survivre à un changement de compte.
      try { localStorage.removeItem(CFG.cle); } catch { /* stockage indisponible */ }
      cleActive = clePourUtilisateur(uid);
      const etat = chargerEtat();
      let actif = etat.activeId;
      if (!etat.convs.some((c) => c.id === actif)) actif = etat.convs[0]?.id ?? null;
      convsRef.current = etat.convs;
      activeIdRef.current = actif;
      effortRef.current = etat.effort;
      setConvs(etat.convs);
      setActiveId(actif);
      setEffort(etat.effort);
      setCharge(true);
      // SYNCHRONISATION SERVEUR DE L'HISTORIQUE (suite repositionnement
      // Gemini) : pour un utilisateur résolu, la liste serveur (méta, 50
      // dernières) est fusionnée au cache local — les conversations créées
      // sur un autre appareil apparaissent dans « Récents » et sont
      // hydratées à la sélection. CONFIDENTIALITÉ : jamais pour l'invite
      // (compartiment isolé) ; en cas d'échec réseau, le cache local reste
      // la vérité affichée.
      if (uid) {
        try {
          const response = await authFetch("/api/workspace/conversations?limit=50");
          if (annule) return;
          if (response.ok) {
            const data = (await response.json().catch(() => ({}))) as {
              conversations?: ConversationServeurMeta[];
            };
            const serveurs = Array.isArray(data.conversations) ? data.conversations : [];
            if (serveurs.length > 0) {
              const fusion = fusionnerHistoriqueServeur(
                convsRef.current,
                serveurs,
                idSuivant,
                Date.now(),
                CFG.maxConvs,
              );
              if (fusion.nouvelles > 0 || fusion.misesAJour > 0) {
                convsRef.current = fusion.convs;
                // L'actif local peut avoir été éjecté du plafond : repli sûr.
                if (!fusion.convs.some((c) => c.id === activeIdRef.current)) {
                  activeIdRef.current = fusion.convs[0]?.id ?? null;
                  setActiveId(activeIdRef.current);
                }
                setConvs(fusion.convs);
                sauvegarder();
              }
            }
          }
        } catch {
          /* historique serveur indisponible : le cache local reste affiché */
        }

        // LIVRAISONS EN ARRIÈRE-PLAN (constat sonde vidéo 2026-11-12) : la
        // production vidéo peut se TERMINER pendant que la page est fermée —
        // le message « Votre vidéo est prête » est persisté côté serveur,
        // mais au retour le fil actif restauré du cache local n'affichait
        // JAMAIS ce message (hydraterSiStub ne traite que les stubs vides),
        // contrevenant à la promesse « livrée directement dans ce fil,
        // même si vous fermez la page ». Rattrapage DOUX du fil actif : les
        // messages serveur absents du cache local (serverId inconnu) sont
        // ajoutés À LA SUITE — jamais d'écrasement local, jamais de doublon
        // (fusion par serverId), jamais pour l'invite.
        try {
          const convRattrapage = convsRef.current.find((c) => c.id === activeIdRef.current);
          const sidRattrapage = convRattrapage?.serverId;
          if (convRattrapage && sidRattrapage) {
            const repDetail = await authFetch(`/api/workspace/conversations/${encodeURIComponent(sidRattrapage)}`);
            if (!annule && repDetail.ok) {
              const detail = (await repDetail.json().catch(() => ({}))) as DetailConversationServeur;
              const serveurs = messagesDepuisServeur(detail, Date.now(), idSuivant);
              const idsLocaux = new Set(
                (convRattrapage.messages as Array<{ serverId?: string }>)
                  .map((m) => m.serverId)
                  .filter((sid): sid is string => typeof sid === "string" && sid.length > 0),
              );
              const nouveaux = serveurs.filter((m) => !m.serverId || !idsLocaux.has(m.serverId));
              if (nouveaux.length > 0) {
                convsRef.current = convsRef.current.map((c) =>
                  c.id !== convRattrapage.id
                    ? c
                    : { ...c, messages: [...c.messages, ...nouveaux] },
                );
                setConvs(convsRef.current);
                sauvegarder();
              }
            }
          }
        } catch {
          /* rattrapage indisponible : le cache local reste affiché */
        }
      }
    })();
    return () => {
      annule = true;
    };
    // sauvegarder est stable (useCallback à dépendances vides) : le montage
    // ne doit s'exécuter qu'une fois, la synchro serveur en fait partie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- ÉCRITURE PROGRESSIVE (tampon lissé) ----
   * Le flux NDJSON livre des deltas par paquets ; ce tampon révèle le texte
   * PROGRESSIVEMENT (mot à mot visuellement) : l'IA « écrit » sa réponse au
   * lieu de l'afficher d'un bloc. La cadence s'adapte au retard :
   * rattrapage fluide si le backlog grandit, aucun blocage si le flux finit. */
  const fluxEcritureRef = React.useRef<Map<string, { cible: string; montre: number }>>(new Map());
  const ecritureTimerRef = React.useRef<number | null>(null);

  const arreterHorlogeEcriture = React.useCallback(() => {
    if (ecritureTimerRef.current !== null) {
      window.clearInterval(ecritureTimerRef.current);
      ecritureTimerRef.current = null;
    }
  }, []);

  const tickEcriture = React.useCallback(() => {
    const flux = fluxEcritureRef.current;
    if (flux.size === 0) {
      arreterHorlogeEcriture();
      return;
    }
    for (const [msgId, etat] of flux) {
      const restant = etat.cible.length - etat.montre;
      if (restant <= 0) continue;
      // Palier adaptatif : petit retard → mot à mot ; gros backlog → rattrapage.
      const palier = Math.max(1, Math.ceil(restant / 28));
      let prochaine = etat.montre + palier;
      // Coupure « mot » : si un espace tombe dans la fenêtre révélée, y couper.
      if (restant > 10) {
        const fenetre = etat.cible.slice(Math.max(etat.montre, prochaine - 14), prochaine + 1);
        const espace = fenetre.lastIndexOf(" ");
        if (espace >= 0) {
          const coupure = Math.max(etat.montre, prochaine - 14) + espace;
          if (coupure > etat.montre && coupure <= etat.cible.length) prochaine = coupure;
        }
      }
      etat.montre = Math.min(prochaine, etat.cible.length);
      const convId = convCouranteRef.current;
      if (convId) {
        majMessageRef.current?.(convId, msgId, (m) => ({ ...m, content: etat.cible.slice(0, etat.montre) }));
      }
    }
  }, [arreterHorlogeEcriture]);

  const demarrerHorlogeEcriture = React.useCallback(() => {
    if (ecritureTimerRef.current === null) {
      ecritureTimerRef.current = window.setInterval(tickEcriture, CFG.cadenceEcriture);
    }
  }, [tickEcriture]);

  /** Empile un delta reçu du flux dans le tampon d'écriture. */
  const empilerDelta = React.useCallback(
    (msgId: string, delta: string) => {
      const flux = fluxEcritureRef.current;
      const etat = flux.get(msgId) ?? { cible: "", montre: 0 };
      etat.cible += delta;
      flux.set(msgId, etat);
      demarrerHorlogeEcriture();
    },
    [demarrerHorlogeEcriture],
  );

  /** Termine l'écriture d'un message : révèle immédiatement tout le reste. */
  const terminerEcriture = React.useCallback(
    (msgId: string) => {
      const etat = fluxEcritureRef.current.get(msgId);
      if (etat) {
        const convId = convCouranteRef.current;
        if (convId && etat.montre < etat.cible.length) {
          majMessageRef.current?.(convId, msgId, (m) => ({ ...m, content: etat.cible }));
        }
        fluxEcritureRef.current.delete(msgId);
      }
      if (fluxEcritureRef.current.size === 0) arreterHorlogeEcriture();
    },
    [arreterHorlogeEcriture],
  );

  React.useEffect(() => () => arreterHorlogeEcriture(), [arreterHorlogeEcriture]);

  /* ---- Aides ---- */
  const conversationActive = React.useCallback(
    () => convsRef.current.find((c) => c.id === activeIdRef.current) || null,
    [],
  );

  const proche = React.useCallback(() => {
    const m = messagesRef.current;
    if (!m) return true;
    return m.scrollHeight - m.scrollTop - m.clientHeight < 160;
  }, []);

  const descendre = React.useCallback((force = false) => {
    const m = messagesRef.current;
    if (!m) return;
    if (force || procheBasRef.current) m.scrollTop = m.scrollHeight;
  }, []);

  React.useEffect(() => {
    descendre();
  }, [convs, descendre]);

  const nouvelleConversation = React.useCallback((): NovaConversation => {
    const conv: NovaConversation = { id: idSuivant(), titre: "Nouvelle conversation", messages: [], maj: Date.now() };
    majConvs([conv, ...convsRef.current]);
    majActiveId(conv.id);
    return conv;
  }, [majActiveId, majConvs]);

  /* ---- Fichiers (chips locales + validation) ---- */
  const viderFichiers = React.useCallback((liste: NovaPiece[]) => {
    liste.forEach((f) => f.apercu && URL.revokeObjectURL(f.apercu));
  }, []);

  const ajouterFichiers = React.useCallback(
    (liste: FileList | File[]) => {
      const max = CFG.maxFichierOctets;
      const maxMo = Math.round(max / (1024 * 1024));
      // INSTANTANÉ AVANT FILE D'ATTENTE (incidence réelle it.143, 2026-11-10,
      // production) : FileList est une vue LIVE sur l'input — le handler
      // appelle `e.target.value = ""` APRÈS cette mise en file, et React
      // exécute l'updater au rendu, ALORS la vue est déjà vidée :
      // Array.from(liste) ≡ [] → pièce jointe perdue SILENCIEUSEMENT (aucun
      // toast, aucune puce, message envoyé sans fichier). On matérialise
      // nom/taille/type/fichier AVANT la mise en file d'attente d'état —
      // l'ajout redevient indépendant du calendrier de rendu.
      const instantane = instantaneFichiers(liste);
      setFichiers((courants) => {
        const suivants = [...courants];
        for (const f of instantane) {
          if (suivants.length >= CFG.maxFichiers) {
            afficherToast(`Maximum ${CFG.maxFichiers} fichiers par message.`);
            break;
          }
          if (f.taille > max) {
            afficherToast(`« ${f.nom} » dépasse ${maxMo} Mo.`);
            continue;
          }
          suivants.push({
            nom: f.nom,
            taille: f.taille,
            type: f.type,
            fichier: f.fichier,
            apercu: f.image ? URL.createObjectURL(f.fichier) : null,
          });
        }
        return suivants;
      });
    },
    [afficherToast],
  );

  const retirerFichier = React.useCallback((index: number) => {
    setFichiers((courants) => {
      if (courants[index]?.apercu) URL.revokeObjectURL(courants[index].apercu as string);
      return courants.filter((_, i) => i !== index);
    });
  }, []);

  // IMAGE MODIFIÉE → CONVERSATION (demande propriétaire 2026-12-11) : la
  // carte image gén3 (éditeur canvas) émet « gen3:joindre-fichier » ; le
  // chat réutilise SON flux d'attachements (import réel, aperçu, envoi).
  React.useEffect(() => {
    const surJoindre = (e: Event) => {
      const detail = (e as CustomEvent<{ fichiers?: File[] }>).detail;
      if (detail?.fichiers?.length) ajouterFichiers(detail.fichiers);
    };
    window.addEventListener("gen3:joindre-fichier", surJoindre);
    return () => window.removeEventListener("gen3:joindre-fichier", surJoindre);
  }, [ajouterFichiers]);

  /* ---- Plugins : applications connectées + API personnelles ---- */
  const chargerApps = React.useCallback(async () => {
    if (apps !== null || chargementApps) return;
    setChargementApps(true);
    try {
      const [repConns, repApis] = await Promise.all([
        fetch("/api/integrations/composio/connections", { cache: "no-store" }).catch(() => null),
        fetch("/api/custom-apis", { cache: "no-store" }).catch(() => null),
      ]);
      const connectees: NovaAppConnectee[] = [];
      if (repConns?.ok) {
        const data = (await repConns.json().catch(() => ({}))) as {
          connections?: Array<{ id: string; toolkit: string; label: string; enabled: boolean; verified: boolean }>;
        };
        for (const c of Array.isArray(data.connections) ? data.connections : []) {
          if (c?.toolkit && c?.enabled && c?.verified) {
            connectees.push({ id: c.id, toolkit: c.toolkit, label: c.label || c.toolkit });
          }
        }
      }
      setApps(connectees);
      if (repApis?.ok) {
        const data = (await repApis.json().catch(() => ({}))) as { apis?: NovaApiPerso[] };
        setApisPersos(Array.isArray(data.apis) ? data.apis.filter((a) => a?.enabled) : []);
      } else {
        setApisPersos([]);
      }
    } catch {
      setApps([]);
    } finally {
      setChargementApps(false);
    }
  }, [apps, chargementApps]);

  /** Connexion OAuth d'une application depuis le chat (redirection). */
  const connecterApp = React.useCallback(
    async (toolkit: string) => {
      if (connexionApp) return;
      setConnexionApp(toolkit);
      try {
        const rep = await fetch("/api/integrations/composio/connect", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ toolkit }),
        });
        if (rep.ok) {
          const data = (await rep.json().catch(() => ({}))) as { authorizationUrl?: string };
          if (data.authorizationUrl) {
            window.location.assign(data.authorizationUrl);
            return;
          }
        }
      } catch {
        /* redirection impossible : on reste sur place */
      }
      setConnexionApp(null);
      afficherToast("Connexion impossible pour le moment");
    },
    [afficherToast, connexionApp],
  );

  const basculerOutil = React.useCallback((id: string) => {
    const next = new Set(outilsRef.current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    outilsRef.current = next;
    setOutils([...next]);
  }, []);

  const libelleOutil = React.useCallback(
    (slug: string) => {
      if (slug.startsWith("api-")) {
        const api = apisPersos.find((a) => `api-${a.id}` === slug);
        if (api) return `🔗 ${api.name}`;
      }
      const app = apps?.find((a) => a.toolkit === slug);
      return app ? `${iconeApp(slug)} ${app.label}` : slug;
    },
    [apisPersos, apps],
  );

  const changerEffort = React.useCallback(
    (id: EffortId) => {
      majEffort(id);
      setPopEffort(false);
      sauvegarder();
    },
    [majEffort, sauvegarder],
  );

  /* ---- Génération réelle (streaming NDJSON + écriture progressive) ---- */

  const majMessage = React.useCallback(
    (convId: string, msgId: string, maj: (m: NovaMessage) => NovaMessage) => {
      majConvs(
        convsRef.current.map((c) =>
          c.id !== convId ? c : { ...c, maj: Date.now(), messages: c.messages.map((m) => (m.id === msgId ? maj(m) : m)) },
        ),
      );
    },
    [majConvs],
  );

  // Le tampon d'écriture appelle majMessage via une ref (pas de dépendance circulaire).
  React.useEffect(() => {
    majMessageRef.current = majMessage;
  }, [majMessage]);

  /** Exécute un tour réel : conversation serveur paresseuse, téléversement,
   *  puis consommation du flux NDJSON (écriture progressive via le tampon). */
  // Référence d'auto-réparation : permet à lancerGeneration de se relancer
  // lui-même (conversation serveur disparue) sans se référencer dans ses
  // propres dépendances.
  const lancerGenerationRef = React.useRef<
    (conv: NovaConversation, message: string, pieces: NovaPiece[], piecesDejaTeleversees?: NovaPieceApi[], dejaReessaie?: boolean) => Promise<void>
  >(null);

  const lancerGeneration = React.useCallback(
    async (conv: NovaConversation, message: string, pieces: NovaPiece[], piecesDejaTeleversees?: NovaPieceApi[], dejaReessaieIntrouvable?: boolean) => {
      convCouranteRef.current = conv.id;

      // 1) Conversation serveur (paresseuse : créée au premier message).
      if (!conv.serverId) {
        try {
          const r = await fetch("/api/workspace/conversations", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ title: conv.titre }),
          });
          if (!r.ok) {
            const d = (await r.json().catch(() => ({}))) as { error?: string };
            throw new Error(d.error ?? "Impossible de créer la conversation.");
          }
          const d = (await r.json()) as { conversation: { id: string } };
          conv.serverId = d.conversation.id;
          majConvs(convsRef.current.slice());
        } catch (e) {
          throw e instanceof Error ? e : new Error("Impossible de créer la conversation.");
        }
      }

      // 2) Pièces jointes : téléversement réel, import RÉEL (/api/files/import
      //    — fileId du contenu converti stocké en base, injecté au prompt du
      //    moteur), puis descripteur du tour. Échec d'import : attachment sans
      //    fileId, envoi maintenu.
      let piecesApi: NovaPieceApi[] = piecesDejaTeleversees ?? [];
      if (piecesApi.length === 0 && pieces.length > 0) {
        setStatut("Téléversement des pièces jointes…");
        const resultat = await uploadPermanentFiles(pieces.map((p) => p.fichier));
        if (resultat.uploaded.length === 0) {
          throw new Error(resultat.failed[0]?.error || "Le téléversement des fichiers a échoué.");
        }
        piecesApi = await Promise.all(
          resultat.uploaded.map(async (u) => ({
            filename: u.filename,
            path: u.path,
            contentType: u.contentType,
            sizeBytes: u.sizeBytes,
            ...(await importerFichierImporte(u)),
          })),
        );
      }
      // Persister les descripteurs sur le dernier message utilisateur : la
      // régénération (« Réessayer ») re-transmettra EXACTEMENT les mêmes
      // pièces jointes (R2 permanent + fileId) au lieu d'un tableau vide.
      if (piecesApi.length > 0) {
        const dernierUser = [...conv.messages].reverse().find((m) => m.role === "user");
        if (dernierUser) dernierUser.attachments = piecesApi;
      }

      // 3) Flux NDJSON du tour.
      const controller = new AbortController();
      controleurRef.current = controller;
      setEnCours(true);
      setStatut("Gen3ia écrit…");
      // RÉFLEXION VIVANTE : nouvelle requête → l'indicateur du fil repart
      // de « gen3 réfléchit… » (jamais d'une phase d'un tour précédent).
      setPhaseReflexion("reflexion");
      setLibelleFlux(null);

      const def = EFFORTS[effortRef.current];
      // Plugins : les connecteurs activés (apps externes + « api-<id> »)
      // accompagnent le tour — le moteur injecte les actions réelles au
      // planificateur (composio.execute / custom_api.*).
      const connecteurs = [...outilsRef.current].slice(0, 8);
      const corps: Record<string, unknown> = {
        message,
        timezone: safeClientTimezone(),
        // Parité Gemini — le niveau d'effort choisi pilote de VRAIS budgets
        // moteur (fenêtre, contexte, temps, self-review, directive).
        reasoningEffort: effortRef.current,
        ...(piecesApi.length > 0 ? { attachments: piecesApi } : {}),
        ...(def.provider && def.model ? { provider: def.provider, model: def.model } : {}),
        ...(connecteurs.length > 0 ? { connectors: connecteurs } : {}),
        // Bouton « Recherche web » : la recherche réelle est FORCÉE côté serveur.
        ...(rechercheWebRef.current ? { webSearch: true } : {}),
        // Bouton « Recherche approfondie » : Deep Research gen3 côté serveur.
        ...(rechercheProfondeRef.current ? { research: true } : {}),
      };

      const streamId = idSuivant();
      majConvs(
        convsRef.current.map((c) =>
          c.id !== conv.id
            ? c
            : { ...c, messages: [...c.messages, { id: streamId, role: "assistant", content: "", date: Date.now(), enCours: true }] },
        ),
      );
      descendre(true);

      let contenu = "";
      let recu = false;
      const echec = new Error();
      try {
        const response = await fetch(`/api/workspace/conversations/${conv.serverId}/messages/stream`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(corps),
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) {
          const d = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(d.error ?? "Le message n'a pas pu être traité.");
        }
        if (!response.body) throw new Error("Flux indisponible.");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const dispatch = (ligne: string) => {
          const trimmed = ligne.trim();
          if (!trimmed) return;
          let event: ConversationStreamEvent;
          try {
            event = JSON.parse(trimmed) as ConversationStreamEvent;
          } catch {
            return; // ligne partielle/invalide : ignorée
          }
          switch (event.type) {
            case "status": {
              setStatut(event.label);
              // RÉFLEXION VIVANTE : le libellé RÉEL du serveur prime dans le
              // fil ; la phase ne bouge que si l'événement en porte une.
              setLibelleFlux(event.label || null);
              const prochaine = phaseDepuisEvenement(event);
              if (prochaine) setPhaseReflexion(prochaine);
              break;
            }
            case "message_delta":
              recu = true;
              contenu += event.delta;
              // Écriture progressive : le delta entre dans le tampon, le
              // texte est révélé mot à mot par l'horloge (pas d'un bloc).
              empilerDelta(streamId, event.delta);
              break;
            case "message_complete":
              recu = true;
              contenu = event.message.content || contenu;
              terminerEcriture(streamId);
              majMessage(conv.id, streamId, (m) => ({
                ...m,
                serverId: event.message.id,
                content: contenu,
                modele: event.message.model || m.modele,
                ...(event.message.imageUrl ? { imageUrl: event.message.imageUrl } : {}),
                ...(event.message.audioUrl ? { audioUrl: event.message.audioUrl } : {}),
              }));
              break;
            case "turn_telemetry":
              // Mode debug : télémétrie brute attachée au message en cours
              // (source cortex, score, intention, cache — jamais le contenu).
              majMessage(conv.id, streamId, (m) => ({ ...m, telemetrie: event.raw }));
              break;
            case "webgpu_media": {
              // MÉDIA WEBGPU — le tour est délégué au GPU de l'utilisateur :
              // génération locale (photoréalisme / voix / vidéo) puis
              // persistance serveur. Repli automatique via l'API dédiée.
              void mediaWebGpu.traiter({
                jobId: event.jobId,
                conversationId: event.conversationId,
                kind: event.kind,
                prompt: event.prompt,
                ratio: event.ratio,
                durationSeconds: event.durationSeconds,
                ...(typeof (event as unknown as { voix?: unknown }).voix === "string"
                  ? { voix: (event as unknown as { voix: string }).voix }
                  : {}),
                engine: event.engine,
              });
              break;
            }
            case "artifact_created": {
              // LIVRAISON MÉDIA DANS LE FIL (2026-11-12) : l'artefact audio
              // (storagePath permanent → URL canonique) devient un lecteur.
              // Historiquement ignoré — le média généré n'apparaissait
              // JAMAIS dans la conversation. (les cartes vidéo de production
              // sont retirées avec la génération vidéo — it.153.)
              const ar = event.artifact;
              if (ar.type === "audio" && typeof ar.storagePath === "string" && ar.storagePath.startsWith("users/") && ar.storagePath.includes("/permanent/")) {
                majMessage(conv.id, streamId, (m) => ({
                  ...m,
                  audioUrl: m.audioUrl ?? `/api/media/durable?path=${encodeURIComponent(ar.storagePath as string)}`,
                }));
              }
              break;
            }
            case "done": {
              const final = event.assistantMessage;
              const suggestions = final.suggestions ?? [];
              terminerEcriture(streamId);
              majMessage(conv.id, streamId, (m) => ({
                ...m,
                serverId: final.id || m.serverId,
                content: final.content || contenu,
                modele: final.model || def.nom,
                enCours: false,
                ...(final.imageUrl ? { imageUrl: final.imageUrl } : {}),
                ...(final.audioUrl ? { audioUrl: final.audioUrl } : {}),
                ...(final.videoProjectId ? { videoProjectId: final.videoProjectId } : {}),
              }));
              if (suggestions.length > 0) {
                majConvs(
                  convsRef.current.map((c) =>
                    c.id !== conv.id ? c : { ...c, suggestions: suggestions.slice(0, 4) },
                  ),
                );
              }
              /* Chat voix : réponse LUE uniquement si le tour a été dicté —
               * les tours écrits normaux restent silencieux (pas de TTS intrusif).
               * VOIX HUMAINE : Kokoro (WebGPU local) d'abord — vraie voix
               * neuronale française ; repli Web Speech puis textuel. */
              if (dernierTourVocalRef.current) {
                dernierTourVocalRef.current = false;
                const texteVoix = final.content || contenu;
                if (texteVoix.trim()) {
                  setLectureVocale(true);
                  // Lecture asynchrone HORS du dispatch (fonction sync) :
                  void (async () => {
                    const humaine = await mediaWebGpu.lireVoixHumaine(texteVoix.slice(0, 2000));
                    if (humaine) {
                      // Indicateur approximatif (fin réelle dans le blob audio).
                      setTimeout(() => setLectureVocale(false), Math.min(texteVoix.length * 80, 60000));
                    } else {
                      // VOIX SYNCHRONISÉE : la lecture Web Speech est calée
                      // phrase par phrase sur le fil (sous-titre + surlignage).
                      const parle = parlerAvecSynchro(texteVoix, {
                        onPhrase: (index, total, phrase) =>
                          setLectureSync({ messageId: final.id ?? "", index, total, phrase }),
                        onFin: () => {
                          setLectureVocale(false);
                          setLectureSync(null);
                        },
                      });
                      if (!parle) setLectureVocale(false); // synthèse indisponible : reste textuel
                    }
                  })();
                }
              }
              break;
            }
            case "error":
              throw new Error(event.message || "Erreur en cours de génération.");
            case "run_created":
              // RÉFLEXION VIVANTE : un plan d'exécution vient d'être créé →
              // « gen3 organise sa réponse… » (phase réelle du flux).
              setPhaseReflexion("planification");
              break;
            case "step_update": {
              // RÉFLEXION VIVANTE : étape du run (outil réel appelé → «
              // utilise ses outils » ; compréhension → « analyse votre
              // demande »…). null = l'étape ne porte rien d'affichable.
              const prochaine = phaseDepuisEvenement(event);
              if (prochaine) setPhaseReflexion(prochaine);
              break;
            }
            default:
              // approval_created / artifact_created / billing :
              // non rendus dans cette UI épurée — la persistance serveur
              // reste consultable dans /workspace/conversations.
              break;
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lignes = buffer.split("\n");
          buffer = lignes.pop() ?? "";
          for (const ligne of lignes) dispatch(ligne);
        }
        dispatch(buffer);

        // Sécurité : le flux s'est refermé sans « done » → on fige le message.
        terminerEcriture(streamId);
        majMessage(conv.id, streamId, (m) => ({ ...m, enCours: false, modele: m.modele || def.nom }));
      } catch (err) {
        const interrompu = controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError");
        terminerEcriture(streamId);
        if (interrompu) {
          majMessage(conv.id, streamId, (m) => ({
            ...m,
            content: contenu.trim() ? `${contenu}\n\n⏹ *Génération arrêtée.*` : "⏹ *Génération arrêtée.*",
            enCours: false,
            modele: def.nom,
          }));
        } else {
          echec.message = err instanceof Error ? err.message : "Erreur de génération.";
          (echec as Error & { partiel?: boolean }).partiel = recu || contenu.trim().length > 0;
          if (recu || contenu.trim()) {
            majMessage(conv.id, streamId, (m) => ({
              ...m,
              content: `${contenu}\n\n⚠️ ${echec.message}`,
              erreur: true,
              enCours: false,
            }));
          } else {
            // Rien reçu : la bulle fantôme disparaît, le message utilisateur
            // est restitué au composer par l'appelant.
            majConvs(
              convsRef.current.map((c) =>
                c.id !== conv.id ? c : { ...c, messages: c.messages.filter((m) => m.id !== streamId) },
              ),
            );
          }
          // AUTO-RÉPARATION (incidence 2026-12-14 « Conversation introuvable ») :
          // l'écriture serveur a été acceptée puis perdue (stockage saturé) —
          // la conversation vient de disparaître ENTRE création et tour. On
          // répare UNE fois : serverId purgé, conversation recréée au prochain
          // appel, tour relancé sans double téléversement (piecesApi prêt).
          const messageErreur = err instanceof Error ? err.message : "";
          if (
            !dejaReessaieIntrouvable &&
            !recu &&
            !contenu.trim() &&
            messageErreur.includes("Conversation introuvable") &&
            conv.serverId &&
            lancerGenerationRef.current
          ) {
            console.warn("[nova-chat] conversation serveur disparue — recréation automatique");
            conv.serverId = undefined;
            majConvs(
              convsRef.current.map((c) => (c.id === conv.id ? { ...c, serverId: undefined } : c)),
            );
            return lancerGenerationRef.current(conv, message, pieces, piecesApi.length > 0 ? piecesApi : undefined, true);
          }
          throw echec; // remonté à envoyer() pour le repli composer + toast
        }
      } finally {
        controleurRef.current = null;
        setEnCours(false);
        setStatut("Prête — demandez-lui tout");
        // RÉFLEXION VIVANTE : tour terminé (done / erreur / arrêt) →
        // remise à zéro propre ; l'indicateur a déjà disparu du fil dès la
        // première réponse (garde `enCours && !content` sur la bulle).
        setPhaseReflexion("reflexion");
        setLibelleFlux(null);
        sauvegarder();
        dernierTourVocalRef.current = false; // tour terminé : réarmement voix
      }
    },
    [descendre, empilerDelta, majConvs, majMessage, mediaWebGpu, sauvegarder, terminerEcriture],
  );

  /* ---- Envoi d'un message ---- */
  const envoyer = React.useCallback(
    async (texteBrut?: string) => {
      if (controleurRef.current) return; // une génération à la fois

      const message = (texteBrut ?? saisie).trim();
      const pieces = fichiers;
      if ((!message && pieces.length === 0) || message.length > CFG.maxCaracteres) return;

      const conv = conversationActive() || nouvelleConversation();
      if (!conv.messages.length) {
        conv.titre = (message || pieces[0]?.nom || "Nouvelle conversation").slice(0, 45);
      }
      conv.suggestions = undefined;

      const userMsg: NovaMessage = {
        id: idSuivant(),
        role: "user",
        content: message,
        date: Date.now(),
        fichiers: pieces.map((f) => ({ nom: f.nom, taille: f.taille, type: f.type })),
      };
      conv.messages = [...conv.messages, userMsg];
      conv.maj = Date.now();
      majConvs(convsRef.current.slice());

      setSaisie("");
      indexSaisieRef.current = -1;
      setFichiers([]);
      // La recherche web est une option PAR MESSAGE : elle se désactive après l'envoi.
      rechercheWebRef.current = false;
      setRechercheWeb(false);
      // Idem pour la recherche approfondie (Deep Research) : option par message.
      rechercheProfondeRef.current = false;
      setRechercheProfonde(false);
      descendre(true);

      // L'API exige un message non vide : un envoi « fichiers seuls » porte
      // une consigne par défaut, les pièces jointes voyageant à part.
      const messageApi = message || (pieces.length > 1 ? "Analyse les fichiers joints." : "Analyse le fichier joint.");

      try {
        await lancerGeneration(conv, messageApi, pieces);
        viderFichiers(pieces);
      } catch (err) {
        // Erreur SANS contenu reçu : le message utilisateur revient dans le
        // composer (rien n'est perdu). Avec contenu partiel : le fil conserve
        // l'échange et le toast suffit.
        const partiel = (err as { partiel?: boolean }).partiel === true;
        if (!partiel) {
          majConvs(
            convsRef.current.map((c) =>
              c.id !== conv.id ? c : { ...c, messages: c.messages.filter((m) => m.id !== userMsg.id) },
            ),
          );
          setSaisie(message);
          setFichiers(pieces);
          // HONNÊTETÉ (incidence réelle 2026-11-10) : la cause réelle était
          // jetée — l'utilisateur ne voyait qu'un texte générique et ne
          // savait ni ce qui cassait, ni quoi faire. Le message d'erreur
          // ACTIONNABLE (audit 25-a/25-d, humanizeStorageError) atteint
          // désormais le toast ; le générique reste le repli.
          const raison = err instanceof Error && err.message ? err.message.slice(0, 180) : "";
          afficherToast(
            raison
              ? `Erreur de génération — ${raison} Le message est conservé dans la zone de saisie.`
              : "Erreur de génération — le message est conservé dans la zone de saisie.",
            6000,
          );
          console.error("[nova-chat] envoi impossible :", err);
        } else {
          viderFichiers(pieces);
          afficherToast("Erreur de génération", 6000);
        }
        sauvegarder();
        saisieRef.current?.focus();
      }
    },
    [afficherToast, conversationActive, descendre, fichiers, lancerGeneration, majConvs, nouvelleConversation, saisie, sauvegarder, viderFichiers],
  );
  lancerGenerationRef.current = lancerGeneration;

  /* ---- Chat voix (envoi sans prompt écrit) ----
   * Envoi vide + bouton d'envoi → le bouton devient un micro : le transcript
   * final est injecté puis ENVOYÉ automatiquement, et la réponse IA est lue
   * (voir événement done). Re-clic pendant l'écoute = annulation. */
  const saisieVocale = useVoiceInput({
    onTranscript: (texte) => {
      dernierTourVocalRef.current = true;
      setSaisie(texte); // injection dans l'état de saisie
      void envoyer(texte); // envoi automatique sans seconde action
    },
    onErreur: (message) => afficherToast(message),
  });

  /* ---- Régénération : renvoie le dernier message utilisateur ---- */
  const regenerer = React.useCallback(async () => {
    const conv = conversationActive();
    if (!conv || controleurRef.current) return;
    while (conv.messages.length && conv.messages[conv.messages.length - 1].role === "assistant") {
      conv.messages = conv.messages.slice(0, -1);
    }
    const dernierUser = conv.messages[conv.messages.length - 1];
    if (!dernierUser || dernierUser.role !== "user") {
      majConvs(convsRef.current.slice());
      return;
    }
    majConvs(convsRef.current.slice());
    try {
      // Les descripteurs persistés sur le message (R2 permanent + fileId) sont
      // re-transmis tels quels : pas de re-téléversement, le fichier joint au
      // tour PRÉCÉDENT reste bien analysé par le tour régénéré.
      await lancerGeneration(conv, dernierUser.content, [], dernierUser.attachments ?? []);
    } catch {
      afficherToast("Erreur de génération");
    }
  }, [afficherToast, conversationActive, lancerGeneration, majConvs]);

  /* ---- Édition du dernier message utilisateur ---- */
  const modifierDernier = React.useCallback(() => {
    const conv = conversationActive();
    if (!conv || controleurRef.current) return;
    const idx = conv.messages.map((m) => m.role).lastIndexOf("user");
    if (idx < 0) return;
    const m = conv.messages[idx];
    conv.messages = conv.messages.slice(0, idx);
    setSaisie(m.content);
    indexSaisieRef.current = -1;
    majConvs(convsRef.current.slice());
    sauvegarder();
    saisieRef.current?.focus();
  }, [conversationActive, majConvs, sauvegarder]);

  /* ---- Conversations : sélection, suppression, renommage, export ---- */
  /* Hydratation des STUBS multi-appareils (suite repositionnement Gemini) :
   * une conversation importée de la liste serveur n'a que sa méta (messages
   * vides) — à la sélection, son détail est récupéré et rempli. Garde
   * d'idempotence (un seul vol par serverId) et garde anti-écrasement : un
   * fil local devenu non vide entre-temps (l'utilisateur a écrit) n'est
   * JAMAIS remplacé. */
  const hydratationEnCoursRef = React.useRef<Set<string>>(new Set());
  const hydraterSiStub = React.useCallback(
    async (id: string) => {
      const conv = convsRef.current.find((c) => c.id === id);
      if (!conv?.serverId || conv.messages.length > 0) return;
      const sid = conv.serverId;
      if (hydratationEnCoursRef.current.has(sid)) return;
      hydratationEnCoursRef.current.add(sid);
      try {
        const response = await authFetch(`/api/workspace/conversations/${encodeURIComponent(sid)}`);
        const data = (await response.json().catch(() => ({}))) as DetailConversationServeur;
        if (!response.ok || !data.conversation) return;
        const messages = messagesDepuisServeur(data, Date.now(), idSuivant);
        const actuelle = convsRef.current.find((c) => c.id === id);
        if (!actuelle || actuelle.messages.length > 0) return; // interaction en cours
        majConvs(
          convsRef.current.map((c) =>
            c.id !== id
              ? c
              : {
                  ...c,
                  messages: [...messages, ...c.messages],
                  titre: data.conversation?.title ?? c.titre,
                },
          ),
        );
        sauvegarder();
      } catch {
        /* stub conservé : l'utilisateur peut quand même écrire dans le fil */
      } finally {
        hydratationEnCoursRef.current.delete(sid);
      }
    },
    [majConvs, sauvegarder],
  );

  const selectionnerConversation = React.useCallback(
    (id: string) => {
      if (id === activeIdRef.current) {
        setSidebarOuverte(false);
        return;
      }
      controleurRef.current?.abort();
      controleurRef.current = null;
      setFichiers((courants) => {
        viderFichiers(courants);
        return [];
      });
      majActiveId(id);
      void hydraterSiStub(id);
      setSidebarOuverte(false);
      sauvegarder();
    },
    [hydraterSiStub, majActiveId, sauvegarder, viderFichiers],
  );

  /* ---- Recherche globale (LOT 13, it.44) ----
   * Requête SERVEUR débouncée (350 ms) vers /api/workspace/conversations/
   * search — session développeur/utilisateur via authFetch (jamais de
   * fetch brut). Garde anti-réponse périmée : un compteur d'ordre fait
   * qu'une réponse arrivée après une frappe plus récente est ignorée. */
  const ordreRechercheRef = React.useRef(0);
  React.useEffect(() => {
    const requete = recherche.trim();
    if (requete.length < 2) {
      ordreRechercheRef.current += 1;
      setRechercheGlobale({ enCours: false, mode: null, resultats: [], erreur: null });
      return;
    }
    const monOrdre = ++ordreRechercheRef.current;
    setRechercheGlobale((courant) => ({ ...courant, enCours: true, erreur: null }));
    const minuterie = setTimeout(async () => {
      try {
        const response = await authFetch(
          `/api/workspace/conversations/search?q=${encodeURIComponent(requete)}`,
        );
        // Une frappe plus récente a déjà lancé une autre requête : on ignore
        // cette réponse périmée (jamais de résultats contradictoires à l'écran).
        if (monOrdre !== ordreRechercheRef.current) return;
        const data = (await response.json().catch(() => ({}))) as {
          mode?: "semantic" | "text";
          results?: ResultatRechercheGlobale[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
        setRechercheGlobale({
          enCours: false,
          mode: data.mode ?? "text",
          resultats: Array.isArray(data.results) ? data.results.slice(0, 10) : [],
          erreur: null,
        });
      } catch (e) {
        if (monOrdre !== ordreRechercheRef.current) return;
        setRechercheGlobale({
          enCours: false,
          mode: null,
          resultats: [],
          erreur: e instanceof Error ? e.message : "Recherche indisponible.",
        });
      }
    }, 350);
    return () => clearTimeout(minuterie);
  }, [recherche]);

  /** Ouvre un résultat de la recherche globale : la conversation existe
   *  déjà dans le cache local (même appareil) → sélection directe ;
   *  sinon (créée sur un autre appareil) → IMPORT depuis la porte serveur
   *  GET /api/workspace/conversations/[id] (détail complet, ownership
   *  re-vérifié côté route) puis sélection. Un résultat d'un autre compte
   *  ne peut jamais être ouvert (404 côté serveur, ligne du cache R2
   *  scopée par utilisateur). */
  const ouvrirResultatRecherche = React.useCallback(
    async (resultat: ResultatRechercheGlobale) => {
      const locale = convsRef.current.find((c) => c.serverId === resultat.conversationId);
      if (locale) {
        selectionnerConversation(locale.id);
        return;
      }
      try {
        setRechercheGlobale((courant) => ({ ...courant, enCours: true }));
        const response = await authFetch(
          `/api/workspace/conversations/${encodeURIComponent(resultat.conversationId)}`,
        );
        const data = (await response.json().catch(() => ({}))) as DetailConversationServeur;
        if (!response.ok || !data.conversation) throw new Error("Conversation introuvable.");
        // Import fidèle au format local (messages serveur → NovaMessage via
        // le mapping partagé de sync-historique) ; le contenu reste
        // l'autorité serveur (même mécanique que /workspace).
        const convImportee: NovaConversation = {
          id: idSuivant(),
          serverId: data.conversation.id ?? resultat.conversationId,
          titre: data.conversation.title ?? resultat.title,
          maj: Date.parse(data.conversation.updatedAt ?? "") || Date.now(),
          messages: messagesDepuisServeur(data, Date.now(), idSuivant),
        };
        // Anti-doublon : un import concurrent pourrait déjà avoir ajouté la
        // conversation entre-temps (double-clic sur le même résultat).
        if (convsRef.current.some((c) => c.serverId === convImportee.serverId)) {
          selectionnerConversation(
            convsRef.current.find((c) => c.serverId === convImportee.serverId)!.id,
          );
          return;
        }
        majConvs([convImportee, ...convsRef.current]);
        majActiveId(convImportee.id);
        setSidebarOuverte(false);
        sauvegarder();
      } catch {
        afficherToast("Impossible d'ouvrir cette conversation ici.");
      } finally {
        setRechercheGlobale((courant) => ({ ...courant, enCours: false }));
      }
    },
    [afficherToast, majActiveId, majConvs, sauvegarder, selectionnerConversation],
  );

  const supprimerConversation = React.useCallback(
    async (id: string) => {
      const conv = convsRef.current.find((c) => c.id === id);
      if (id === activeIdRef.current) controleurRef.current?.abort();
      const avant = convsRef.current.slice();
      const restantes = avant.filter((c) => c.id !== id);
      const actifAvant = activeIdRef.current;
      if (actifAvant === id) majActiveId(restantes[0]?.id ?? null);
      majConvs(restantes);
      sauvegarder();
      if (!conv?.serverId) {
        afficherToast("Conversation supprimée");
        return;
      }
      try {
        // Suppression serveur réellement attendue : sans ce contrôle, la conversation « ressusciterait »
        // dans /chat et /workspace alors que l'interface locale prétend l'avoir supprimée.
        const response = await authFetch(`/api/workspace/conversations/${conv.serverId}`, { method: "DELETE" });
        if (!response.ok) throw new Error(`suppression refusée (HTTP ${response.status})`);
        afficherToast("Conversation supprimée");
      } catch {
        // Échec serveur (session expirée, quota, R2 indisponible) : on remet la conversation dans la
        // liste plutôt que de laisser croire à une suppression qui n'a pas eu lieu.
        if (!convsRef.current.some((c) => c.id === id)) {
          majConvs(avant);
          if (actifAvant === id) majActiveId(actifAvant);
          sauvegarder();
        }
        afficherToast("Suppression impossible — réessaie plus tard.");
      }
    },
    [afficherToast, majActiveId, majConvs, sauvegarder],
  );

  const renommerConversation = React.useCallback(
    (id: string) => {
      const conv = convsRef.current.find((c) => c.id === id);
      if (!conv) return;
      const nouveau = window.prompt("Nouveau titre de la conversation :", conv.titre);
      if (!nouveau || !nouveau.trim()) return;
      conv.titre = nouveau.trim().slice(0, 60);
      majConvs(convsRef.current.slice());
      sauvegarder();
      if (conv.serverId) {
        void fetch(`/api/workspace/conversations/${conv.serverId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: conv.titre }),
        }).catch(() => undefined);
      }
    },
    [majConvs, sauvegarder],
  );

  const exporterConversation = React.useCallback(() => {
    const conv = conversationActive();
    if (!conv || !conv.messages.length) {
      afficherToast("Rien à exporter pour le moment");
      return;
    }
    const corps = conv.messages
      .map((m) => {
        const auteur = m.role === "user" ? "Vous" : "Gen3ia";
        return `**${auteur}** · ${new Date(m.date).toLocaleString("fr-FR")}\n\n${m.content}`;
      })
      .join("\n\n---\n\n");
    const contenu = `# ${conv.titre}\n\n${corps}\n`;
    const nomFichier = (conv.titre.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "conversation").slice(0, 50) + ".md";
    const url = URL.createObjectURL(new Blob([contenu], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = nomFichier;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    afficherToast("Conversation exportée");
  }, [afficherToast, conversationActive]);

  /* ---- Nouvelle conversation (bouton / Ctrl+K) ---- */
  const boutonNouveau = React.useCallback(() => {
    controleurRef.current?.abort();
    const conv = conversationActive();
    if (conv && !conv.messages.length) {
      saisieRef.current?.focus();
      setSidebarOuverte(false);
      return;
    }
    nouvelleConversation();
    setFichiers((courants) => {
      viderFichiers(courants);
      return [];
    });
    sauvegarder();
    setSidebarOuverte(false);
    saisieRef.current?.focus();
  }, [conversationActive, nouvelleConversation, sauvegarder, viderFichiers]);

  /* ---- Raccourcis clavier globaux ---- */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        boutonNouveau();
      }
      if (e.key === "Escape") {
        setPopOutils(false);
        setPopEffort(false);
        setPopModele(false);
        setSidebarOuverte(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [boutonNouveau]);

  /* ---- Défilement : bouton « en bas » ---- */
  const onScrollMessages = React.useCallback(() => {
    const p = proche();
    procheBasRef.current = p;
    setBasVisible(!p);
  }, [proche]);

  /* ---- Saisie : redimensionnement + historique ↑/↓ ---- */
  const redimensionner = React.useCallback(() => {
    const t = saisieRef.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 200) + "px";
  }, []);

  React.useEffect(() => {
    redimensionner();
  }, [saisie, redimensionner]);

  const naviguerHistorique = React.useCallback(
    (sens: 1 | -1) => {
      const conv = conversationActive();
      const saisiesUtil = conv ? conv.messages.filter((m) => m.role === "user").map((m) => m.content) : [];
      if (!saisiesUtil.length) return false;
      indexSaisieRef.current = Math.max(-1, Math.min(saisiesUtil.length - 1, indexSaisieRef.current + sens));
      const texte = indexSaisieRef.current === -1 ? "" : saisiesUtil[saisiesUtil.length - 1 - indexSaisieRef.current];
      setSaisie(texte);
      return true;
    },
    [conversationActive],
  );

  const onKeyDownSaisie = React.useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        void envoyer();
      } else if (e.key === "ArrowUp" && !saisie.trim()) {
        if (naviguerHistorique(1)) e.preventDefault();
      } else if (e.key === "ArrowDown" && indexSaisieRef.current >= 0) {
        if (naviguerHistorique(-1)) e.preventDefault();
      }
    },
    [envoyer, naviguerHistorique, saisie],
  );

  const onPasteSaisie = React.useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const fs = Array.from(e.clipboardData?.files ?? []);
      if (fs.length) {
        e.preventDefault();
        ajouterFichiers(fs);
      }
    },
    [ajouterFichiers],
  );

  /* ---- ARRIÈRE-PLAN (session 10) : soumission + relève des résultats ----
   * Le résultat est écrit côté serveur dans le fil : le rattrapage existant
   * (fusion par serverId au chargement) l'affiche au retour de l'utilisateur
   * même après un quit / refresh / perte de réseau — la boucle appareil
   * heartbeat pendant que l'onglet vit (priorité appareil), l'ouvrier VPS
   * prend le relais à l'expiration du bail. */
  const boucleArrierePlanRef = React.useRef<(() => void) | null>(null);
  const boucleConvRef = React.useRef<string | null>(null);

  const envoyerEnArrierePlan = React.useCallback(async () => {
    const texte = saisie.trim();
    if (!texte) {
      afficherToast("Écrivez d'abord votre demande, puis lancez-la en arrière-plan.");
      return;
    }
    const conv = conversationActive();
    if (!conv?.serverId) {
      afficherToast("Lancez d'abord un message normal pour créer la conversation.");
      return;
    }
    const resultat = await soumettreTacheArrierePlan(conv.serverId, texte);
    if (!resultat) {
      afficherToast("Soumission impossible (hors ligne ?). Réessayez une fois reconnecté.");
      return;
    }
    setSaisie("");
    indexSaisieRef.current = -1;
    if (boucleConvRef.current !== conv.serverId) {
      boucleArrierePlanRef.current?.();
      boucleArrierePlanRef.current = demarrerBoucleAppareil(conv.serverId);
      boucleConvRef.current = conv.serverId;
    }
    afficherToast(
      resultat.repliConfigure
        ? "Tâche en arrière-plan : le résultat arrivera dans cette conversation, même si vous fermez la page."
        : "Tâche en arrière-plan (appareil seul) : le résultat arrivera dans cette conversation tant que la page reste ouverte.",
      3600,
    );
  }, [saisie, conversationActive, afficherToast]);

  // RELÈVE : au changement de conversation et toutes les 30 s tant que la
  // page est ouverte — le balayage serveur livre les résultats arrivés
  // pendant l'absence et le fil se met à jour (fusion serverId).
  React.useEffect(() => {
    let annule = false;
    const relever = async (): Promise<void> => {
      const conv = convsRef.current.find((c) => c.id === activeIdRef.current);
      const sid = conv?.serverId;
      if (!sid) return;
      const releve = await relayerResultats(sid);
      if (annule || !releve || releve.livrees <= 0) return;
      const reponse = await authFetch(`/api/workspace/conversations/${encodeURIComponent(sid)}`);
      if (!reponse.ok) return;
      const detail = (await reponse.json().catch(() => ({}))) as DetailConversationServeur;
      const serveurs = messagesDepuisServeur(detail, Date.now(), idSuivant);
      const idsLocaux = new Set(
        (conv.messages as Array<{ serverId?: string }>)
          .map((m) => m.serverId)
          .filter((s): s is string => typeof s === "string" && s.length > 0),
      );
      const nouveaux = serveurs.filter((m) => !m.serverId || !idsLocaux.has(m.serverId));
      if (nouveaux.length > 0) {
        convsRef.current = convsRef.current.map((c) =>
          c.id !== conv.id ? c : { ...c, messages: [...c.messages, ...nouveaux] },
        );
        setConvs(convsRef.current);
        sauvegarder();
        afficherToast("Résultat d'arrière-plan livré dans cette conversation.");
      }
    };
    const minuteur = setInterval(() => void relever().catch(() => undefined), 30_000);
    void relever().catch(() => undefined);
    return () => {
      annule = true;
      clearInterval(minuteur);
    };
  }, [activeId, afficherToast, sauvegarder]); // sauvegarder : useCallback stable

  // Arrêt propre de la boucle appareil au démontage uniquement.
  React.useEffect(() => {
    return () => {
      boucleArrierePlanRef.current?.();
      boucleArrierePlanRef.current = null;
      boucleConvRef.current = null;
    };
  }, []);


  const onDrop = React.useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDropActif(false);
      ajouterFichiers(e.dataTransfer.files);
    },
    [ajouterFichiers],
  );

  /* ---- Rendu dérivé ---- */
  const conv = convs.find((c) => c.id === activeId) ?? null;
  const filtre = recherche.trim().toLowerCase();
  const listeFiltree = convs
    .filter((c) => c.titre.toLowerCase().includes(filtre))
    .sort((a, b) => b.maj - a.maj);

  const groupes: Array<{ titre: string; convs: NovaConversation[] }> = [];
  for (const c of listeFiltree) {
    const g = groupeDe(c.maj);
    const dernier = groupes[groupes.length - 1];
    if (dernier && dernier.titre === g) dernier.convs.push(c);
    else groupes.push({ titre: g, convs: [c] });
  }

  const messages = conv?.messages ?? [];
  const idxBot = messages.map((m) => m.role).lastIndexOf("assistant");
  const idxUser = messages.map((m) => m.role).lastIndexOf("user");
  const dernierMessage = messages[messages.length - 1];
  const suggestions =
    dernierMessage && dernierMessage.role === "assistant" && !dernierMessage.erreur && !dernierMessage.enCours
      ? conv?.suggestions?.length
        ? conv.suggestions
        : suggestionsPour(dernierMessage.content)
      : null;

  const longueur = saisie.length;
  /* Chat voix : envoi vide + voix supportée → le bouton devient un micro
   * (dicter puis envoyer automatiquement) au lieu d'être désactivé. */
  const envoiVide = !saisie.trim() && fichiers.length === 0;
  const voixEcoute = saisieVocale.etat === "ecoute";
  const envoiDesactive = enCours ? false : ((envoiVide && !saisieVocale.supported) || longueur > CFG.maxCaracteres);

  return (
    <div className={`nova${reduite ? " reduite" : ""}`}>
      <div className={`nova-overlay${sidebarOuverte ? " ouvert" : ""}`} onClick={() => setSidebarOuverte(false)} />

      {/* ================= Sidebar historique ================= */}
      <aside className={`nova-sidebar${sidebarOuverte ? " ouvert" : ""}`} aria-label="Historique des conversations">
        <div className="nova-brand">
          <div className="nova-logo" aria-hidden="true">G</div>
          <div className="nova-brand-nom">
            Gen3ia
            <small>Votre IA souveraine</small>
          </div>
        </div>
        <button type="button" className="nova-nouveau" onClick={boutonNouveau} title="Nouvelle conversation (Ctrl+K)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true" width="15" height="15"><path d="M12 5v14M5 12h14" /></svg>
          Nouvelle conversation
        </button>
        <input
          className="nova-recherche"
          type="search"
          placeholder="Rechercher une conversation…"
          aria-label="Rechercher une conversation"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
        />
        <nav className="nova-liste" aria-label="Conversations" tabIndex={0}>
          {/* RECHERCHE GLOBALE (LOT 13) : résultats serveur (sémantique ou
           * texte) au-dessus de l'historique local — on retrouve une
           * conversation par le SENS de son contenu, pas seulement par son
           * titre. */}
          {recherche.trim().length >= 2 ? (
            <section className="nova-recherche-globale" aria-label="Résultats de la recherche globale">
              <div className="nova-rg-entete">
                <span>Recherche globale</span>
                {rechercheGlobale.mode === "semantic" ? (
                  <span className="nova-rg-badge" title="Correspondance par le sens du contenu">sémantique</span>
                ) : rechercheGlobale.mode === "text" ? (
                  <span className="nova-rg-badge nova-rg-badge-texte" title="Correspondance par les titres">titres</span>
                ) : null}
                {rechercheGlobale.enCours ? <span className="nova-rg-charge">…</span> : null}
              </div>
              {rechercheGlobale.erreur ? (
                <div className="nova-rg-erreur" role="alert">{rechercheGlobale.erreur}</div>
              ) : rechercheGlobale.resultats.length === 0 && !rechercheGlobale.enCours ? (
                <div className="nova-rg-vide">Aucune conversation retrouvée</div>
              ) : (
                rechercheGlobale.resultats.map((r) => (
                  <div
                    key={r.conversationId}
                    className="nova-rg-resultat"
                    role="button"
                    tabIndex={0}
                    onClick={() => void ouvrirResultatRecherche(r)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void ouvrirResultatRecherche(r);
                    }}
                  >
                    <span className="nova-conv-titre">{r.title}</span>
                    {r.excerpt ? <span className="nova-rg-extrait">« {r.excerpt} »</span> : null}
                    <span className="nova-rg-meta">
                      {r.messageCount} message{r.messageCount > 1 ? "s" : ""}
                      {typeof r.score === "number" ? ` · pertinence ${Math.round(r.score * 100)} %` : ""}
                    </span>
                  </div>
                ))
              )}
            </section>
          ) : null}
          {/* TITRE « RÉCENTS » (style Gemini) : l'historique de conversations
           * est la première chose visible sous la recherche — masqué pendant
           * une recherche (les résultats globaux prennent le relais). */}
          {recherche.trim().length < 2 ? <div className="nova-groupe">Récents</div> : null}
          {charge && groupes.length === 0 ? (
            <div className="nova-vide">{convs.length ? "Aucun résultat" : "Aucune conversation pour le moment"}</div>
          ) : null}
          {groupes.map((g) => (
            <React.Fragment key={g.titre}>
              <div className="nova-groupe">{g.titre}</div>
              {g.convs.map((c) => (
                <div
                  key={c.id}
                  className={`nova-conv${c.id === activeId ? " actif" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => selectionnerConversation(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") selectionnerConversation(c.id);
                  }}
                >
                  <span className="nova-conv-titre">{c.titre}</span>
                  <span className="nova-conv-actions">
                    <button
                      type="button"
                      aria-label="Renommer"
                      onClick={(e) => {
                        e.stopPropagation();
                        renommerConversation(c.id);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      aria-label="Supprimer"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (window.confirm(`Supprimer « ${c.titre} » ?`)) supprimerConversation(c.id);
                      }}
                    >
                      ×
                    </button>
                  </span>
                </div>
              ))}
            </React.Fragment>
          ))}
          {/* SECTION « CAPACITÉS » (style Gemini — les Gems) : les espaces
           * majeurs de la plateforme rejoignables DEPUIS la conversation —
           * le chat est la surface principale, les consoles en sont les
           * capacités. Masquée pendant une recherche globale. */}
          {recherche.trim().length < 2 ? (
            <section className="nova-capacites" aria-label="Capacités de la plateforme">
              <div className="nova-groupe">Capacités</div>
              {CAPACITES_PLATEFORME.map((capacite) => (
                <Link
                  key={capacite.href}
                  href={capacite.href}
                  className="nova-cap-lien"
                  onClick={() => setSidebarOuverte(false)}
                >
                  <span className="nova-cap-ico" aria-hidden="true">{capacite.ico}</span>
                  <span className="nova-cap-label">{capacite.label}</span>
                </Link>
              ))}
            </section>
          ) : null}
        </nav>
        <CarteAutoApprentissage />
        <div className="nova-sidebar-pied">
          {/* (Le lien mort /workspace « Conversations serveur » est retiré —
           * l'historique serveur vit déjà dans « Récents » ci-dessus.) */}
          <Link href="/settings">Paramètres</Link>
          <Link href="/status">État du service</Link>
        </div>
      </aside>

      {/* ================= Zone principale ================= */}
      <main className="nova-main">
        <header className="nova-topbar">
          <button
            type="button"
            className="nova-bouton-ico nova-burger"
            aria-label="Ouvrir l'historique"
            onClick={() => setSidebarOuverte(true)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
          </button>
          {/* GLM : replier/déplier le volet latéral (desktop) */}
          <button
            type="button"
            className="nova-bouton-ico nova-replie"
            aria-label={reduite ? "Afficher l'historique" : "Réduire l'historique"}
            aria-pressed={reduite}
            title={reduite ? "Afficher le volet latéral" : "Réduire le volet latéral"}
            onClick={() => setReduite((r) => !r)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></svg>
          </button>

          {/* GLM : sélecteur de modèle & effort dans la barre haute */}
          <div className="nova-modele-zone nova-zone-relative">
            <button
              type="button"
              className="nova-modele-chip"
              aria-haspopup="true"
              aria-expanded={popModele}
              onClick={() => {
                setPopEffort(false);
                setPopOutils(false);
                setPopModele((o) => !o);
              }}
              title="Modèle & effort de réflexion"
            >
              <span className="puce" aria-hidden="true" />
              Gen3 · {EFFORT_LABEL_COURT[effort]}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true" width="13" height="13"><path d="M6 9l6 6 6-6" /></svg>
            </button>
            {popModele ? (
              <div className="nova-popover modeles" role="menu">
                <div className="nova-pop-titre">Effort de réflexion de Gen3</div>
                {(Object.keys(EFFORTS) as EffortId[]).map((id) => (
                  <button
                    type="button"
                    key={id}
                    className={`nova-pop-item${effort === id ? " selected" : ""}`}
                    role="menuitemradio"
                    aria-checked={effort === id}
                    onClick={() => {
                      changerEffort(id);
                      setPopModele(false);
                    }}
                  >
                    <span className="ico" aria-hidden="true">{EFFORTS[id].ico}</span>
                    <span className="txt">
                      {EFFORTS[id].nom}
                      <span className="sub">{EFFORTS[id].sub}</span>
                    </span>
                    <span className="coche" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="nova-statut" role="status">{statut}</div>

          {/* Indicateur permanent : état du moteur mesuré (sondes publiques)
              + temps de réponse annoncé avec repli garanti (axe 1, audit 2 nov.). */}
          <IndicateurMoteur />

          <div className="nova-topbar-actions">
            <button type="button" className="nova-bouton-ico" onClick={exporterConversation} aria-label="Exporter la conversation en Markdown" title="Exporter (.md)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>
            </button>
            <ThemeToggle compact />
            {/* COMPTE (style Gemini, haut à droite) : connecté → Paramètres ;
             * invité → « Se connecter » (l'identité est déjà résolue au
             * montage pour le scoping du cache). null = rien (aucun
             * clignotement pendant la résolution). */}
            {authentifie === true ? (
              <Link href="/settings" className="nova-bouton-ico" aria-label="Compte et paramètres" title="Compte et paramètres">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" /></svg>
              </Link>
            ) : authentifie === false ? (
              <Link href="/login" className="nova-connexion">Se connecter</Link>
            ) : null}
          </div>
        </header>

        <section
          className={`nova-messages${messages.length === 0 ? " vide" : ""}`}
          ref={messagesRef}
          role="log"
          aria-live="polite"
          aria-label="Conversation"
          aria-busy={enCours}
          // A11y (axe scrollable-region-focusable) : le fil défile au clavier
          // dès qu'il déborde — la région scrollable doit être focusable.
          tabIndex={0}
          onScroll={onScrollMessages}
        >
          {messages.length === 0 ? (
            <div className="nova-accueil">
              <div className="nova-accueil-logo" aria-hidden="true">G</div>
              <h2>
                Salut, je suis <span className="gradient-text">Gen3ia</span>
              </h2>
              <p>
                Je pilote toute la plateforme : demandez-moi de créer un agent, de planifier une tâche, de générer
                une image, une vidéo, un document — décrivez simplement votre besoin.
              </p>
            </div>
          ) : (
            <div className="nova-fil">
              {messages.map((m, i) => (
                <MessageView
                  key={m.id}
                  m={m}
                  dernierBot={i === idxBot}
                  dernierUser={i === idxUser && idxUser > idxBot}
                  phase={phaseReflexion}
                  libelleFlux={libelleFlux}
                  onCopier={copierPressePapiers}
                  onRegenerer={() => {
                    void regenerer();
                  }}
                  onModifier={modifierDernier}
                  onFeedback={envoyerFeedback}
                  lectureActive={lectureSync && lectureSync.messageId === m.id && lectureSync.phrase ? { phrase: lectureSync.phrase, index: lectureSync.index, total: lectureSync.total } : null}
                  onEcouter={() => ecouterMessage(m.id, m.content)}
                  onArreterLecture={arreterLecture}
                />
              ))}
              {suggestions ? (
                <div className="nova-suggestions">
                  {suggestions.map((texte) => (
                    <button type="button" key={texte} className="nova-chip-sugg" onClick={() => void envoyer(texte)}>
                      {texte}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </section>

        <button
          type="button"
          className={`nova-bas${basVisible ? " visible" : ""}`}
          aria-label="Aller au dernier message"
          onClick={() => descendre(true)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true" width="15" height="15"><path d="M12 5v14M5 12l7 7 7-7" /></svg>
        </button>

        {/* ================= Composer — 5 commandes =================
            GLM : dans l'accueil vide, le composer se place au centre
            (salutation → saisie → cartes de départ) ; dès le premier
            message, il s'ancre en bas de l'écran. ================= */}
        {/* VOIX SYNCHRONISÉE — bandeau sous-titre : la phrase EN COURS de
            lecture vocale s'affiche ici en clair, en même temps qu'elle est
            surlignée dans la bulle (calage écran demandé par le propriétaire).
            Le ✕ (ou le bouton « Arrêter » du message) coupe la lecture. */}
        {lectureSync && lectureSync.phrase ? (
          <div className="nova-sous-titres" role="status" aria-live="assertive">
            <span className="nova-sous-titres-icone" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><path d="M11 5L6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 010 7" /><path d="M18.5 5.5a9 9 0 010 13" /></svg>
            </span>
            <p className="nova-sous-titres-texte">{lectureSync.phrase}</p>
            {lectureSync.total > 0 ? (
              <span className="nova-sous-titres-compteur">{lectureSync.index + 1}/{lectureSync.total}</span>
            ) : null}
            <button type="button" className="nova-sous-titres-arret" aria-label="Arrêter la lecture vocale" onClick={arreterLecture}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="14" height="14"><rect x="6" y="6" width="12" height="12" rx="1" /></svg>
            </button>
          </div>
        ) : null}
        {(() => {
          const composer = (
          <footer className="nova-composer">
          <div className="nova-zone-relative">
            <div
              className={`nova-composer-boite${dropActif ? " drop" : ""}`}
              onDragEnter={(e) => {
                if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
                  e.preventDefault();
                  setDropActif(true);
                }
              }}
              onDragOver={(e) => {
                if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) e.preventDefault();
              }}
              onDragLeave={() => setDropActif(false)}
              onDragEnd={() => setDropActif(false)}
              onDrop={onDrop}
            >
              <div className="nova-lignes-haut">
                {fichiers.length > 0 ? (
                  <div className="nova-pieces">
                    {fichiers.map((f, i) => (
                      <div className="nova-piece" key={`${f.nom}-${i}`}>
                        <div className="nova-piece-vignette">
                          {f.apercu ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={f.apercu} alt="" />
                          ) : (
                            iconePour(f.nom)
                          )}
                        </div>
                        <div>
                          <div className="nova-piece-nom">{f.nom}</div>
                          <div className="nova-piece-taille">{formaterTaille(f.taille)}</div>
                        </div>
                        <button type="button" className="nova-piece-retirer" aria-label="Retirer le fichier" onClick={() => retirerFichier(i)}>
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {outils.length > 0 ? (
                  <div className="nova-outils-actifs">
                    {outils.map((id) => (
                      <span className="nova-outil-chip" key={id} title="Application activée pour vos prochains messages">
                        {libelleOutil(id)}
                        <button type="button" aria-label="Désactiver" onClick={() => basculerOutil(id)}>×</button>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Chat voix : lecture vocale de la réponse (tours dictés uniquement). */}
              {lectureVocale ? (
                <div className="nova-lecture-vocale">
                  <span className="nova-point-lecture" aria-hidden="true" />
                  <span>Lecture vocale en cours…</span>
                  <button
                    type="button"
                    onClick={() => {
                      arreterLecture();
                    }}
                  >
                    Couper
                  </button>
                </div>
              ) : null}

              <textarea
                ref={saisieRef}
                className="nova-saisie"
                rows={1}
                placeholder={
                  voixEcoute
                    ? saisieVocale.texteInterim
                      ? `Écoute en cours… « ${saisieVocale.texteInterim} »`
                      : "Écoute en cours… parlez maintenant"
                    : "Demandez tout à Gen3ia… (↑ pour rappeler le dernier message)"
                }
                aria-label="Message"
                value={saisie}
                onChange={(e) => {
                  indexSaisieRef.current = -1;
                  setSaisie(e.target.value);
                }}
                onKeyDown={onKeyDownSaisie}
                onPaste={onPasteSaisie}
              />

              <div className="nova-barre">
                <div className="nova-barre-gauche">
                  {/* 2) IMPORT DE FICHIERS — a11y (axe aria-prohibited-attr) :
                   * un <label> ne peut PAS porter aria-label ; le nom
                   * accessible est porté par l'input lui-même (la sonde
                   * a11y_prod scanne désormais la racine, qui est le chat). */}
                  <label className="nova-pill" title="Joindre des fichiers">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" /></svg>
                    <input
                      type="file"
                      hidden
                      multiple
                      accept={ACCEPT_ATTRIBUTE}
                      aria-label="Joindre des fichiers"
                      onChange={(e) => {
                        ajouterFichiers(e.target.files ?? []);
                        e.target.value = "";
                      }}
                    />
                  </label>

                  {/* 2bis) ARRIÈRE-PLAN (session 10) : la demande est exécutée
                   * par l'appareil tant qu'il vit, relayée au VPS sinon ; le
                   * résultat revient DANS CE FIL même après quit/refresh/offline. */}
                  <button
                    type="button"
                    className="nova-pill"
                    aria-label="Exécuter en arrière-plan"
                    title="Exécuter en arrière-plan — le résultat arrive dans cette conversation même si vous fermez la page ou perdez le réseau"
                    onClick={() => void envoyerEnArrierePlan()}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
                    <span className="txt-long">Arrière-plan</span>
                  </button>

                  {/* 3) OUTILS (plugins) */}
                  <div className="nova-zone-relative">
                    <button
                      type="button"
                      className="nova-pill"
                      aria-haspopup="true"
                      aria-expanded={popOutils}
                      onClick={() => {
                        setPopEffort(false);
                        setPopOutils((o) => !o);
                        void chargerApps();
                      }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.5 2.5-2.1-.6-.6-2.1 2.5-2.5z" /></svg>
                      <span className="txt-long">Outils</span>
                      {outils.length > 0 ? <span className="tag">{outils.length}</span> : null}
                    </button>
                    {popOutils ? (
                      <div className="nova-popover" role="menu">
                        <div className="nova-pop-titre">Applications pour ce message</div>
                        {chargementApps ? (
                          <div className="nova-pop-item" style={{ cursor: "default" }}>
                            <span className="ico" aria-hidden="true">⏳</span>
                            <span className="txt">Chargement de vos connexions…</span>
                          </div>
                        ) : (apps ?? []).length === 0 && apisPersos.length === 0 ? (
                          <div className="nova-pop-vide">
                            <p className="nova-pop-vide-txt">
                              Aucune application connectée — l&apos;IA peut agir dans vos apps (Gmail, Calendar, Slack, Notion, Zendesk…) dès qu&apos;elles sont reliées à Gen3ia.
                            </p>
                            <div className="nova-pop-suggestions">
                              {APPS_SUGGEREES.map((toolkit) => (
                                <button
                                  type="button"
                                  key={toolkit}
                                  className="nova-pop-chip"
                                  disabled={connexionApp !== null}
                                  onClick={() => void connecterApp(toolkit)}
                                  title={`Connecter ${toolkit} — page d'autorisation`}
                                >
                                  {connexionApp === toolkit ? "…" : `${iconeApp(toolkit)} ${toolkit}`}
                                </button>
                              ))}
                            </div>
                            <a className="nova-pop-lien" href="/integrations">Gérer toutes les connexions →</a>
                          </div>
                        ) : (
                          <>
                            {(apps ?? []).map((app) => (
                              <button
                                type="button"
                                key={app.id}
                                className={`nova-pop-item${outils.includes(app.toolkit) ? " selected" : ""}`}
                                role="menuitemcheckbox"
                                aria-checked={outils.includes(app.toolkit)}
                                onClick={() => basculerOutil(app.toolkit)}
                              >
                                <span className="ico" aria-hidden="true">{iconeApp(app.toolkit)}</span>
                                <span className="txt">
                                  {app.label}
                                  <span className="sub">Actions réelles dans cette application</span>
                                </span>
                                <span className="coche" />
                              </button>
                            ))}
                            {apisPersos.length > 0 ? (
                              <>
                                <div className="nova-pop-sep">Mes API personnelles</div>
                                {apisPersos.map((api) => {
                                  const slug = `api-${api.id}`;
                                  return (
                                    <button
                                      type="button"
                                      key={api.id}
                                      className={`nova-pop-item${outils.includes(slug) ? " selected" : ""}`}
                                      role="menuitemcheckbox"
                                      aria-checked={outils.includes(slug)}
                                      onClick={() => basculerOutil(slug)}
                                    >
                                      <span className="ico" aria-hidden="true">🔗</span>
                                      <span className="txt">
                                        {api.name}
                                        <span className="sub">Appels HTTP réels vers votre API</span>
                                      </span>
                                      <span className="coche" />
                                    </button>
                                  );
                                })}
                              </>
                            ) : null}
                          </>
                        )}
                        <div className="nova-pop-note">Web, analyse de fichiers, image, vidéo et code : toujours disponibles, sans sélection.</div>
                      </div>
                    ) : null}
                  </div>

                  {/* 4) SÉLECTION D'EFFORT */}
                  <div className="nova-zone-relative">
                    <button
                      type="button"
                      className="nova-pill point-effort"
                      aria-haspopup="true"
                      aria-expanded={popEffort}
                      onClick={() => {
                        setPopOutils(false);
                        setPopEffort((o) => !o);
                      }}
                      title="Niveau d'effort de l'IA"
                    >
                      <span aria-hidden="true">{EFFORTS[effort].ico}</span>
                      <span className="txt-long">{EFFORT_LABEL_COURT[effort]}</span>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true" width="12" height="12"><path d="M6 9l6 6 6-6" /></svg>
                    </button>
                    {popEffort ? (
                      <div className="nova-popover droite" role="menu" style={{ minWidth: 280 }}>
                        <div className="nova-pop-titre">Effort de réflexion</div>
                        {(Object.keys(EFFORTS) as EffortId[]).map((id) => (
                          <button
                            type="button"
                            key={id}
                            className={`nova-pop-item${effort === id ? " selected" : ""}`}
                            role="menuitemradio"
                            aria-checked={effort === id}
                            onClick={() => changerEffort(id)}
                          >
                            <span className="ico" aria-hidden="true">{EFFORTS[id].ico}</span>
                            <span className="txt">
                              {EFFORTS[id].nom}
                              <span className="sub">{EFFORTS[id].sub}</span>
                            </span>
                            <span className="coche" />
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {/* 5) RECHERCHE WEB (toggle) */}
                  <button
                    type="button"
                    className={`nova-pill${rechercheWeb ? " actif" : ""}`}
                    aria-pressed={rechercheWeb}
                    onClick={basculerRechercheWeb}
                    title={rechercheWeb ? "Recherche web activée pour le prochain message" : "Activer la recherche web pour le prochain message"}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" /></svg>
                    <span className="txt-long">Recherche web</span>
                  </button>

                  {/* 5 bis) RECHERCHE APPROFONDIE (Deep Research gen3 — parité
                      Gemini) : plan multi-axes → recherches web réelles par
                      axe → pages ouvertes → rapport structuré avec sources. */}
                  <button
                    type="button"
                    className={`nova-pill${rechercheProfonde ? " actif" : ""}`}
                    aria-pressed={rechercheProfonde}
                    onClick={basculerRechercheProfonde}
                    title={rechercheProfonde ? "Recherche approfondie activée pour le prochain message" : "Activer la recherche approfondie (Deep Research) pour le prochain message"}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /><path d="M8 11h6M11 8v6" /></svg>
                    <span className="txt-long">Recherche approfondie</span>
                  </button>

                  {/* 6) AGENT LIVE (sous le chat — demande du propriétaire :
                      activable DANS la conversation, moteur interne gen3
                      depuis la it.52 — aucune clé externe). */}
                  <button
                    type="button"
                    className={`nova-pill${liveOuvert ? " actif" : ""}`}
                    aria-pressed={liveOuvert}
                    onClick={() => setLiveOuvert((o) => !o)}
                    title={liveOuvert ? "Fermer l'agent live" : "Activer l'agent live (vision écran/caméra, moteur interne) ici, dans le chat"}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" /></svg>
                    <span className="txt-long">Agent Live</span>
                  </button>
                </div>

                <div className="nova-barre-gauche" style={{ marginLeft: "auto" }}>
                  {longueur >= CFG.seuilCompteur ? (
                    <span className={`nova-compteur${longueur > CFG.maxCaracteres ? " alerte" : ""}`}>{longueur}/{CFG.maxCaracteres}</span>
                  ) : null}

                  {/* 1) ENVOI DU PROMPT (⇄ Arrêter) — chat voix : envoi vide +
                      clic = dictée (transcript envoyé automatiquement) ;
                      re-clic pendant l'écoute = annulation. */}
                  <button
                    type="button"
                    className={`nova-envoi${enCours ? " stop" : ""}${voixEcoute ? " voix-active" : ""}`}
                    aria-label={
                      enCours
                        ? "Arrêter la génération"
                        : voixEcoute
                          ? "Annuler l'écoute vocale"
                          : envoiVide
                            ? saisieVocale.supported
                              ? "Chat voix — dicter votre message"
                              : "Reconnaissance vocale non supportée par ce navigateur"
                            : "Envoyer"
                    }
                    title={
                      enCours
                        ? "Arrêter"
                        : voixEcoute
                          ? "Annuler l'écoute vocale"
                          : envoiVide
                            ? saisieVocale.supported
                              ? "Chat voix — dictez votre message (re-clic pour annuler)"
                              : "Reconnaissance vocale non supportée par ce navigateur"
                            : "Envoyer (Entrée)"
                    }
                    disabled={envoiDesactive}
                    onClick={() => {
                      if (controleurRef.current) controleurRef.current.abort();
                      else if (voixEcoute) saisieVocale.annuler();
                      else if (envoiVide) saisieVocale.demarrer();
                      else void envoyer();
                    }}
                  >
                    {enCours ? (
                      <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                    ) : voixEcoute ? (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 19v3" /></svg>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div className="nova-pied">
            Entrée pour envoyer · Maj + Entrée pour aller à la ligne · Gen3ia pilote toute la plateforme : agents, automatisations, médias, documents.
          </div>
        </footer>
          );
          if (messages.length === 0) {
            return (
              <div className="nova-accueil-bas">
                {composer}
                <div className="nova-cartes">
                  {CARTES_ACCUEIL.map((carte) => (
                    <button type="button" key={carte.titre} className="nova-carte" onClick={() => void envoyer(carte.sugg)}>
                      <div className="nova-carte-ico" aria-hidden="true">{carte.ico}</div>
                      <div className="nova-carte-titre">{carte.titre}</div>
                      <div className="nova-carte-desc">{carte.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            );
          }
          return composer;
        })()}
      </main>

      {toast ? (
        <div className="nova-toast visible" role="status" key={toast.cle}>
          {toast.texte}
        </div>
      ) : null}

      {/* AGENT LIVE SOUS LE CHAT : voile plein écran — MOTEUR INTERNE gen3
          (it.52 : mêmes portes que /live, aucune clé externe, aucun service
          tiers), fermable d'un clic sur le fond ou via la croix. */}
      {liveOuvert ? (
        <div
          className="nova-live-voile"
          role="dialog"
          aria-modal="true"
          aria-label="Agent live"
          onClick={() => setLiveOuvert(false)}
        >
          <div className="nova-live-panneau" onClick={(e) => e.stopPropagation()}>
            <div className="nova-live-tete">
              <div>
                <p className="nova-live-titre">Agent Live — dans le chat</p>
                <p className="nova-live-sous">
                  Vision (écran PC / caméra mobile) et guidage par le moteur interne gen3, sans quitter la conversation. Suivi complet :{" "}
                  <a href="/live" onClick={() => setLiveOuvert(false)}>/live</a>
                </p>
              </div>
              <button
                type="button"
                className="nova-bouton-ico"
                aria-label="Fermer l'agent live"
                title="Fermer l'agent live"
                onClick={() => setLiveOuvert(false)}
              >
                ×
              </button>
            </div>
            <div className="nova-live-corps">
              <LiveInternePanel />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}



