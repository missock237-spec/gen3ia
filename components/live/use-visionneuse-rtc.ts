"use client";

/**
 * HOOK VISIONNEUSE WEBRTC — côte navigateur du chemin temps réel (mission §4).
 *
 * Complète la chaîne : Android (WebRtcScreenPeer) → gateway (relais rtc.*,
 * lib/live/gateway.ts) → VISIONNEUSE (ici). Le média passe pair à pair
 * (H.264 matériel du téléphone) ; le VPS ne relaie que la signalisation SDP/ICE.
 *
 * Sécurité : connexion gateway authentifiée par viewerToken (hashé côté
 * dépôt, pairing token jamais stocké) ; la visionneuse ne s'adresse qu'à
 * l'appareil de SA session (garde gateway rtc.*).
 *
 * Honnêteté : ce hook exige que la gateway soit accessible en WebSocket
 * depuis le navigateur (NEXT_PUBLIC_GEN3IA_LIVE_GATEWAY_WS ou urlGateway
 * fournie). Sans URL configurée, il reste désactivé avec un message
 * explicite — jamais de flux simulé.
 */

import React from "react";

export interface EtatVisionneuseRtc {
  /** "desactive" (sans URL) · "connexion" · "negociation" · "flux" · "erreur" */
  phase: "desactive" | "connexion" | "negociation" | "flux" | "erreur";
  message: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

export function useVisionneuseRtc(params: {
  /** WS(S) de la gateway live — vide → fonctionnalité désactivée honnête. */
  urlGateway: string;
  sessionId: string;
  viewerToken: string;
  /** Interrupteur utilisateur : aucune connexion sans geste explicite. */
  active: boolean;
}): EtatVisionneuseRtc {
  const { urlGateway, sessionId, viewerToken, active } = params;
  const [phase, setPhase] = React.useState<EtatVisionneuseRtc["phase"]>("desactive");
  const [message, setMessage] = React.useState("Flux RTC désactivé — fournissez l'URL de la gateway.");
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const refs = React.useRef<{ socket?: WebSocket; peer?: RTCPeerConnection }>({});

  React.useEffect(() => {
    if (!active) {
      setPhase("desactive");
      setMessage("Flux RTC désactivé.");
      return;
    }
    if (!urlGateway || !sessionId || viewerToken.length < 32) {
      setPhase("erreur");
      setMessage("URL gateway / sessionId / viewerToken requis (viewerToken affiché à la création de session).");
      return;
    }

    setPhase("connexion");
    setMessage("Connexion à la gateway…");
    let ferme = false;
    const peer = new RTCPeerConnection({
      iceServers: [{ urls: (process.env.NEXT_PUBLIC_GEN3IA_LIVE_STUN_URL || "stun:stun.l.google.com:19302") }],
    });
    refs.current.peer = peer;

    peer.ontrack = (evenement) => {
      if (videoRef.current && evenement.streams[0]) {
        videoRef.current.srcObject = evenement.streams[0];
        setPhase("flux");
        setMessage("Flux temps réel connecté (média pair à pair — aucun média sur le VPS).");
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "failed") {
        setPhase("erreur");
        setMessage("Connexion WebRTC échouée — TURN requis derrière NAT symétrique (voir docs/live/GEN3IA_LIVE_TURN_COTURN.md).");
      }
    };

    const socket = new WebSocket(urlGateway);
    refs.current.socket = socket;

    const envoyer = (payload: Record<string, unknown>) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
    };

    socket.onopen = () => {
      envoyer({ type: "viewer.hello", sessionId, viewerToken });
    };
    socket.onmessage = async (evenement) => {
      try {
        const m = JSON.parse(String(evenement.data)) as { type?: string; de?: string; signal?: string; donnees?: string; sessionId?: string; frameIntervalMs?: number };
        if (m.type === "viewer.ack") {
          setPhase("negociation");
          setMessage("En attente de l'offre de l'appareil…");
          return;
        }
        if (m.type === "rtc.relay" && m.de === "appareil") {
          if (m.signal === "rtc.offre" && m.donnees) {
            await peer.setRemoteDescription({ type: "offer", sdp: m.donnees });
            const reponse = await peer.createAnswer();
            await peer.setLocalDescription(reponse);
            envoyer({ type: "rtc.reponse", sessionId, deviceId: "viewer-web", destinataire: "appareil", donnees: reponse.sdp, horodatage: Date.now() });
          } else if (m.signal === "rtc.candidat" && m.donnees) {
            try {
              const c = JSON.parse(m.donnees) as RTCIceCandidateInit;
              await peer.addIceCandidate(c);
            } catch { /* candidat partiel ignoré */ }
          } else if (m.signal === "rtc.fermer") {
            fermerConnexion();
          }
        }
      } catch {
        // message non-JSON ou mal formé : ignoré (le protocole reste disponible)
      }
    };
    socket.onerror = () => {
      if (ferme) return;
      setPhase("erreur");
      setMessage("Erreur WebSocket gateway — vérifiez l'URL et la disponibilité du service (pm2 gen3ia-live-gateway).");
    };
    socket.onclose = () => {
      if (ferme) return;
      setPhase("erreur");
      setMessage("Connexion gateway fermée.");
    };

    peer.onicecandidate = (evenement) => {
      if (evenement.candidate) {
        envoyer({ type: "rtc.candidat", sessionId, deviceId: "viewer-web", destinataire: "appareil", donnees: JSON.stringify(evenement.candidate.toJSON()), horodatage: Date.now() });
      }
    };

    function fermerConnexion() {
      ferme = true;
      try { peer.close(); } catch { /* déjà fermée */ }
      try { socket.close(); } catch { /* déjà fermé */ }
    }

    return () => {
      fermerConnexion();
      refs.current = {};
    };
  }, [active, urlGateway, sessionId, viewerToken]);

  return { phase, message, videoRef };
}
