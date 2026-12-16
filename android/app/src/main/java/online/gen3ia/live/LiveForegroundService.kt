package online.gen3ia.live

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.media.projection.MediaProjectionManager
import android.os.IBinder

/**
 * SERVICE DE CAPTURE (Foreground Service, mission §3 fonction 9).
 *
 * Indicateur PERMANENT : notification non-rejetable affichée tant que le
 * partage est actif (mission §9). Le bouton « Arrêter » de la notification
 * déclenche un arrêt IMMÉDIAT (projection stoppée, socket fermé, service
 * détruit) — accessible même quand l'app est en arrière-plan.
 *
 * Consentement : le service ne démarre JAMAIS seul — il reçoit le résultat
 * explicite de MediaProjectionManager.createScreenCaptureIntent() (mission
 * §9 : aucune capture secrète, aucun démarrage automatique).
 */
class LiveForegroundService : androidx.lifecycle.LifecycleService() {

    companion object {
        const val CANAL = "gen3ia_live_partage"
        const val NOTIFICATION_ID = 42
        const val ACTION_DEMARRER = "online.gen3ia.live.DEMARRER"
        const val ACTION_ARRETER = "online.gen3ia.live.ARRETER"
        const val EXTRA_URL = "url"
        const val EXTRA_SESSION = "sessionId"
        const val EXTRA_TOKEN = "pairingToken"
        const val EXTRA_RESULTAT_PROJECTION = "resultCode"
        const val EXTRA_DONNEES_PROJECTION = "projectionData"

        var enCours = false
            private set

        /** Intention d'arrêt immédiat (bouton notification + UI). */
        fun intentionArret(contexte: Context): PendingIntent {
            val intention = Intent(contexte, LiveForegroundService::class.java).setAction(ACTION_ARRETER)
            return PendingIntent.getService(contexte, 1, intention, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
    }

    private var client: LiveGatewayClient? = null
    private var capture: ScreenCaptureController? = null
    private var pairRtc: WebRtcScreenPeer? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_ARRETER -> {
                arreterTout()
                return START_NOT_STICKY
            }
            ACTION_DEMARRER -> demarrerSession(intent)
            else -> return START_NOT_STICKY
        }
        return START_NOT_STICKY
    }

    private fun demarrerSession(intent: Intent) {
        if (enCours) return
        val url = intent.getStringExtra(EXTRA_URL) ?: return
        val sessionId = intent.getStringExtra(EXTRA_SESSION) ?: return
        val token = intent.getStringExtra(EXTRA_TOKEN) ?: return
        val resultat = intent.getIntExtra(EXTRA_RESULTAT_PROJECTION, Int.MIN_VALUE)
        val donnees = intent.getParcelableExtra<android.content.Intent>(EXTRA_DONNEES_PROJECTION)
        if (resultat == Int.MIN_VALUE || donnees == null) {
            // Sans consentement explicite de l'utilisateur, AUCUNE capture.
            arreterTout()
            return
        }

        notifier()
        enCours = true

        val gestionnaire = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = gestionnaire.getMediaProjection(resultat, donnees)

        // Taille d'écran : resources.displayMetrics (WindowManager.defaultMetrics
        // a été retiré en API 31+ ; getRealMetrics déprécié et imprécis en service).
        val metriques = resources.displayMetrics

        client = LiveGatewayClient(url, sessionId, "android-" + System.currentTimeMillis(), token,
            object : LiveGatewayClient.Ecouteur {
                override fun surOuverture(frameIntervalMs: Int, heartbeatIntervalMs: Int) {
                    capture?.reprendre()
                }
                override fun surPause(reason: String) { capture?.suspendre() }
                override fun surReprise(reason: String) { capture?.reprendre() }
                override fun surArretServeur(reason: String) { arreterTout() }
                override fun surRelaisRtc(signal: String, origine: String, donneesRtc: String) {
                    pairRtc?.surSignalVisionneuse(signal, origine, donneesRtc)
                }
                override fun surEtatConnexion(connecte: Boolean, detail: String) {
                    mettreAJourNotification(connecte)
                }
            })

        capture = ScreenCaptureController(projection, metriques.widthPixels, metriques.heightPixels, metriques.densityDpi, client!!) { message ->
            android.util.Log.i("Gen3iaLive", message)
        }

        // Chemin WebRTC temps réel (H.264 matériel) — optionnel, activé si le
        // propriétaire active le mode RTC côté visionneuse. V1 : frames JPEG.
        if (intent.getBooleanExtra("rtc", false)) {
            pairRtc = WebRtcScreenPeer(this, projection, client!!, resultat, donnees)
        }

        client?.demarrer()
        capture?.demarrer()
    }

    private fun notifier() {
        val gestionnaire = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val canal = NotificationChannel(CANAL, getString(R.string.canal_partage), NotificationManager.IMPORTANCE_LOW)
        gestionnaire.createNotificationChannel(canal)
        startForeground(NOTIFICATION_ID, construireNotification(true))
    }

    private fun mettreAJourNotification(connecte: Boolean) {
        val gestionnaire = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        gestionnaire.notify(NOTIFICATION_ID, construireNotification(connecte))
    }

    private fun construireNotification(connecte: Boolean): Notification {
        val etat = if (connecte) getString(R.string.notif_texte_partage) else "Reconnexion en cours…"
        return Notification.Builder(this, CANAL)
            .setSmallIcon(R.drawable.ic_stat_live)
            .setContentTitle(getString(R.string.notif_titre_partage))
            .setContentText(etat)
            .setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
            .addAction(0, getString(R.string.notif_action_arreter), LiveForegroundService.intentionArret(this))
            .build()
    }

    /** Arrêt IMMÉDIAT (mission §3 fonction 7 / §9) : tout est coupé, puis service détruit. */
    private fun arreterTout() {
        try { capture?.arreter() } catch (_: Exception) { }
        try { pairRtc?.fermer() } catch (_: Exception) { }
        try { client?.fermer() } catch (_: Exception) { }
        capture = null
        pairRtc = null
        client = null
        enCours = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Rotation : le lecteur est recréé à la frame suivante par l'adaptation
        // d'échelle ; la projection système continue (aucune re-authorization).
    }

    override fun onDestroy() {
        if (enCours) arreterTout()
        super.onDestroy()
    }

    override fun onBind(intent: Intent): IBinder? = super.onBind(intent)
}
