# Gen3ia Live — TURN / coturn (mission §4)

**Principe** : le média WebRTC passe pair à pair (le VPS ne relaie JAMAIS la
vidéo — mission §10, économie de ressources). STUN suffit quand les deux côtés
sont derrière NAT « cône » ; derrière **NAT symétrique**, un serveur TURN est
nécessaire. Il est **configurable et gratuit** : coturn (open-source) sur le
VPS lui-même — aucune dépendance à un service payant.

## Variables d'environnement (lues par le dépôt)

| Variable | Défaut | Effet mesuré |
|---|---|---|
| `GEN3IA_LIVE_ENABLED` | `true` | `false` → la gateway REFUSE tout hello (`lib/live/config-env.ts`, tests) |
| `GEN3IA_LIVE_FRAME_INTERVAL_MS` | `900` | cadre d'envoi des frames JPEG (borné 200–5000) |
| `GEN3IA_LIVE_MAX_SESSION_DURATION_MS` | `7200000` (2 h) | au-delà, `stop` explicite + fermeture 4001 |
| `GEN3IA_LIVE_VISION_PROVIDER` | `interne` | `desactive` → frames relayées, AUCUNE décision d'action |
| `GEN3IA_LIVE_STUN_URL` | (aucun) | serveur STUN (`stun:host:3478`) |
| `GEN3IA_LIVE_TURN_URL` | (aucun) | serveur TURN (`turn:host:3478?transport=udp`) |
| `GEN3IA_LIVE_TURN_USERNAME` / `_PASSWORD` | (aucun) | **obligatoires avec TURN** — un TURN sans identifiants est refusé (jamais de faux TURN, `lib/live/transport/ice-config.ts`) |
| `NEXT_PUBLIC_GEN3IA_LIVE_GATEWAY_WS` | (aucun) | URL WS(S) de la gateway pour la visionneuse web (`wss://gen3ia.online:8787`) |
| `NEXT_PUBLIC_GEN3IA_LIVE_STUN_URL` | `stun:stun.l.google.com:19302` | STUN côté navigateur |
| `LIVE_GATEWAY_PORT` | `8787` | port de la gateway (pm2 `gen3ia-live-gateway`) |

## Installer coturn sur le VPS (Debian/Ubuntu)

```bash
sudo apt install coturn
# /etc/turnserver.conf (port 3478 UDP+TCP + TLS optionnel 5349)
listening-port=3478
fingerprint
lt-cred-mech
user=gen3ia:<MOT_DE_PASSE_FORT>
realm=gen3ia.online
# derrière NAT du VPS : publier l'IP publique
external-ip=<IP_PUBLIQUE_VPS>
min-port=49160
max-port=49200
```

```bash
sudo systemctl enable --now coturn
# ouvrir le pare-feu : 3478/udp+tcp, 49160-49200/udp (relais médias)
```

Puis dans `.env.production` du dépôt :
```
GEN3IA_LIVE_STUN_URL=stun:gen3ia.online:3478
GEN3IA_LIVE_TURN_URL=turn:gen3ia.online:3478?transport=udp
GEN3IA_LIVE_TURN_USERNAME=gen3ia
GEN3IA_LIVE_TURN_PASSWORD=<MOT_DE_PASSE_FORT>
```

Vérification : `turnutils_uclient -u gen3ia -w <mdp> -y gen3ia.online` →
« Total allocated sessions » > 0. Côté app : les visionsneuses affichent la
raison exacte d'un échec NAT (« TURN requis derrière NAT symétrique »).

## Chaîne complète après installation

```
Android (H.264 matériel) ⇄ P2P ⇄ navigateur visionneuse
        │  signalisation rtc.* uniquement          │
        └────────► gateway :8787 (pm2) ◄───────────┘
                     │ frames JPEG v1 + décisions vision (interne)
                     ▼
              moteur vision gen3 (OCR, scène, temporalité)
```

- **v1 JPEG** : frames relayées par le VPS (≤ 0,5 Mb/s, TTL 30 s, rien persisté).
- **RTC temps réel** : média P2P direct ; le VPS ne porte que la signalisation.
- L'appareil Android diffuse son offre aux visionneuses ; une visionneuse ne
  répond qu'à l'appareil (garde gateway, tests `lib/live/gateway.test.ts`).
