# GEN3 VIDÉO CINÉ — système de génération vidéo (Hugging Face → serveur neuronal gen3)

> Session 15. Réinstallation du système vidéo : l'ancien pack (`training/gen3-media-pack`)
> REFUSAIT le CPU (`exiger_cuda` — « gen3 ne génère pas de médias sur CPU ») et ne
> pouvait donc pas vivre sur un VPS sans GPU. Ce nouveau système est conçu DÈS LE
> DÉPART pour un **VPS 8 Go de RAM sans GPU**, avec la consigne maîtresse :
> **le moins d'énergie possible**, et un cap de durée **90 secondes maximum**.

## 1. Le pipeline cinématographique (7 étages)

``brief → storyboard → keyframes photoréalistes → animation → scènes/personnages
       → voix (TTS + synchro lèvres) → montage → MP4 final ≤ 90 s``

| Étage | Module | Technologie Hugging Face / système | Coût énergie |
|---|---|---|---|
| Storyboard | `storyboard.py` | logique pure (cap 90 s, plans, dialogues) | ~0 W·s |
| Keyframes | `keyframes.py` | **SD-Turbo** (`stabilityai/sd-turbo`, 1-4 pas, 512×288→1024×576) ou **tiny-SD** (`hf-internal-testing/tiny-stable-diffusion-torch`) en mode éco/CI | élevé→faible selon mode |
| Animation | `animation.py` | **ffmpeg minterpolate** (flux optique compensé, 2 keyframes → clip 24 fps) — AUCUN modèle de diffusion vidéo | très faible |
| Personnages | `personnages.py` | gros plans composités (seed figé par personnage = cohérence) | faible |
| Voix | `audio.py` + `registre_voix.py` | **MMS-TTS français** (`facebook/mms-tts-fra`, VITS ~145 Mo) + transformées de voix (pitch/vitesse/effets ffmpeg) ; **Wav2Lip** optionnel (gros plans dialogués, mode premium) | faible |
| Montage | `montage.py` | ffmpeg : fondus enchaînés, Ken Burns, mixage audio, H.264+AAC | très faible |
| Gouverneur | `gouverneur_energie.py` | modes `eco`/`standard`/`premium`, UN SEUL modèle en RAM à la fois, threads pincés, rapport `energie.json` (Wh estimés) | mesure |

## 2. Registre de voix (exigence : la voix dépend du genre ET de l'espèce)

`registre_voix.py` associe `(genre, espèce)` → transformation de voix :
- **homme humain** : pitch −8 %, **femme humaine** : pitch +6 % ;
- **espèces** : félin +25 % (voix claire), canin −15 %, oiseau +45 % + vibrato,
  dragon −35 % + réverbe légère, robot pitch neutre + écho métallique, etc.
- Transformées 100 % ffmpeg (`asetrate`+`aresample`+`atempo`+`vibrato`+`aecho`) :
  coût quasi nul, déterministe, testable.

## 3. Gouverneur d'énergie (exigence : « le moins d'énergie possible »)

- `eco` : tiny-SD 128 px, 12 fps, sortie 480p, sans synchro lèvres — pour le CI
  et les préviews ;
- `standard` : SD-Turbo 512 px (4 pas), 24 fps, 720p ;
- `premium` : standard + Wav2Lip sur les gros plans dialogués.
- Invariants : **un seul modèle chargé en RAM à la fois** (chargé → utilisé →
  `del` + `gc`), `torch.set_num_threads(nproc)`, batch = 1, inférence sous
  `torch.inference_mode()`, estimation énergétique écrite dans `energie.json`
  (`Wh = Puissance_serveur(W) × temps(s)`, puissance configurable via
  `GEN3_CINE_WATTS`, défaut 45 W — un VPS 8 vCPU réaliste).

## 4. Intégration gen3 (chaîne existante respectée)

``app (app/api/media/cine) → API orchestrateur 24/7 (Redis Streams gen3ia:queue:video)
   → worker-video-cine.py sur le VPS 8 Go → pipeline local → artefact MP4 + energie.json
```

- `services/orchestrator-24h/worker_video_cine.py` : consommateur Redis Streams
  (mêmes conventions que `worker.py` : voie rapide, arrêt gracieux, retries,
  TTL) qui exécute le pipeline en sous-processus sur le VPS.
- `app/api/media/cine/route.ts` : route Next authentifiée (requireUser,
  rate-limit, quotas) qui valide le brief (zod, cap 90 s) et enfile le job.
- `scripts/vps-auto-deploy/preparer-video-cine-8go.sh` : installation idempotente
  du VPS 8 Go (dépendances, swap, prefetch des modèles HF, service systemd).
- `docs/bascule-vps-8go-video.md` : la bascule de serveur pas à pas.

## 5. Sizing VPS 8 Go (sans GPU)

| Poste | RAM | Disque |
|---|---|---|
| SD-Turbo fp32 (4 pas, 512 px) | ≈ 3,5 Go | ≈ 2,5 Go |
| MMS-TTS-fra | ≈ 0,5 Go | ≈ 0,15 Go |
| Wav2Lip (optionnel) | ≈ 1,5 Go | ≈ 0,5 Go |
| ffmpeg / OS / reste | ≈ 1 Go | — |
| **Total simultané (un modèle à la fois)** | **≤ 5 Go** | **≈ 3,2 Go** |

→ 8 Go de RAM suffisent AVEC swap 4 Go de sécurité ; le gouverneur interdit
tout second modèle pendant qu'un premier est chargé.

## 6. Validation « jamais simulé »

La suite de tests et la démo exécutent des inférences RÉELLES (téléchargement
effectif des modèles, images réellement générées, parole réellement synthétisée,
MP4 réellement rendu par ffmpeg). Le mode éco (tiny-SD) est le chemin de preuve
CI ; SD-Turbo est le chemin de production sur le VPS.
