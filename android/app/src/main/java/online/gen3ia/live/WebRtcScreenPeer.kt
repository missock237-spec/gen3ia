package online.gen3ia.live

import android.content.Context
import android.media.projection.MediaProjection
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.MediaConstraints
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack

/**
 * PEER WEBRTC — chemin TEMPS RÉEL (mission §4) : l'écran est encodé en
 * H.264 par le MATERIEL du téléphone (libwebrtc utilise MediaCodec en
 * interne) et transmis pair à pair ; le son du micro (AudioRecord interne à
 * libwebrtc) accompagne la vidéo. La signalisation passe par la gateway
 * (messages rtc.* relayés — lib/live/gateway.ts) : l'appareil publie son
 * offre aux visionneuses, applique la réponse, échange les candidats ICE.
 *
 * STUN/TURN : injectés par l'app depuis GEN3IA_LIVE_STUN_URL /
 * GEN3IA_LIVE_TURN_URL (identiques au desktop, lib/live/transport/ice-config.ts).
 * Sans TURN, les NAT symétriques échouent — limite documentée, jamais masquée.
 */
class WebRtcScreenPeer(
    private val contexte: Context,
    private val projection: MediaProjection,
    private val client: LiveGatewayClient,
    /** Code + Intent de résultat du consentement MediaProjection (requis par ScreenCapturerAndroid). */
    private val resultatProjection: Int,
    private val donneesProjection: android.content.Intent,
) {
    private val egl = EglBase.create()
    private var fabrique: PeerConnectionFactory? = null
    private var connexion: PeerConnection? = null
    private var sourceVideo: VideoSource? = null
    private var sourceAudio: AudioSource? = null
    private var capteur: ScreenCapturerAndroid? = null
    private val ferme = false

    /** STUN/TURN depuis BuildConfig/env partagés avec le backend. */
    var stunUrl: String = ""
    var turnUrl: String = ""
    var turnUsername: String = ""
    var turnPassword: String = ""

    fun demarrer() {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(contexte)
                .setEnableInternalTracer(false)
                .createInitializationOptions()
        )
        fabrique = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext))
            .createPeerConnectionFactory()

        val configuration = PeerConnection.RTCConfiguration(listOf(
            PeerConnection.IceServer.builder(stunUrl.ifEmpty { "stun:stun.l.google.com:19302" }).createIceServer()
        )).apply {
            if (turnUrl.isNotEmpty() && turnUsername.isNotEmpty() && turnPassword.isNotEmpty()) {
                // TURN complet uniquement (jamais de faux TURN — règle du dépôt).
                iceServers.add(
                    PeerConnection.IceServer.builder(turnUrl)
                        .setUsername(turnUsername)
                        .setPassword(turnPassword)
                        .createIceServer()
                )
            }
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        }

        connexion = fabrique!!.createPeerConnection(configuration, object : PeerConnection.Observer {
            override fun onIceCandidate(candidate: org.webrtc.IceCandidate) {
                // Sérialisation JSON (le fork Stream n'expose pas serialize()) —
                // format attendu par la visionneuse (sdpMid/sdpMLineIndex/candidate).
                client.envoyerRtc("rtc.candidat", JSONObject()
                    .put("sdpMid", candidate.sdpMid)
                    .put("sdpMLineIndex", candidate.sdpMLineIndex)
                    .put("candidate", candidate.sdp)
                    .put("serverUrl", candidate.serverUrl)
                    .toString())
            }
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
                if (state == PeerConnection.IceConnectionState.FAILED ||
                    state == PeerConnection.IceConnectionState.DISCONNECTED) {
                    // Reconnexion contrôlée : nouvelle offre après 2 s.
                    Thread { Thread.sleep(2000); publierOffre() }.start()
                }
            }
            override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {}
            override fun onSignalingChange(state: PeerConnection.SignalingState) {}
            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {}
            override fun onIceCandidatesRemoved(candidates: Array<out org.webrtc.IceCandidate>) {}
            override fun onAddStream(stream: org.webrtc.MediaStream) {}
            override fun onRemoveStream(stream: org.webrtc.MediaStream) {}
            override fun onDataChannel(channel: org.webrtc.DataChannel) {}
            override fun onRenegotiationNeeded() {}
        })

        // Écran : capture native Android — ScreenCapturerAndroid(Intent, Callback) :
        // le code de résultat du consentement voyage DANS l'Intent (extra
        // "MediaProjectionPermissionResultCode"), convention libwebrtc.
        val intentionCapture = android.content.Intent(donneesProjection)
        intentionCapture.putExtra("MediaProjectionPermissionResultCode", resultatProjection)
        capteur = ScreenCapturerAndroid(intentionCapture, object : MediaProjection.Callback() {
            override fun onStop() { /* capture arrêtée par le système — le service gère le sien */ }
        })
        sourceVideo = fabrique!!.createVideoSource(capteur!!.isScreencast)
        val aide = SurfaceTextureHelper.create("gen3ia-capture", egl.eglBaseContext)
        capteur!!.initialize(aide, contexte, sourceVideo!!.capturerObserver)
        capteur!!.startCapture(720, 1280, 10)
        val pisteVideo: VideoTrack = fabrique!!.createVideoTrack("ecran", sourceVideo)

        // Micro : AudioRecord interne libwebrtc (autorisation RECORD_AUDIO
        // déjà accordée explicitement par l'utilisateur avant le démarrage).
        val contraintesAudio = MediaConstraints()
        sourceAudio = fabrique!!.createAudioSource(contraintesAudio)
        val pisteAudio: AudioTrack = fabrique!!.createAudioTrack("micro", sourceAudio)

        connexion!!.addTrack(pisteVideo, listOf("gen3ia"))
        connexion!!.addTrack(pisteAudio, listOf("gen3ia"))

        publierOffre()
    }

    /** Offre SDP → visionneuses via le relais gateway (rtc.offre). */
    fun publierOffre() {
        if (ferme) return
        connexion?.createOffer(object : SdpObserverSimule() {
            override fun onCreateSuccess(description: SessionDescription) {
                connexion!!.setLocalDescription(SdpObserverSimule(), description)
                client.envoyerRtc("rtc.offre", description.description)
            }
        }, MediaConstraints())
    }

    /** Réponse/candidat d'une visionneuse arrivés via rtc.relay. */
    fun surSignalVisionneuse(signal: String, origine: String, donnees: String) {
        if (ferme) return
        when (signal) {
            "rtc.reponse" -> {
                connexion?.setRemoteDescription(SdpObserverSimule(),
                    SessionDescription(SessionDescription.Type.ANSWER, donnees))
            }
            "rtc.candidat" -> {
                try {
                    val candidat = JSONObject(donnees)
                    connexion?.addIceCandidate(org.webrtc.IceCandidate(
                        candidat.getString("sdpMid"), candidat.getInt("sdpMLineIndex"), candidat.getString("candidate")))
                } catch (_: Exception) { }
            }
            "rtc.fermer" -> fermer()
        }
    }

    /** Arrêt immédiat : pair fermé, capteur arrêté, fabrique libérée. */
    fun fermer() {
        try { capteur?.stopCapture() } catch (_: Exception) { }
        try { connexion?.close() } catch (_: Exception) { }
        try { sourceVideo?.dispose() } catch (_: Exception) { }
        try { sourceAudio?.dispose() } catch (_: Exception) { }
        try { fabrique?.dispose() } catch (_: Exception) { }
        connexion = null
        fabrique = null
    }

    open class SdpObserverSimule : SdpObserver {
        override fun onCreateSuccess(description: SessionDescription) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(error: String) {}
        override fun onSetFailure(error: String) {}
    }
}
