# BASCULE SERVEUR — vidéo cinématographique vers un VPS 8 Go (session 15)

> Objectif : déplacer la génération vidéo cinématographique de gen3 vers un
> serveur dédié **8 Go de RAM, sans GPU**, prêt à l'emploi en une commande,
> avec le moins d'énergie possible et le cap 90 s garanti.

## 1. Provisionner le VPS (une commande, console fournisseur, root)

```bash
curl -fsSL https://raw.githubusercontent.com/missock237-spec/gen3ia/main/scripts/vps-auto-deploy/preparer-video-cine-8go.sh -o preparer-cine.sh
bash preparer-cine.sh            # + --avec-lipsync si synchro lèvres voulue
```

Le script est idempotent et fait tout : Redis, ffmpeg, swap 4 Go, venv Python
+ **torch CPU** (aucun CUDA requis), **pré-téléchargement définitif des
modèles HF** (facebook/mms-tts-fra ≈ 145 Mo, stabilityai/sd-turbo ≈ 2,5 Go),
test de fumée RÉEL (un film de 6 s produit avant la mise en service), puis
service systemd `gen3-video-cine` (redémarrage auto, plafond 7 Go RAM).

## 2. Brancher l'application gen3 dessus

Dans les variables d'environnement de l'app (Vercel/serveur web) :

```
ORCHESTRATEUR_VIDEO_URL=https://<votre-vps>:8000   # API orchestrator-24h
ORCHESTRATEUR_CLE=<QUEUE_API_KEY du VPS>
```

La route `POST /api/media/cine` (authentifiée, quota 10 films / 30 min /
utilisateur, effort `media_video` facturé) enfile le job ; `GET
/api/media/cine?job_id=…` donne l'état. La clé API est comparée à temps
constant côté orchestrateur (convention existante).

## 3. Sizing vérifié (pourquoi 8 Go suffisent)

| Poste | RAM | Remarque |
|---|---|---|
| SD-Turbo fp32, 4 pas, 512 px | ≈ 3,5 Go | chargé/déchargé PAR étape (gouverneur) |
| MMS-TTS-fra | ≈ 0,5 Go | jamais chargé en même temps que SD-Turbo |
| ffmpeg (Ken Burns, montage) | ≈ 0,3 Go | une passe par plan, preset veryfast |
| OS + Redis + réserve | ≈ 1,5 Go | swap 4 Go en sécurité |
| **Pic simultané** | **≤ 5 Go** | **8 Go OK** |

Mesures réelles du banc (sandbox 3,9 Go) : pic RSS **741 MiB** en mode éco,
film complet de 8,4 s en **0,176 Wh** (45 W configurables via
`GEN3_CINE_WATTS`). Le mode standard (SD-Turbo) multipliera le temps de
keyframes, pas le pic RAM (le gouverneur ne charge jamais deux modèles).

## 4. Ce qui change pour l'utilisateur

- `POST /api/media/cine` avec un brief JSON : titre, thème, durée ≤ 90,
  personnages (nom, genre homme/femme, espèce, description), scènes
  optionnelles (≤ 10 s chacune) avec dialogues ;
- la voix de chaque personnage suit **genre × espèce** (registre déterministe) ;
- la réponse inclut un `energie.json` : secondes réelles, Wh estimés, pic RAM ;
- > 90 s demandé → **refus immédiat** (avant toute dépense d'énergie).

## 5. Dépannage

| Symptôme | Cause | Action |
|---|---|---|
| 503 « serveur vidéo non configuré » | env absentes côté app | poser les 2 variables, redéployer |
| jobs `queued` sans fin | worker mort | `systemctl status gen3-video-cine`, journalctl |
| `MemoryMax` atteint | mode premium sur 4 Go | rester en standard, ou 8 Go réels |
| films vides/noirs | cache HF incomplet | relancer le script (idempotent) |

## 6. Limites honnêtes (session 15)

- Le photoréalisme plein (SD-Turbo) est validé par le sizing et le chemin de
  code réel, mais l'inférence SD-Turbo COMPLÈTE n'a pas tourné sur le banc de
  développement (3,9 Go RAM insuffisants pour charger 3,5 Go) — le test de
  fumée du VPS en mode standard est le vrai verdict ;
- mode éco = modèle miniature : textures abstraites, à réserver aux tests ;
- Wav2Lip (synchro lèvres) est optionnel et non activé par défaut ;
- un seul worker vidéo par VPS : la file Redis sérialise (choix énergie).
