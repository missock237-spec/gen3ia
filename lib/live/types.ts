import { z } from "zod";

export const LivePermissionSchema = z.enum([
  "screen.read",
  "input.mouse",
  "input.keyboard",
  "files.read",
  "files.write",
  "browser.control",
]);
export type LivePermission = z.infer<typeof LivePermissionSchema>;

/** Alias court utilisé par les composants client (panneau chat, exécuteur,
 *  dashboard /live) — même ensemble que le schéma serveur. */
export type Permission = LivePermission;

/**
 * Labels métier des permissions (données d'affichage isomorphes —
 * it.53 : source UNIQUE partagée par la carte d'activation du chat,
 * l'exécuteur navigateur et le formulaire du dashboard /live, qui
 * dupliquaient chacun leur propre Record).
 */
export const PERMISSION_LABELS: Record<LivePermission, string> = {
  "screen.read": "Observer l'écran",
  "input.mouse": "Contrôler la souris",
  "input.keyboard": "Contrôler le clavier",
  "files.read": "Lire les fichiers",
  "files.write": "Écrire des fichiers",
  "browser.control": "Contrôler le navigateur",
};

export const LiveSessionStatusSchema = z.enum([
  "pending", "connected", "running", "paused", "disconnected", "stopped", "failed",
]);
export type LiveSessionStatus = z.infer<typeof LiveSessionStatusSchema>;

/**
 * Mode d'exécution de la session Live :
 * - "browser" : le client est le navigateur de l'utilisateur (partage d'écran
 *   natif getDisplayMedia, aucun téléchargement requis). Les actions clavier,
 *   souris et fichiers ne sont pas exécutables — l'agent observe, décrit et
 *   attend.
 * - "desktop" : un client installé (client Node services/live-agent/) pilote le PC.
 */
export const LiveSessionModeSchema = z.enum(["browser", "desktop"]);
export type LiveSessionMode = z.infer<typeof LiveSessionModeSchema>;

/**
 * Type d'appareil contrôlé par la session Live :
 * - "desktop" : Windows / macOS / Linux pilotés par le client installé
 *   (souris, clavier, flux d'écran via @nut-tree/nut-js).
 * - "android" : téléphone Android connecté au client (USB débogage ADB ou
 *   adb Wi-Fi) — écran via screencap, toucher/glisser/texte via input ADB.
 */
export const LiveDeviceKindSchema = z.enum(["desktop", "android"]);
export type LiveDeviceKind = z.infer<typeof LiveDeviceKindSchema>;

export const LiveRuntimeStatusSchema = z.enum([
  "idle", "running", "waiting_confirmation", "paused", "recovering", "completed", "failed", "stopped",
]);
export type LiveRuntimeStatus = z.infer<typeof LiveRuntimeStatusSchema>;

export interface LiveRuntimeState {
  status: LiveRuntimeStatus;
  iteration: number;
  maxIterations: number;
  startedAt?: number;
  completedAt?: number;
  lastObservationAt?: number;
  lastDecisionMessage?: string;
  lastActionId?: string;
  lastActionResult?: { ok: boolean; error?: string; at: number };
  error?: string;
}

const LivePathSchema = z.string().trim().min(1).max(2048).refine(
  (value) => !value.includes("\\") && !value.includes("\0") && !value.split("/").includes(".."),
  "Unsafe live file path",
);

/** Touches admises pour keyboard.combo (ensemble fermé, mappé agent + ADB). */
export const LIVE_COMBO_KEYS = [
  "Control", "Shift", "Alt", "Meta", "Enter", "Escape", "Tab", "Backspace", "Delete",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Space",
  ...("abcdefghijklmnopqrstuvwxyz0123456789".split("")),
] as const;

export const LiveActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mouse.move"), x: z.number().finite().min(0).max(100000), y: z.number().finite().min(0).max(100000) }),
  // x/y optionnels : sur Android ils ciblent le toucher (input tap) ; sur
  // desktop ils sont déplacés avant le clic (move+click en un seul envoi).
  z.object({ type: z.literal("mouse.click"), button: z.enum(["left", "middle", "right"]).default("left"), x: z.number().finite().min(0).max(100000).optional(), y: z.number().finite().min(0).max(100000).optional() }),
  // Glisser : coordonnées de départ et d'arrivée (+ durée du geste).
  z.object({ type: z.literal("mouse.drag"), fromX: z.number().finite().min(0).max(100000), fromY: z.number().finite().min(0).max(100000), toX: z.number().finite().min(0).max(100000), toY: z.number().finite().min(0).max(100000), button: z.enum(["left", "middle", "right"]).default("left"), durationMs: z.number().int().min(50).max(5000).default(400) }),
  // Molette / défilement : direction + pas (Android = glissement court simulé).
  z.object({ type: z.literal("mouse.scroll"), direction: z.enum(["up", "down", "left", "right"]), amount: z.number().int().min(1).max(50).default(3) }),
  z.object({ type: z.literal("keyboard.type"), text: z.string().max(10000) }),
  z.object({ type: z.literal("keyboard.key"), key: z.string().min(1).max(64) }),
  // Combinaison (2-4 touches maintenues ensemble, ex. Ctrl+S).
  z.object({ type: z.literal("keyboard.combo"), keys: z.array(z.enum(LIVE_COMBO_KEYS)).min(2).max(4) }),
  z.object({ type: z.literal("wait"), ms: z.number().int().min(50).max(30000) }),
  z.object({ type: z.literal("file.read"), path: LivePathSchema }),
  z.object({ type: z.literal("file.write"), path: LivePathSchema, content: z.string().max(2_000_000) }),
]);
export type LiveAction = z.infer<typeof LiveActionSchema>;

export interface LivePendingAction {
  actionId: string; action: LiveAction; createdAt: number; approvedAt?: number; sentAt?: number;
}
export interface LiveInFlightAction {
  actionId: string; action: LiveAction; requestedAt: number; sentAt?: number; deviceId: string;
}
export interface LiveSession {
  id: string; ownerId: string; name: string; objective: string; status: LiveSessionStatus;
  permissions: LivePermission[]; deviceId?: string; createdAt: number; updatedAt: number;
  lastHeartbeatAt?: number; expiresAt?: number; version: number; runtime?: LiveRuntimeState;
  pendingAction?: LivePendingAction; inFlightAction?: LiveInFlightAction; viewerTokenHash?: string;
  /** Mode d'exécution ("browser" par défaut pour les nouvelles sessions). */
  mode?: LiveSessionMode;
  /** Type d'appareil cible choisi à la création (desktop par défaut). */
  deviceKind?: LiveDeviceKind;
  /** Type d'appareil déclaré par le client au hello (source de vérité runtime). */
  clientDeviceKind?: LiveDeviceKind;
}

/** Garde de type : le message est-il un message de signalisation WebRTC ? */
export function estMessageRtc(m: LiveClientMessage): m is Extract<LiveClientMessage, { type: RtcMessageType }> {
  return m.type === "rtc.offre" || m.type === "rtc.reponse" || m.type === "rtc.candidat" || m.type === "rtc.fermer" || m.type === "rtc.restart";
}

export type LiveClientMessage =
  | { type: "viewer.hello"; sessionId: string; viewerToken: string }
  | { type: "hello"; sessionId: string; deviceId: string; pairingToken: string; deviceKind?: LiveDeviceKind }
  | { type: "heartbeat"; sessionId: string; deviceId: string; timestamp: number }
  | { type: "frame"; sessionId: string; deviceId: string; timestamp: number; width: number; height: number; jpegBase64: string }
  | { type: "action.result"; sessionId: string; actionId: string; ok: boolean; error?: string; result?: unknown }
  | { type: "copilot.hello"; sessionId: string; deviceId: string; pairingToken: string }
  | { type: "copilot.ask"; sessionId: string; deviceId: string; text: string }
  | { type: "copilot.stop"; sessionId: string; deviceId: string }
  | { type: RtcMessageType; sessionId: string; deviceId: string; destinataire: RtcDestinataire; donnees: string; horodatage: number };

/** Messages de signalisation WebRTC relayés par la gateway (lib/live/transport/webrtc-signal). */
export type RtcMessageType = "rtc.offre" | "rtc.reponse" | "rtc.candidat" | "rtc.fermer" | "rtc.restart";

/** Destinataire d'un message rtc : « visionneuses » (broadcast) ou « appareil ». */
export type RtcDestinataire = "visionneuses" | "appareil";

/** Origine d'un message rtc relayé au client. */
export type RtcOrigine = "appareil" | "visionneuse";

export type LiveServerMessage =
  | { type: "hello.ack"; sessionId: string; heartbeatIntervalMs: number; frameIntervalMs: number }
  | { type: "viewer.ack"; sessionId: string; frameIntervalMs: number }
  | { type: "frame"; sessionId: string; deviceId: string; timestamp: number; width: number; height: number; jpegBase64: string }
  | { type: "action"; actionId: string; action: LiveAction }
  | { type: "pause"; reason: string }
  | { type: "resume"; reason: string }
  | { type: "stop"; reason: string }
  | { type: "copilot.ack"; sessionId: string; heartbeatIntervalMs: number }
  | { type: "copilot.delta"; sessionId: string; text: string }
  | { type: "copilot.done"; sessionId: string }
  | { type: "copilot.error"; sessionId: string; message: string }
  | { type: "rtc.relay"; sessionId: string; de: RtcOrigine; signal: RtcMessageType; donnees: string; horodatage: number };

export const LiveClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("viewer.hello"), sessionId: z.string().min(1).max(128), viewerToken: z.string().min(32).max(256) }),
  z.object({ type: z.literal("hello"), sessionId: z.string().min(1).max(128), deviceId: z.string().min(1).max(256), pairingToken: z.string().min(32).max(256), deviceKind: LiveDeviceKindSchema.optional() }),
  z.object({ type: z.literal("copilot.hello"), sessionId: z.string().min(1).max(128), deviceId: z.string().min(1).max(256), pairingToken: z.string().min(32).max(256) }),
  z.object({ type: z.literal("copilot.ask"), sessionId: z.string().min(1).max(128), deviceId: z.string().min(1).max(256), text: z.string().min(1).max(4000) }),
  z.object({ type: z.literal("copilot.stop"), sessionId: z.string().min(1).max(128), deviceId: z.string().min(1).max(256) }),
  z.object({ type: z.literal("heartbeat"), sessionId: z.string().min(1).max(128), deviceId: z.string().min(1).max(256), timestamp: z.number().int().positive() }),
  z.object({ type: z.literal("frame"), sessionId: z.string().min(1).max(128), deviceId: z.string().min(1).max(256), timestamp: z.number().int().positive(), width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(8192), jpegBase64: z.string().min(1).max(2_000_000) }),
  z.object({ type: z.literal("action.result"), sessionId: z.string().min(1).max(128), actionId: z.string().uuid(), ok: z.boolean(), error: z.string().max(2000).optional(), result: z.unknown().optional() }),
  // Signalisation WebRTC relayée (SDP ≤ 32 Ko, candidat ICE ≤ 4 Ko) —
  // destinataire contrôlé : l'appareil diffuse vers « visionneuses », une
  // visionneuse répond vers « appareil ». Aucun destinataire arbitraire.
  z.object({ type: z.enum(["rtc.offre", "rtc.reponse", "rtc.candidat", "rtc.fermer", "rtc.restart"]), sessionId: z.string().min(1).max(128), deviceId: z.string().min(1).max(256), destinataire: z.enum(["visionneuses", "appareil"]), donnees: z.string().min(1).max(32_000), horodatage: z.number().int().positive() }),
]);
