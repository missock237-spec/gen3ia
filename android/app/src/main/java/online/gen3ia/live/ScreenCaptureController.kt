package online.gen3ia.live

import android.graphics.Bitmap
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean

/**
 * CONTRÔLEUR DE CAPTURE — MediaProjection → ImageReader (RGBA) → JPEG.
 *
 * Chemin v1 (protocole gateway actuel) : frames JPEG ≤ frameIntervalMs
 * envoyées via LiveGatewayClient. La résolution et la qualité JPEG sont
 * ADAPTATIVES : si l'envoi excède l'intervalle annoncé (bande passante
 * faible, mission §10), l'échelle et la qualité diminuent ; elles remontent
 * en réseau sain — réglages bornés, jamais de boucle infinie.
 *
 * Le chemin WebRTC temps réel (H.264 matériel via libwebrtc/MediaCodec)
 * est implémenté séparément dans WebRtcScreenPeer.kt.
 */
class ScreenCaptureController(
    private val projection: MediaProjection,
    private val largeurEcran: Int,
    private val hauteurEcran: Int,
    private val dpi: Int,
    private val client: LiveGatewayClient,
    private val journal: (String) -> Unit,
) {
    interface EcouteVisuel {
        /** Appelé après chaque frame retenue (aperçu / indicateur d'analyse). */
        fun surFrame(largeur: Int, hauteur: Int, octets: Int)
    }

    var ecouteVisuel: EcouteVisuel? = null

    private val actif = AtomicBoolean(false)
    private var affichageVirtuel: VirtualDisplay? = null
    private var lecteur: ImageReader? = null

    // Adaptation : échelle 1.0 → 0.75 → 0.5, qualité JPEG 72 → 60 → 48 (bornes).
    private var echelle = 1.0f
    private var qualiteJpeg = 72
    private var derniereFrameAt = 0L
    private var dureeEnvoiMs = 0L

    private val callbackProjection = object : MediaProjection.Callback() {
        override fun onStop() {
            // Consentement révoqué côté système : arrêt immédiat et honnête.
            journal("Consentement MediaProjection révoqué — arrêt de la capture")
            arreter()
        }
    }

    fun demarrer() {
        if (actif.getAndSet(true)) return
        projection.registerCallback(callbackProjection, null)
        ouvrirLecteur()
    }

    private fun ouvrirLecteur() {
        val largeur = (largeurEcran * echelle).toInt().coerceAtLeast(1)
        val hauteur = (hauteurEcran * echelle).toInt().coerceAtLeast(1)
        lecteur?.close()
        lecteur = ImageReader.newInstance(largeur, hauteur, android.graphics.PixelFormat.RGBA_8888, 2)
        lecteur?.setOnImageAvailableListener({ lect ->
            traiterImage(lect)
        }, null)
        affichageVirtuel?.release()
        affichageVirtuel = projection.createVirtualDisplay(
            "gen3ia-live",
            largeur, hauteur, dpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            lecteur!!.surface, null, null,
        )
    }

    private fun traiterImage(lect: ImageReader) {
        if (!actif.get()) return
        val intervalle = client.intervalleFrame().toLong()
        val maintenant = System.currentTimeMillis()
        if (maintenant - derniereFrameAt < intervalle) {
            // Frame hors cadre : jetée (économie CPU/bande, mission §10).
            val image = lect.acquireLatestImage() ?: return
            image.close()
            return
        }
        val image: Image = lect.acquireLatestImage() ?: return
        val bitmap = imageVersBitmap(image)
        image.close()
        if (bitmap == null) return

        val jpeg = compresserJpeg(bitmap, qualiteJpeg)
        bitmap.recycle()
        if (jpeg == null) return

        val t0 = System.currentTimeMillis()
        val envoye = client.envoyerFrame(
            jpeg.second.first, jpeg.second.second,
            Base64.encodeToString(jpeg.first, Base64.NO_WRAP),
            System.currentTimeMillis(),
        )
        dureeEnvoiMs = System.currentTimeMillis() - t0
        derniereFrameAt = System.currentTimeMillis()
        ecouteVisuel?.surFrame(jpeg.second.first, jpeg.second.second, jpeg.first.size)

        // Adaptation bornée (mission §10) : envoi lent → réduire ; réseau
        // sain deux frames de suite → remonter d'un cran.
        if (!envoye || dureeEnvoiMs > intervalle * 2) {
            baisserQualite()
        } else if (dureeEnvoiMs < intervalle / 2) {
            monterQualite()
        }
    }

    private fun baisserQualite() {
        if (echelle > 0.5f) {
            echelle = if (echelle > 0.75f) 0.75f else 0.5f
            ouvrirLecteur()
            journal("Adaptation : échelle ${echelle} (envoi lent ${dureeEnvoiMs} ms)")
        } else if (qualiteJpeg > 48) {
            qualiteJpeg -= 12
            journal("Adaptation : qualité JPEG ${qualiteJpeg}")
        }
    }

    private fun monterQualite() {
        if (qualiteJpeg < 72) {
            qualiteJpeg = minOf(72, qualiteJpeg + 12)
        } else if (echelle < 1.0f) {
            echelle = if (echelle < 0.75f) 0.75f else 1.0f
            ouvrirLecteur()
        }
    }

    private fun imageVersBitmap(image: Image): Bitmap? {
        return try {
            val plane = image.planes[0]
            val tampon = plane.buffer
            val pasLigne = plane.rowStride
            val largeur = image.width
            val hauteur = image.height
            // RGBA_8888 → pixels ARGB : conversion ligne à ligne (rowStride
            // matériel peut dépasser largeur × pixelStride).
            val pixels = IntArray(largeur * hauteur)
            var index = 0
            for (y in 0 until hauteur) {
                tampon.position(y * pasLigne)
                for (x in 0 until largeur) {
                    val r = tampon.get().toInt() and 0xFF
                    val g = tampon.get().toInt() and 0xFF
                    val b = tampon.get().toInt() and 0xFF
                    tampon.get() // canal A
                    pixels[index++] = 0xFF shl 24 or (r shl 16) or (g shl 8) or b
                }
                _ = pasPixel
            }
            Bitmap.createBitmap(pixels, largeur, hauteur, Bitmap.Config.ARGB_8888)
        } catch (e: Exception) {
            journal("Erreur conversion image : ${e.message}")
            null
        }
    }

    private fun compresserJpeg(source: Bitmap, qualite: Int): Pair<ByteArray, Pair<Int, Int>>? {
        return try {
            val flux = ByteArrayOutputStream()
            source.compress(Bitmap.CompressFormat.JPEG, qualite, flux)
            Pair(flux.toByteArray(), Pair(source.width, source.height))
        } catch (e: Exception) {
            journal("Erreur compression JPEG : ${e.message}")
            null
        }
    }

    /** Suspension du flux sans libérer la projection (mission §3, fonction 6). */
    fun suspendre() { actif.set(false) }

    /** Reprise du flux après suspension. */
    fun reprendre() { if (lecteur != null) actif.set(true) }

    /** Arrêt immédiat : display virtuel libéré, projection arrêtée. */
    fun arreter() {
        if (!actif.getAndSet(false)) {
            // déjà arrêté : libérer quand même les ressources restantes
        }
        affichageVirtuel?.release()
        affichageVirtuel = null
        lecteur?.close()
        lecteur = null
        try { projection.stop() } catch (_: Exception) { }
    }
}
