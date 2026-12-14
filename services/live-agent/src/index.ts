import screenshot from "screenshot-desktop";
import { imageSize } from "image-size";
import { decode as decodeJpeg, encode as encodeJpeg } from "jpeg-js";
import { Button, Key, Point, keyboard, mouse } from "@nut-tree/nut-js";
import WebSocket from "ws";
import { z } from "zod";
import { open, readFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createFileCapsule } from "./file-capsule.js";
import { capturerEcran, executerActionMobile, listerAppareils, type EtatMobile } from "./mobile-bridge.js";
import {
  FRAME_INTERVAL_BUCKETS_MS,
  HEARTBEAT_INTERVAL_BUCKETS_MS,
  describeStopReason,
  nextIntervalBucket,
} from "./limits.js";

const gatewayUrl = process.env.GEN3IA_LIVE_GATEWAY_URL;
const sessionId = process.env.GEN3IA_LIVE_SESSION_ID;
const pairingToken = process.env.GEN3IA_LIVE_PAIRING_TOKEN;
const deviceId = process.env.GEN3IA_LIVE_DEVICE_ID;
const stateFile = process.env.GEN3IA_LIVE_STATE_FILE || ".gen3ia-live-state.json";
const emergencyStopFile = process.env.GEN3IA_LIVE_STOP_FILE || ".gen3ia-live-stop";
const fileRoot = process.env.GEN3IA_LIVE_FILE_ROOT;
/** Type d'appareil piloté : desktop (nut-js) ou android (pont ADB). */
const deviceKind = process.env.GEN3IA_LIVE_DEVICE_KIND === "android" ? "android" : "desktop";
if (!gatewayUrl || !sessionId || !pairingToken || !deviceId) throw new Error("GEN3IA Live identity variables are required.");
if (!fileRoot) throw new Error("GEN3IA_LIVE_FILE_ROOT is required for file capabilities.");

const parsedGatewayUrl = new URL(gatewayUrl);
const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(parsedGatewayUrl.hostname);
if (parsedGatewayUrl.protocol !== "wss:" && !(isLoopback && parsedGatewayUrl.protocol === "ws:")) throw new Error("Gen3ia Live requires wss:// in non-local environments.");
if (pairingToken.length < 32 || deviceId.length > 256 || sessionId.length > 128) throw new Error("Invalid Gen3ia Live identity.");

const MAX_FRAME_BYTES = 1_500_000;
const MAX_FILE_BYTES = 2_000_000;
/** Accès fichiers jailé au root autorisé (parcours par FD sur Linux, refus des symlinks observés ailleurs). */
const fileCapsule = createFileCapsule(fileRoot, MAX_FILE_BYTES);
const DEFAULT_FRAME_INTERVAL_MS = 900;
const MAX_COMPLETED_ACTIONS = 1000;
const EMERGENCY_STOP_POLL_MS = 500;

const ActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mouse.move"), x: z.number().finite().min(0).max(100000), y: z.number().finite().min(0).max(100000) }),
  z.object({ type: z.literal("mouse.click"), button: z.enum(["left", "middle", "right"]).default("left"), x: z.number().finite().min(0).max(100000).optional(), y: z.number().finite().min(0).max(100000).optional() }),
  z.object({ type: z.literal("mouse.drag"), fromX: z.number().finite().min(0).max(100000), fromY: z.number().finite().min(0).max(100000), toX: z.number().finite().min(0).max(100000), toY: z.number().finite().min(0).max(100000), button: z.enum(["left", "middle", "right"]).default("left"), durationMs: z.number().int().min(50).max(5000).default(400) }),
  z.object({ type: z.literal("mouse.scroll"), direction: z.enum(["up", "down", "left", "right"]), amount: z.number().int().min(1).max(50).default(3) }),
  z.object({ type: z.literal("keyboard.type"), text: z.string().max(10000) }),
  z.object({ type: z.literal("keyboard.key"), key: z.string().min(1).max(64) }),
  z.object({ type: z.literal("keyboard.combo"), keys: z.array(z.string().min(1).max(64)).min(2).max(4) }),
  z.object({ type: z.literal("wait"), ms: z.number().int().min(50).max(30000) }),
  z.object({ type: z.literal("file.read"), path: z.string().trim().min(1).max(2048) }),
  z.object({ type: z.literal("file.write"), path: z.string().trim().min(1).max(2048), content: z.string().max(MAX_FILE_BYTES) }),
]);
type JournalAction = { actionId: string; status: "started" | "completed"; updatedAt: number };
let completedActions = new Map<string, JournalAction>();
let actionQueue: Promise<void> = Promise.resolve();

async function loadActionJournal() {
  let contents: string;
  try {
    contents = await readFile(stateFile, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
    throw error;
  }

  const parsed = JSON.parse(contents) as { sessionId?: string; actions?: Array<Record<string, unknown>> };
  if (parsed.sessionId !== sessionId) return;
  if (!Array.isArray(parsed.actions)) throw new Error("Live action journal is invalid; refusing to execute actions.");
  const actions = parsed.actions.map((item) => {
    if (!z.string().uuid().safeParse(item?.actionId).success) {
      throw new Error("Live action journal contains an invalid action ID; refusing to execute actions.");
    }
    const status = item.status === "started" ? "started" : "completed";
    return [String(item.actionId), { actionId: String(item.actionId), status, updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now() }] as const;
  });
  completedActions = new Map(actions);
  trimActionJournal();
}

function trimActionJournal() {
  while (completedActions.size > MAX_COMPLETED_ACTIONS) {
    const completedId = [...completedActions.values()].find((action) => action.status === "completed")?.actionId;
    if (!completedId) return;
    completedActions.delete(completedId);
  }
}

async function persistActionJournal() {
  const temporary = `${stateFile}.${process.pid}.${randomUUID()}.tmp`;
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify({ version: 2, sessionId, deviceId, actions: [...completedActions.values()] }), "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, stateFile);
}

async function emergencyStopRequested() {
  try { await readFile(emergencyStopFile); return true; } catch { return false; }
}

function keyFromString(value: string): Key | null {
  const keys: Record<string, Key> = { Enter: Key.Enter, Escape: Key.Escape, Tab: Key.Tab, Backspace: Key.Backspace, Delete: Key.Delete, ArrowUp: Key.Up, ArrowDown: Key.Down, ArrowLeft: Key.Left, ArrowRight: Key.Right, Home: Key.Home, End: Key.End, PageUp: Key.PageUp, PageDown: Key.PageDown, Space: Key.Space, Control: Key.LeftControl, Shift: Key.LeftShift, Alt: Key.LeftAlt };
  return keys[value] ?? null;
}

async function executeAction(rawAction: unknown): Promise<unknown> {
  if (stopped || paused || socket?.readyState !== WebSocket.OPEN || await emergencyStopRequested()) {
    throw new Error("Live connection is paused, closed, or stopped.");
  }
  const action = ActionSchema.parse(rawAction);
  // ANDROID : tout passe par le pont ADB (toucher, glisser, texte, touches) —
  // le jail fichiers reste réservé au desktop.
  if (deviceKind === "android") {
    if (!mobileState) throw new Error("Aucun appareil Android détecté au démarrage (adb devices vide).");
    const resultat = await executerActionMobile(mobileState, action as Parameters<typeof executerActionMobile>[1]);
    if (action.type === "mouse.move") return resultat;
    // État frais après geste : les dimensions peuvent avoir changé (rotation).
    return resultat;
  }
  switch (action.type) {
    case "mouse.move": await mouse.setPosition(new Point(action.x, action.y)); return;
    case "mouse.click": {
      if (action.x !== undefined && action.y !== undefined) await mouse.setPosition(new Point(action.x, action.y));
      await mouse.click(action.button === "right" ? Button.RIGHT : action.button === "middle" ? Button.MIDDLE : Button.LEFT); return;
    }
    case "mouse.drag": {
      await mouse.setPosition(new Point(action.fromX, action.fromY));
      await mouse.pressButton(action.button === "right" ? Button.RIGHT : action.button === "middle" ? Button.MIDDLE : Button.LEFT);
      await mouse.setPosition(new Point(action.toX, action.toY));
      await mouse.releaseButton(action.button === "right" ? Button.RIGHT : action.button === "middle" ? Button.MIDDLE : Button.LEFT);
      return { drag: [action.fromX, action.fromY, action.toX, action.toY] };
    }
    case "mouse.scroll": {
      const pas = action.amount;
      if (action.direction === "up") await mouse.scrollUp(pas);
      else if (action.direction === "down") await mouse.scrollDown(pas);
      else if (action.direction === "left") await mouse.scrollLeft(pas);
      else await mouse.scrollRight(pas);
      return { scroll: action.direction, pas };
    }
    case "keyboard.type": await keyboard.type(action.text); return;
    case "keyboard.key": {
      const key = keyFromString(action.key);
      if (!key) throw new Error(`Unsupported keyboard key: ${action.key}`);
      await keyboard.pressKey(key); return;
    }
    case "keyboard.combo": {
      const touches = action.keys.map((valeur) => (/^[a-z0-9]$/.test(valeur) ? (valeur as unknown as Key) : keyFromString(valeur)));
      const invalide = touches.findIndex((touche) => !touche);
      if (invalide !== -1) throw new Error(`Unsupported combo key: ${action.keys[invalide]}`);
      await keyboard.pressKey(...(touches as Key[]));
      return { combo: action.keys };
    }
    case "wait": await new Promise((resolve) => setTimeout(resolve, action.ms)); return;
    case "file.read": {
      const content = await fileCapsule.read(action.path);
      return { path: action.path, content };
    }
    case "file.write": {
      const bytes = await fileCapsule.write(action.path, action.content);
      return { path: action.path, bytes };
    }
  }
}

let socket: WebSocket | null = null;
let heartbeatTimer: NodeJS.Timeout | undefined;
let captureTimer: NodeJS.Timeout | undefined;
let reconnectTimer: NodeJS.Timeout | undefined;
let emergencyStopTimer: NodeJS.Timeout | undefined;
let reconnectDelay = 1000;
let stopped = false;
let paused = false;
let frameIntervalMs = DEFAULT_FRAME_INTERVAL_MS;

function send(message: unknown) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); } // codeql[js/file-access-to-http] — flux MÉTIER assumé : les résultats file.read (contenu jailé par file-capsule, plafonné 2 Mo, refus de symlink) partent vers le SEUL pair autorisé — le gateway appairé, wss:// obligatoire hors loopback (vérifié au démarrage), authentifié par pairingToken ≥ 32 car. Envoyer ce contenu est le but du produit, pas une fuite.
function stopCapture() { if (captureTimer) clearInterval(captureTimer); captureTimer = undefined; }
function startCapture() { if (stopped || paused || captureTimer) return; captureTimer = setInterval(() => void captureAndSend(), frameIntervalMs); void captureAndSend(); }

let captureInFlight = false;

async function captureAndSend() {
  if (captureInFlight || stopped || paused || socket?.readyState !== WebSocket.OPEN) return;
  captureInFlight = true;
  try {
    let jpeg: Buffer;
    let dimensionsImage: { width: number; height: number };
    if (deviceKind === "android") {
      // ANDROID : screencap PNG (via ADB) → RGBA → JPEG (encode qualité 72).
      if (!mobileState) return;
      const capture = await capturerEcran(mobileState.serie);
      mobileState.width = capture.width;
      mobileState.height = capture.height;
      const encoded = encodeJpeg(capture.rgba as unknown as Uint8Array, capture.width, capture.height, { quality: 72 });
      jpeg = Buffer.from(encoded.data);
      dimensionsImage = { width: capture.width, height: capture.height };
    } else {
      jpeg = await screenshot({ format: "jpg" });
      dimensionsImage = imageSize(jpeg);
    }
    // Task 45 : sur écran 4K, le JPEG natif dépasse souvent la limite — au
    // lieu de perdre la frame EN SILENCE (l'agent ne voyait plus rien), elle
    // est réduite (downscale 1/2 + qualité 70, jusqu'à 3 passes).
    let shrunk = false;
    if (jpeg.length > MAX_FRAME_BYTES) {
      const reduced = shrinkJpeg(jpeg);
      if (!reduced) {
        console.warn("Gen3ia Live: frame trop lourde même après réduction — ignorée.");
        return;
      }
      jpeg = reduced;
      shrunk = true;
    }
    const dimensions = dimensionsImage;
    if (!dimensions.width || !dimensions.height) return;
    if (shrunk) console.log(`Gen3ia Live: frame réduite à ${Math.round(jpeg.length / 1024)} Ko pour respecter la limite du gateway.`);
    send({ type: "frame", sessionId, deviceId, timestamp: Date.now(), width: dimensions.width, height: dimensions.height, jpegBase64: jpeg.toString("base64") });
  } catch (error) { console.error("screen capture failed", error); } finally { captureInFlight = false; }
}

/** Downscale 1/2 par passes successives (rééchantillonnage 2x2 moyen) + réencodage JPEG qualité 70. */
function shrinkJpeg(input: Buffer): Buffer | null {
  let current = input;
  for (let pass = 0; pass < 3; pass += 1) {
    const decoded = decodeJpeg(new Uint8Array(current), { useTArray: true });
    const halfWidth = Math.max(1, Math.floor(decoded.width / 2));
    const halfHeight = Math.max(1, Math.floor(decoded.height / 2));
    const out = new Uint8Array(halfWidth * halfHeight * 4);
    for (let y = 0; y < halfHeight; y += 1) {
      for (let x = 0; x < halfWidth; x += 1) {
        const srcIdx = (y * 2 * decoded.width + x * 2) * 4;
        const dstIdx = (y * halfWidth + x) * 4;
        out[dstIdx] = decoded.data[srcIdx];
        out[dstIdx + 1] = decoded.data[srcIdx + 1];
        out[dstIdx + 2] = decoded.data[srcIdx + 2];
        out[dstIdx + 3] = 255;
      }
    }
    const encoded = encodeJpeg(out, halfWidth, halfHeight, { quality: 70 });
    current = Buffer.from(encoded.data);
    if (current.length <= MAX_FRAME_BYTES) return current;
  }
  return null;
}

function activateEmergencyStop(reason: string) {
  if (stopped) return;
  stopped = true;
  paused = true;
  stopCapture();
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (emergencyStopTimer) clearInterval(emergencyStopTimer);
  heartbeatTimer = undefined;
  reconnectTimer = undefined;
  emergencyStopTimer = undefined;
  const activeSocket = socket;
  socket = null;
  if (activeSocket && activeSocket.readyState !== WebSocket.CLOSED) {
    activeSocket.close(1000, "Live agent stopped");
    const forceClose = setTimeout(() => activeSocket.terminate(), 2_000);
    forceClose.unref();
  }
  process.exitCode = 0;
  console.warn(`Gen3ia Live Agent emergency stopped: ${describeStopReason(reason)}`);
}

function scheduleReconnect() {
  if (stopped || reconnectTimer) return;
  reconnectTimer = setTimeout(() => { reconnectTimer = undefined; connect(); }, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 30000);
}

function connect() {
  if (stopped) return;
  socket = new WebSocket(gatewayUrl!, { maxPayload: 2_000_000 });
  socket.on("open", () => { reconnectDelay = 1000; send({ type: "hello", sessionId, deviceId, pairingToken, deviceKind }); });
  socket.on("message", async (raw) => {
    try {
      const message = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (message.type === "hello.ack") {
        // Intervalles distants boulonnés sur des BARILLETS constants : aucune
        // valeur réseau ne pilote directement un setInterval (bornes garanties,
        // cadence jamais plus lente que demandée).
        const heartbeatInterval = nextIntervalBucket(message.heartbeatIntervalMs, HEARTBEAT_INTERVAL_BUCKETS_MS, 15_000);
        frameIntervalMs = nextIntervalBucket(message.frameIntervalMs, FRAME_INTERVAL_BUCKETS_MS, DEFAULT_FRAME_INTERVAL_MS);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(() => send({ type: "heartbeat", sessionId, deviceId, timestamp: Date.now() }), heartbeatInterval);
        paused = false; startCapture(); return;
      }
      if (message.type === "action") {
        const actionMessage = message;
        actionQueue = actionQueue.then(async () => {
          const actionId = typeof actionMessage.actionId === "string" ? actionMessage.actionId : "";
          if (!z.string().uuid().safeParse(actionId).success) throw new Error("Gateway returned an invalid action identifier.");
          const previous = completedActions.get(actionId);
          if (previous?.status === "completed") {
            send({ type: "action.result", sessionId, actionId, ok: true });
            return;
          }
          if (previous?.status === "started") {
            send({ type: "action.result", sessionId, actionId, ok: false, error: "Le résultat de cette action est incertain après interruption ; elle ne sera pas rejouée automatiquement." });
            return;
          }

          completedActions.set(actionId, { actionId, status: "started", updatedAt: Date.now() });
          try {
            // Durable avant l'effet : au redémarrage, une action entamée est
            // « résultat incertain » et ne peut pas déclencher un second clic.
            await persistActionJournal();
            const result = await executeAction(actionMessage.action);
            completedActions.set(actionId, { actionId, status: "completed", updatedAt: Date.now() });
            trimActionJournal();
            await persistActionJournal();
            send({ type: "action.result", sessionId, actionId, ok: true, result });
          } catch (error) {
            send({ type: "action.result", sessionId, actionId, ok: false, error: error instanceof Error ? error.message : String(error) });
          }
        }).catch((error) => console.error("failed to process live action", error));
        return;
      }
      if (message.type === "pause") { paused = true; stopCapture(); return; }
      if (message.type === "resume") { if (await emergencyStopRequested()) return activateEmergencyStop("Local stop file is present."); paused = false; startCapture(); return; }
      if (message.type === "stop") activateEmergencyStop(String(message.reason || "No reason provided"));
    } catch (error) { console.error("invalid gateway message", error); }
  });
  socket.on("close", () => { if (heartbeatTimer) clearInterval(heartbeatTimer); stopCapture(); heartbeatTimer = undefined; scheduleReconnect(); });
  socket.on("error", (error) => console.error("live gateway error", error.message));
}

emergencyStopTimer = setInterval(() => { void emergencyStopRequested().then((requested) => { if (requested) activateEmergencyStop("Local stop file is present."); }); }, EMERGENCY_STOP_POLL_MS);
process.on("SIGINT", () => activateEmergencyStop("SIGINT"));
process.on("SIGTERM", () => activateEmergencyStop("SIGTERM"));

let mobileState: EtatMobile | null = null;

void loadActionJournal().then(async () => {
  if (await emergencyStopRequested()) { activateEmergencyStop("Local stop file is present."); return; }
  if (deviceKind === "android") {
    // Détection au démarrage : le téléphone doit être branché et autorisé.
    // La série est figée pour la session (un seul appareil piloté à la fois).
    try {
      const series = await listerAppareils();
      if (series.length === 0) {
        console.error("Gen3ia Live: aucun appareil Android détecté — activez le débogage USB et acceptez l'empreinte, ou branchez le téléphone.");
        process.exitCode = 1;
        return;
      }
      const serie = process.env.GEN3IA_ADB_SERIAL && series.includes(process.env.GEN3IA_ADB_SERIAL) ? process.env.GEN3IA_ADB_SERIAL : series[0];
      mobileState = { serie, dernierX: null, dernierY: null, width: 0, height: 0 };
      console.log(`Gen3ia Live: appareil Android sélectionné — ${serie}`);
    } catch (error) {
      console.error("Gen3ia Live: ADB indisponible —", error instanceof Error ? error.message : error);
      process.exitCode = 1;
      return;
    }
  }
  connect();
}).catch((error) => { console.error("failed to initialize live action journal", error); process.exit(1); });
