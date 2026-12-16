package online.gen3ia.live

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

/**
 * ACTIVITÉ PRINCIPALE — flux d'autorisation explicite (mission §9) :
 *  1. l'utilisateur saisit l'URL gateway, sessionId et pairing token
 *     (affichés par le tableau de bord /live du dépôt) ;
 *  2. demande POST_NOTIFICATIONS (Android 13+) ;
 *  3. demande RECORD_AUDIO si conversation vocale souhaitée ;
 *  4. demande MediaProjection (createScreenCaptureIntent — dialog système
 *     d'Android, consentement par capture) ;
 *  5. démarre le Foreground Service avec le résultat de ce consentement.
 *
 * Aucun démarrage automatique : chaque session exige ces gestes utilisateur.
 */
class MainActivity : Activity() {

    private lateinit var champUrl: EditText
    private lateinit var champSession: EditText
    private lateinit var champToken: EditText
    private lateinit var boutonDemarrer: Button
    private lateinit var boutonArreter: Button
    private lateinit var statut: TextView
    private val requestCodeProjection = 4210
    private val requestCodeNotif = 4211
    private val requestCodeMicro = 4212

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val racine = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 48, 48, 48)
        }
        statut = TextView(this).apply { text = "Gen3ia Live Vision — prêt" }
        champUrl = EditText(this).apply { hint = "wss://…/gateway (URL Live Gateway)" }
        champSession = EditText(this).apply { hint = "sessionId (tableau de bord /live)" }
        champToken = EditText(this).apply { hint = "pairing token (affiché une fois)" }
        boutonDemarrer = Button(this).apply { text = "Démarrer le partage Live" }
        boutonArreter = Button(this).apply { text = "Arrêter immédiatement" }
        racine.addView(statut)
        racine.addView(champUrl)
        racine.addView(champSession)
        racine.addView(champToken)
        racine.addView(boutonDemarrer)
        racine.addView(boutonArreter)
        setContentView(racine)

        boutonDemarrer.setOnClickListener { demarrerFluxAutorisations() }
        boutonArreter.setOnClickListener {
            LiveForegroundService.intentionArret(this).send()
            statut.text = "Session arrêtée."
        }
    }

    private fun demarrerFluxAutorisations() {
        val url = champUrl.text.toString().trim()
        val session = champSession.text.toString().trim()
        val token = champToken.text.toString().trim()
        if (url.isEmpty() || session.isEmpty() || token.length < 32) {
            Toast.makeText(this, "URL, sessionId et pairing token (≥ 32 car.) requis", Toast.LENGTH_LONG).show()
            return
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), requestCodeNotif)
            return
        }
        autoriserMicroPuisProjection()
    }

    private fun autoriserMicroPuisProjection() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), requestCodeMicro)
            return
        }
        // Dialogue SYSTÈME de consentement MediaProjection (aucun contournement).
        val gestionnaire = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        startActivityForResult(gestionnaire.createScreenCaptureIntent(), requestCodeProjection)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, resultats: IntArray) {
        super.onRequestPermissionsResult(code, permissions, resultats)
        if (resultats.isEmpty() || resultats[0] != PackageManager.PERMISSION_GRANTED) {
            statut.text = "Autorisation refusée — la session ne démarre pas (mission §9)."
            return
        }
        when (code) {
            requestCodeNotif -> autoriserMicroPuisProjection()
            requestCodeMicro -> autoriserMicroPuisProjection()
        }
    }

    override fun onActivityResult(code: Int, resultat: Int, donnees: Intent?) {
        super.onActivityResult(code, resultat, donnees)
        if (code != requestCodeProjection) return
        if (resultat != RESULT_OK || donnees == null) {
            statut.text = "Consentement de capture refusé par l'utilisateur."
            return
        }
        val service = Intent(this, LiveForegroundService::class.java)
            .setAction(LiveForegroundService.ACTION_DEMARRER)
            .putExtra(LiveForegroundService.EXTRA_URL, champUrl.text.toString().trim())
            .putExtra(LiveForegroundService.EXTRA_SESSION, champSession.text.toString().trim())
            .putExtra(LiveForegroundService.EXTRA_TOKEN, champToken.text.toString().trim())
            .putExtra(LiveForegroundService.EXTRA_RESULTAT_PROJECTION, resultat)
            .putExtra(LiveForegroundService.EXTRA_DONNEES_PROJECTION, donnees)
        startForegroundService(service)
        statut.text = "Partage actif — indicateur permanent dans la barre de notification."
    }
}
