# frameworks-gen3 — entraînement de gen3 piloté par 4 frameworks open source

Ce module exécute des recettes d'entraînement **réelles et officielles** issues
de quatre projets open source d'entraînement IA, appliquées au cerveau gen3
(SNN 140 neurones, couche des 18 domaines, pools 100..135) :

| Projet | Ce qui est réellement utilisé | Artefact de recette |
|---|---|---|
| **Axolotl** (axolotl-ai-cloud/axolotl) | Schéma YAML officiel (`src/axolotl/utils/schemas/`), format Alpaca (`prompt_tokenizers.py`), hyperparamètres cosine + warmup 10 %, batch effectif 8, 4 époques | `recipes/axolotl-recipe.yml` |
| **AutoTrain Advanced** (huggingface/autotrain-advanced) | Schéma `LLMTrainingParams` (`trainers/clm/params.py`), colonne `messages` chatml, scheduler linear + warmup 0.1, batch effectif 8, 2 époques, seed 42 | `recipes/autotrain-config.yml` |
| **DeepSpeed** (deepspeedai/DeepSpeed) | **Moteur exécuté réellement** (`DS_ACCELERATOR=cpu`, ZeRO stage 1, AdamW `torch_adam`, scheduler WarmupLR) sur le jumeau torch de la couche domaines | `recipes/ds_config.json` |
| **NeMo Speech** (NVIDIA-NeMo/Speech) | Schéma de manifest ASR officiel (`audio_filepath/text/duration/lang`), filtres min/max_duration, bucketing `synced_randomized`, annealing Noam (warmup 200 pas), clip 0.3/échantillon | `recipes/nemo-audio-recipe.yml` |

## Pipeline

```bash
python3 training/frameworks-gen3/preparer.py     # corpus unifié + split partagé + formats frameworks
npx tsx scripts/pretrain-frameworks.ts          # 4 runs SNN (référence + 3 recettes)
DS_ACCELERATOR=cpu python3 training/frameworks-gen3/run_deepspeed.py   # moteur DeepSpeed réel (ZeRO-1 CPU)
python3 training/frameworks-gen3/evaluer.py     # comparaison consolidée (4 dimensions)
```

## Corpus et split

- 18 domaines gen3 : échantillons commis (`training/gen3-domain-datasets/data/echantillons/`,
  licence CC-BY-4.0-synthetic-gen3ia) + datasets v4 locaux (`datasets/`) via un
  mapping **explicite et non ambigu** (images→generation_images, voice→son,
  music→clips_musicaux, code→developpement_web, writing→redaction_documents,
  security→cybersecurite, multimodal→multimodal, video→video), cap 400/domaine
  (miroir du trainer).
- Ancres de domaine : tokens signatures rares inter-domaines + mots-clés,
  cap 6 tokens/échantillon (miroir `texteEntrainement`).
- **Split partagé** : seed 2024, 15 % test, un seul split pour les 5 runs —
  comparaison apples-to-apples (3 656 train / 645 test).

## Résultats mesurés (2026-12-08, test split partagé)

| Run | Précision AVANT | APRÈS | Δ (pts) | Multimodal* | Généralisation (datasets v4)* |
|---|---|---|---|---|---|
| référence-miroir (boost constant, punition immédiate) | 0.0713 | 0.0915 | +2.02 | 0.258 | 0.0955 |
| axolotl (cosine) | 0.0713 | 0.0915 | +2.02 | 0.258 | 0.0955 |
| autotrain (linear) | 0.0713 | 0.0915 | +2.02 | 0.258 | 0.0955 |
| nemo (Noam + clip) | 0.0713 | 0.0915 | +2.02 | 0.258 | 0.0955 |
| **deepspeed (jumeau torch ZeRO-1)** | **0.0822** | **0.7457** | **+66.35** | — | — |

\* accuracy moyenne sur les domaines correspondants (routeur, pas générateur).

## Deux découvertes honnêtes (mesurées, pas supposées)

1. **Les recettes ne différencient pas la couche SNN** : les 4 runs SNN
   convergent vers le même état final (mêmes 1 497 synapses, même accuracy).
   Cause mesurée (`scripts/debug-plasticite.ts`) : la plasticité renforce vers
   le **cap 1.0** — une fois saturé, le schedule (cosine/linear/Noam, boost,
   batching) n'a plus aucun effet sur la dynamique. La couche SNN n'est pas
   sensible à la forme du LR tant que le cap et la punition compétitive ×0.95
   restent inchangés.
2. **L'information existe dans l'encodage** : sur le MÊME encodage FNV-1a
   (38 zones), le MÊME corpus et le MÊME split, un classifieur torch entraîné
   par descente de gradient réelle atteint **74.6 %** contre **9.15 %** pour la
   plasticité SNN. Le goulot d'apprentissage de gen3 est le **substrat**
   (plasticité binaire à cap), pas les données ni l'encodage.

## Intégration au cerveau (règle GMAL respectée)

- `assets/neural-pretrained/brain-frameworks-{run}-v1.json` : synapses finales
  de la couche domaine par run (format `brain-domaines-v1.json`).
- `assets/neural-pretrained/connaissances-deepspeed-v1.json` : couche de
  **connaissances** (432 affinités token→domaine avec confiance softmax et
  provenance) — PAS des poids : l'interdiction de copie de poids entre
  architectures est respectée.
- La production charge toujours `brain-domaines-v1.json` ; les artefacts
  frameworks sont des variantes committées pour comparaison et reprise.
- Limites honnêtes : aucun fichier audio dans le sandbox → le run NeMo est un
  entraînement de la couche audio via le manifest **texte** (durées énoncées,
  87 lignes retenues / 400 candidates) ; l'ASR acoustique NeMo reste à faire
  sur des WAV réels. Le « raisonnement » mesuré est un proxy de routage.
