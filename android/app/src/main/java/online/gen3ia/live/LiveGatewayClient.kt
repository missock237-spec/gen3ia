package online.gen3ia.live

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * CLIENT GATEWAY GEN3IA LIVE — protocole WebSocket du dépôt (lib/live/gateway.ts),
 * implémenté côté Android de façon STRICTEMENT symétrique :
 *
 *  → hello {sessionId, deviceId, pairingToken, deviceKind:"android"}
 *  ← hello.ack {heartbeatIntervalMs, frameIntervalMs}
 *  → frame {sessionId, deviceId, timestamp, width, height, jpegBase64} (≥ frameIntervalMs)
 *  → heartbeat {sessionId, deviceId, timestamp} (heartbeatIntervalMs)
 *  ← pause/resume/stop {reason}
 *  → rtc.offre/reponse/candidat/fermer/restart {sessionId, deviceId, destinataire, donnees, horodatage}
 *  ← rtc.relay {sessionId, de, signal, donnees, horodatage}
 *
 * Reconnexion contrôlée : backoff exponentiel 1 s → 30 s, ré-authentification
 * hello après chaque recouverture (l'appareil n'envoie JAMAIS de frame avant
 * hello.ack — même garde que le client desktop du dépôt).
 */
class LiveGatewayClient(
    private val url: String,
    private val sessionId: String,
    private val deviceId: String,
    private val pairingToken: String,
    private val ecouteur: Ecouteur,
) {
    interface Ecouteur {
        /** hello.ack reçu — la capture peut démarrer (cadre frameIntervalMs annoncé). */
        fun surOuverture(frameIntervalMs: Int, heartbeatIntervalMs: Int)
        fun surPause(reason: String)
        fun surReprise(reason: String)
        /** stop du serveur : arrêt immédiat de la capture (mission §9). */
        fun surArretServeur(reason: String)
        fun surRelaisRtc(signal: String, origine: String, donnees: String)
        fun surEtatConnexion(connecte: Boolean, detail: String)
    }

    private val client = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .build()

    private var socket: WebSocket? = null
    private var frameIntervalMs = 900
    private var heartbeatIntervalMs = 30_000
    private var authentifie = AtomicBoolean(false)
    private var tentativesReconnexion = 0
    private val arrete = AtomicBoolean(false)
    private val boucle = Thread { boucleHeartbeat() }

    /** Ouvre la connexion et authentifie (hello) dès l'ouverture. */
    fun demarrer() {
        arrete.set(false)
        connecter()
        boucle.isDaemon = true
        boucle.start()
    }

    private fun connecter() {
        val requete = Request.Builder().url(url).build()
        socket = client.newWebSocket(requete, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val hello = JSONObject()
                    .put("type", "hello")
                    .put("sessionId", sessionId)
                    .put("deviceId", deviceId)
                    .put("pairingToken", pairingToken)
                    .put("deviceKind", "android")
                webSocket.send(hello.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val message = JSONObject(text)
                when (message.optString("type")) {
                    "hello.ack" -> {
                        authentifie.set(true)
                        tentativesReconnexion = 0
                        frameIntervalMs = message.optInt("frameIntervalMs", 900)
                        heartbeatIntervalMs = message.optInt("heartbeatIntervalMs", 30_000)
                        ecouteur.surEtatConnexion(true, "Session authentifiée")
                        ecouteur.surOuverture(frameIntervalMs, heartbeatIntervalMs)
                    }
                    "pause" -> ecouteur.surPause(message.optString("reason"))
                    "resume" -> ecouteur.surReprise(message.optString("reason"))
                    "stop" -> {
                        ecouteur.surArretServeur(message.optString("reason"))
                        fermer()
                    }
                    "rtc.relay" -> ecouteur.surRelaisRtc(
                        message.optString("signal"),
                        message.optString("de"),
                        message.optString("donnees"),
                    )
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                authentifie.set(false)
                ecouteur.surEtatConnexion(false, t.message ?: "connexion perdue")
                replanifierReconnexion()
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                authentifie.set(false)
                if (!arrete.get()) replanifierReconnexion()
            }
        })
    }

    private fun replanifierReconnexion() {
        if (arrete.get()) return
        tentativesReconnexion += 1
        val delai = minOf(30_000L, 1_000L * (1 shl minOf(tentativesReconnexion, 5)))
        Thread {
            try { Thread.sleep(delai) } catch (_: InterruptedException) { return@Thread }
            if (!arrete.get()) connecter()
        }.start()
    }

    /** Heartbeat propre au protocole (30 s par défaut, annoncé par hello.ack). */
    private fun boucleHeartbeat() {
        while (!arrete.get()) {
            if (authentifie.get()) {
                envoyer(JSONObject()
                    .put("type", "heartbeat")
                    .put("sessionId", sessionId)
                    .put("deviceId", deviceId)
                    .put("timestamp", System.currentTimeMillis()))
            }
            try { Thread.sleep(heartbeatIntervalMs.toLong()) } catch (_: InterruptedException) { return }
        }
    }

    /** true si la frame a été envoyée (l'appareil ne poste jamais sans ack). */
    fun envoyerFrame(largeur: Int, hauteur: Int, jpegBase64: String, horodatage: Long): Boolean {
        if (!authentifie.get()) return false
        return envoyer(JSONObject()
            .put("type", "frame")
            .put("sessionId", sessionId)
            .put("deviceId", deviceId)
            .put("timestamp", horodatage)
            .put("width", largeur)
            .put("height", hauteur)
            .put("jpegBase64", jpegBase64))
    }

    /** Signalisation WebRTC : l'appareil ne s'adresse qu'aux visionneuses (garde gateway). */
    fun envoyerRtc(type: String, donnees: String): Boolean {
        if (!authentifie.get()) return false
        return envoyer(JSONObject()
            .put("type", type)
            .put("sessionId", sessionId)
            .put("deviceId", deviceId)
            .put("destinataire", "visionneuses")
            .put("donnees", donnees)
            .put("horodatage", System.currentTimeMillis()))
    }

    private fun envoyer(message: JSONObject): Boolean {
        val courant = socket ?: return false
        return courant.send(message.toString())
    }

    /** Arrêt immédiat (mission §9) : socket fermé, heartbeat stoppé. */
    fun fermer() {
        arrete.set(true)
        socket?.close(1000, "Arrêt demandé par l'appareil")
        socket = null
        authentifie.set(false)
    }

    /** Intervalle de frames annoncé par la gateway (adaptation client). */
    fun intervalleFrame(): Int = frameIntervalMs
}
