# Gen3ia Live — Application Android native (module Bridge)

**Mission GEN3IA LIVE VISION ENGINE — §3 Architecture Android.** Cette application
Kotlin capture l'écran Android via **MediaProjection**, encode la vidéo en
**H.264 matériel** (libwebrtc → MediaCodec) pour le chemin temps réel, transmet
les **frames JPEG** pour le chemin v1 (protocole gateway du dépôt) et publie un
**indicateur permanent** de partage actif.

## Honnêteté de validation (mission §12 / règle 12 du dépôt)

| Élément | Statut |
|---|---|
| Code Kotlin écrit et relu (protocole symétrique du dépôt) | ✅ dans ce dépôt |
| **Compilation `./gradlew assembleDebug`** | ✅ **RÉUSSIE (réel)** — AGP 8.5.2 / Kotlin 2.0.20 / JDK 17 / SDK 34 : APK debug signé 49 Mo, `aapt dump badging` vérifié (package `online.gen3ia.live`, minSdk 30, permissions mission présentes). 5 erreurs de compilation réelles corrigées : `WindowManager.defaultMetrics` retiré API 31+, constructeur `ScreenCapturerAndroid(Intent+extra RESULT_CODE, Callback)` (convention libwebrtc), sérialisation JSON du candidat ICE (le fork n'expose pas `serialize()`), parenthèse manquante, ligne orpheline |
| Autorisation MediaProjection réelle | ❌ NON TESTÉ — exige un appareil Android 11+ |
| Capture + transmission réelles | ❌ NON TESTÉ — exige un appareil |
| Reconnexion réseau réelle (mode avion / Wi-Fi↔4G) | ❌ NON TESTÉ — exige un appareil |
| Consommation énergétique | ❌ NON MESURÉE — exige un appareil |

**Aucune prétention** : le code est prêt à compiler, pas validé sur appareil. Le
plan de tests A (mission §12) est en bas de ce document.

## Compilation

```bash
cd android
./gradlew assembleDebug        # Android SDK 34, JDK 17 requis
adb install app/build/outputs/apk/debug/app-debug.apk
```

- `minSdk 30` (Android 11), `targetSdk 34`.
- Dépendance WebRTC : `io.getstream:stream-webrtc-android:1.1.3` (fork maintenu
  de libwebrtc sur Maven Central — l'artefact historique `org.webrtc:google-webrtc`
  était hébergé sur JCenter, fermé). MediaCodec H.264 est utilisé en interne par
  libwebrtc pour l'encodage matériel (mission §3 : MediaCodec + H.264 ✅).
- OkHttp 4 (WebSocket de signalisation), Coroutines, androidx.

## Flux d'autorisation (mission §9)

1. L'utilisateur saisit l'URL de la Live Gateway, le `sessionId` et le
   **pairing token** (affichés dans le tableau de bord `/live` de Gen3ia).
2. `POST_NOTIFICATIONS` (Android 13+) → indicateur permanent autorisé.
3. `RECORD_AUDIO` → seulement si conversation vocale voulue.
4. Dialogue **système** `createScreenCaptureIntent()` → consentement explicite
   de capture (aucun contournement possible par conception).
5. Le Foreground Service démarre : notification non-rejetable « Gen3ia partage
   votre écran — Arrêter », bouton d'arrêt immédiat dans la notification.

## Protocole (symétrique de `lib/live/gateway.ts`)

| Sens | Message | Détail |
|---|---|---|
| → | `hello` | `{sessionId, deviceId, pairingToken, deviceKind:"android"}` |
| ← | `hello.ack` | `{heartbeatIntervalMs, frameIntervalMs}` — cadre de capture |
| → | `frame` | `{timestamp, width, height, jpegBase64}` ≥ frameIntervalMs |
| → | `heartbeat` | toutes les heartbeatIntervalMs (30 s par défaut) |
| ← | `pause` / `resume` / `stop` | suspension, reprise, arrêt immédiat |
| → | `rtc.offre` / `rtc.candidat` | destinataire `visionneuses` (SDP ≤ 32 Ko) |
| ← | `rtc.relay` | `{de, signal, donnees}` — réponse/candidats des visionneuses |
| → | `rtc.reponse` | réponse SDP vers `appareil` (visionneuse → appareil) |

Deux chemins vidéo coexistants, documentés :

- **v1 JPEG (défaut)** : `ScreenCaptureController` — MediaProjection →
  ImageReader RGBA → JPEG adaptatif (échelle 1.0→0.5, qualité 72→48 bornées).
  Consomme ~0,15-0,5 Mb/s — adapté au VPS 2 Go (aucun serveur média requis).
- **temps réel WebRTC (option `rtc: true`)** : `WebRtcScreenPeer` — capture
  `ScreenCapturerAndroid`, encodage **H.264 matériel MediaCodec** (via
  libwebrtc), audio micro, P2P direct + STUN/TURN configurables. La
  signalisation passe par la gateway ; le média ne transite JAMAIS par le VPS
  (pair à pair — coût serveur nul).

## STUN/TURN (mission §4)

Les mêmes variables que le backend, injectées dans `WebRtcScreenPeer` :
`GEN3IA_LIVE_STUN_URL`, `GEN3IA_LIVE_TURN_URL`, `GEN3IA_LIVE_TURN_USERNAME`,
`GEN3IA_LIVE_TURN_PASSWORD`. Sans TURN complet, les NAT symétriques échouent
(voir `docs/live/GEN3IA_LIVE_TURN_COTURN.md` pour déployer coturn sur le VPS —
gratuit, aucune dépendance payante).

## Plan de tests A (mission §12) — à exécuter sur appareil réel

1. **Autorisation** : refus du dialogue → aucun démarrage ; acceptation →
   notification permanente visible ; révocation depuis les réglages système →
   arrêt immédiat constaté.
2. **Capture/encodage** : ouvrir YouTube → frames visibles dans l'aperçu
   `LiveVisionDirecte` du tableau de bord ; vérifier la transition
   d'échelle/qualité en limitant la bande passante (dev tools → throttling).
3. **Transmission** : débit mesuré (proxy Charles/mitmproxy) — v1 : ≤ 0,5 Mb/s ;
   RTC : P2P direct (aucun média sur le VPS).
4. **Arrêt** : bouton notification → projection stoppée + socket fermé en < 1 s
   (constaté côté gateway : événement `disconnected`).
5. **Reconnexion** : mode avion 10 s → backoff 1 s→30 s dans les logs →
   ré-authentification hello → capture reprise sans redémarrer l'app.

## Limites connues (déclarées, jamais masquées)

- La rotation d'écran recrée le lecteur via l'adaptation d'échelle ; une
  transition à 180° peut produire 1-2 frames orientées incorrectement (à
  valider sur appareil — `onConfigurationChanged` relance `ouvrirLecteur`).
- Le chemin WebRTC côté **visionneuse** (navigateur) reste à brancher dans
  `live-vision-directe.tsx` pour afficher le flux RTC (v1 reste JPEG).
- `defaultMetrics` est déprécié (API 30+) — remplacement par `WindowMetrics`
  prévu au premier passage réel sur appareil.
