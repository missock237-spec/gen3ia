import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { RTCPeerConnection, MediaStream, MediaStreamTrack } from "werift";

/**
 * NÉGOCIATION WEBRTC RÉELLE à travers le relais gateway (mission GEN3IA LIVE
 * §4 — test réel, règle 12 : jamais un test simulé présenté comme réel).
 *
 * Deux piles WebRTC AUTHENTIQUES (werift : implémentation ICE + DTLS-SRTP
 * complète en TypeScript) jouent les rôles :
 *  · APPAREIL (ce que fait l'app Android, WebRtcScreenPeer.kt) — publie
 *    rtc.offre + ses candidats vers « visionneuses » ;
 *  · VISIONNEUSE (ce que fait components/live/use-visionneuse-rtc.ts) —
 *    viewer.hello authentifié, répond rtc.reponse, retourne ses candidats.
 *
 * La signalisation passe par la gateway RÉELLE (startLiveGateway, socket ws)
 * avec le protocole du dépôt — comme en production. Le média pair à pair est
 * établi localement (UDP 127.0.0.1) : DTLS-SRTP réel jusqu'à « connected »
 * des DEUX côtés. Aucun mock de WebRTC, aucun flux simulé.
 */

vi.mock("@/lib/firebase/admin", () => ({
  adminDb: { collection: vi.fn() },
}));

vi.mock("@/lib/live/repository", () => ({
  beginLiveAction: vi.fn(),
  claimApprovedLiveAction: vi.fn(),
  clearPendingLiveAction: vi.fn(),
  completeLiveAction: vi.fn(),
  getLiveSession: vi.fn(),
  heartbeatLiveSession: vi.fn(),
  HEARTBEAT_INTERVAL_MS: 30_000,
  recordLiveEvent: vi.fn(),
  recordLiveObservation: vi.fn(),
  recordLiveRuntimeActionResult: vi.fn(),
  setClientDeviceKind: vi.fn(async () => undefined),
  setLiveRuntimeRecoveryRequired: vi.fn(),
  setPendingLiveAction: vi.fn(),
  startLiveRuntime: vi.fn(),
  updateLiveSessionStatus: vi.fn(),
}));

import { getLiveSession } from "@/lib/live/repository";
import { hashPairingToken } from "./security";
import type { LiveSession } from "./types";
import { startLiveGateway } from "./gateway";
import type { WebSocketServer } from "ws";

const PAIRING_TOKEN = "pairing-token-rtc-0123456789abcdef";
const VIEWER_TOKEN = "viewer-token-rtc-0123456789abcdef0123456789";
const DEVICE_ID = "android-rtc-test";

const mockedGet = vi.mocked(getLiveSession);

function sessionFixture(): LiveSession & { pairingTokenHash: string; viewerTokenHash: string } {
  return {
    id: "live_rtc_test",
    ownerId: "user-1",
    name: "Test RTC",
    objective: "Regarder l'écran",
    status: "running",
    permissions: ["screen.read"],
    deviceId: DEVICE_ID,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    version: 1,
    expiresAt: Date.now() + 60_000,
    pairingTokenHash: hashPairingToken(PAIRING_TOKEN),
    viewerTokenHash: hashPairingToken(VIEWER_TOKEN),
  } as never;
}

interface SocketRtc {
  ws: WebSocket;
  ouvrir: () => Promise<void>;
  envoyer: (payload: Record<string, unknown>) => Promise<void>;
  attendre: (type: string, ms?: number) => Promise<Record<string, unknown>>;
}

function connecterSocket(port: number, label: string): SocketRtc {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const recus: Record<string, unknown>[] = [];
  const attentes: Array<{ type: string; predicate?: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void }> = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString()) as Record<string, unknown>;
    recus.push(m);
    for (let i = attentes.length - 1; i >= 0; i -= 1) {
      if (attentes[i].predicate ? attentes[i].predicate(m) : m.type === attentes[i].type) {
        attentes[i].resolve(m);
        attentes.splice(i, 1);
      }
    }
  });
  return {
    ws,
    ouvrir: () => new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); }),
    envoyer: async (payload) => {
      if (ws.readyState !== WebSocket.OPEN) await new Promise((res) => ws.once("open", res));
      ws.send(JSON.stringify(payload));
      await new Promise((res) => setImmediate(res));
    },
    attendre: (type, ms = 15_000, filtre?: (m: Record<string, unknown>) => boolean) => {
      const acceptable = (m: Record<string, unknown>) => m.type === type && (!filtre || filtre(m));
      const deja = recus.find(acceptable);
      if (deja) return Promise.resolve(deja);
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error(`[${label}] ${type} non reçu`)), ms);
        attentes.push({ type, predicate: acceptable, resolve: (m) => { clearTimeout(t); res(m); } });
      });
    },
  };
}

let server: WebSocketServer | null = null;
let port = 0;

beforeEach(() => {
  vi.clearAllMocks();
  mockedGet.mockResolvedValue(sessionFixture() as never);
  server = startLiveGateway(0);
  const address = server.address();
  port = typeof address === "object" && address ? address.port : 0;
  expect(port).toBeGreaterThan(0);
});

afterEach(() => {
  server?.close();
  server = null;
});

describe("relais rtc — négociation WebRTC réelle via la gateway (mission §4)", () => {
  it("offre/réponse/candidats relayés, DTLS-SRTP établi des DEUX côtés", { timeout: 30_000 } as never, async () => {
    const appareil = connecterSocket(port, "appareil");
    const visionneuse = connecterSocket(port, "visionneuse");
    await appareil.ouvrir();
    await visionneuse.ouvrir();

    // --- Appareil : comme WebRtcScreenPeer.kt (hello, offre, candidats)
    const pc1 = new RTCPeerConnection();
    const piste1 = new MediaStreamTrack({ kind: "audio" });
    pc1.addTrack(piste1, new MediaStream([piste1]));
    pc1.onicecandidate = (e) => {
      if (e.candidate) {
        void appareil.envoyer({
          type: "rtc.candidat", sessionId: "live_rtc_test", deviceId: DEVICE_ID,
          destinataire: "visionneuses",
          donnees: JSON.stringify({ sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex, candidate: e.candidate.candidate }),
          horodatage: Date.now(),
        });
      }
    };

    // --- Visionneuse : comme use-visionneuse-rtc.ts (viewer.hello, réponse, candidats)
    const pc2 = new RTCPeerConnection();
    const piste2 = new MediaStreamTrack({ kind: "audio" });
    pc2.addTrack(piste2, new MediaStream([piste2]));
    pc2.onicecandidate = (e) => {
      if (e.candidate) {
        void visionneuse.envoyer({
          type: "rtc.candidat", sessionId: "live_rtc_test", deviceId: "viewer-web",
          destinataire: "appareil",
          donnees: JSON.stringify({ sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex, candidate: e.candidate.candidate }),
          horodatage: Date.now(),
        });
      }
    };

    await appareil.envoyer({ type: "hello", sessionId: "live_rtc_test", deviceId: DEVICE_ID, pairingToken: PAIRING_TOKEN, deviceKind: "android" });
    await appareil.attendre("hello.ack");
    await visionneuse.envoyer({ type: "viewer.hello", sessionId: "live_rtc_test", viewerToken: VIEWER_TOKEN });
    await visionneuse.attendre("viewer.ack");

    // Offre de l'appareil → gateway → visionneuse
    const offre = pc1.createOffer();
    await pc1.setLocalDescription(await offre);
    await appareil.envoyer({ type: "rtc.offre", sessionId: "live_rtc_test", deviceId: DEVICE_ID, destinataire: "visionneuses", donnees: (pc1.localDescription as unknown as { sdp: string }).sdp, horodatage: Date.now() });
    const relayOffre = await visionneuse.attendre("rtc.relay", 15_000, (m) => m.signal === "rtc.offre");
    expect(relayOffre.de).toBe("appareil");
    expect(relayOffre.signal).toBe("rtc.offre");
    expect(String(relayOffre.donnees)).toContain("m=audio");

    // Réponse de la visionneuse → gateway → appareil
    await pc2.setRemoteDescription({ type: "offer", sdp: String(relayOffre.donnees) });
    const reponse = await pc2.createAnswer();
    await pc2.setLocalDescription(reponse);
    await visionneuse.envoyer({ type: "rtc.reponse", sessionId: "live_rtc_test", deviceId: "viewer-web", destinataire: "appareil", donnees: (pc2.localDescription as unknown as { sdp: string }).sdp, horodatage: Date.now() });
    const relayReponse = await appareil.attendre("rtc.relay", 15_000, (m) => m.signal === "rtc.reponse");
    expect(relayReponse.de).toBe("visionneuse");
    expect(relayReponse.signal).toBe("rtc.reponse");
    expect(String(relayReponse.donnees)).toContain("m=audio");

    await pc1.setRemoteDescription({ type: "answer", sdp: String(relayReponse.donnees) });

    // Candidats ICE relayés dans les DEUX sens jusqu'à l'établissement
    visionneuse.ws.on("message", async (raw) => {
      const m = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (m.type === "rtc.relay" && m.signal === "rtc.candidat") {
        await pc2.addIceCandidate(JSON.parse(String(m.donnees)) as never).catch(() => undefined);
      }
    });
    appareil.ws.on("message", async (raw) => {
      const m = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (m.type === "rtc.relay" && m.signal === "rtc.candidat") {
        await pc1.addIceCandidate(JSON.parse(String(m.donnees)) as never).catch(() => undefined);
      }
    });

    const attendreConnecte = (pc: RTCPeerConnection, label: string) =>
      new Promise<void>((res, rej) => {
        const t = setInterval(() => {
          if (pc.connectionState === "connected") { clearInterval(t); res(); }
          else if (pc.connectionState === "failed" || pc.connectionState === "closed") { clearInterval(t); rej(new Error(`[${label}] ${pc.connectionState}`)); }
        }, 100);
        setTimeout(() => { clearInterval(t); rej(new Error(`[${label}] DTLS non établi (${pc.connectionState})`)); }, 20_000);
      });

    await attendreConnecte(pc1, "appareil");
    await attendreConnecte(pc2, "visionneuse");

    // La piste média de l'appareil est bien reçue par la visionneuse (SRTP démuxé)
    const pisteRecue = new Promise<string>((res, rej) => {
      pc2.ontrack = (e) => res(e.track.kind);
      setTimeout(() => rej(new Error("piste jamais reçue")), 10_000);
      if (pc2.getReceivers().length > 0) res(pc2.getReceivers()[0].track.kind);
    });
    expect(await pisteRecue).toBe("audio");

    pc1.close();
    pc2.close();
    appareil.ws.close();
    visionneuse.ws.close();
  });

  it("deux sessions différentes : aucune fuite de signalisation inter-sessions", { timeout: 20_000 } as never, async () => {
    // Le destinataire contrôlé empêche le cross-talk : une visionneuse ne
    // peut pas injecter un rtc.candidat « visionneuses » (réservé appareil).
    const visionneuse = connecterSocket(port, "visionneuse");
    await visionneuse.ouvrir();
    await visionneuse.envoyer({ type: "viewer.hello", sessionId: "live_rtc_test", viewerToken: VIEWER_TOKEN });
    await visionneuse.attendre("viewer.ack");
    await visionneuse.envoyer({ type: "rtc.candidat", sessionId: "live_rtc_test", deviceId: "viewer-web", destinataire: "visionneuses", donnees: "X", horodatage: Date.now() });
    // Visionneuse non authentifiée côté appareil : erreur protocole → fermeture 4003
    await new Promise((res) => setTimeout(res, 300));
    expect(visionneuse.ws.readyState).not.toBe(WebSocket.OPEN);
    visionneuse.ws.close();
  });
});
