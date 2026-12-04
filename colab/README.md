# 🧠 Entraînement gen3 à GRANDE ÉCHELLE sur GPU (Google Colab)

Ce dossier contient le **système d'entraînement GPU** de gen3ia — le renforcement
du pipeline CPU (`lib/neural/entrainement-datasets/`) vers des modèles convolutifs
réels entraînés sur GPU Google Colab (demande propriétaire 2026-12-04).

## Contenu

| Fichier | Rôle |
|---|---|
| `gen3-entrainement-colab.ipynb` | **Le notebook Colab complet** (28 cellules) : téléchargements HF + Kaggle (Secrets 🔑), ACTIVATION de l'entraînement, 4 entraînements supervisés, **VALIDATION FINALE** (quiz de rétention + générations testées par les modèles), export ONNX + bundle d'intégration |
| `README.md` | ce guide |

## Utilisation (une seule fois par session)

1. Ouvrir [colab.research.google.com](https://colab.research.google.com) → `Fichier → Importer le notebook` → choisir `gen3-entrainement-colab.ipynb`.
2. `Exécution → Modifier le type d'exécution → T4 GPU` (obligatoire).
3. Créer les 2 Secrets (icône 🔑) : `HF_TOKEN` et `KAGGLE_KEY` (voir Sécurité plus bas).
4. `Exécution → Tout exécuter` (~2 h 15 ; chaque partie se désactive
   via les drapeaux `DRAPEAUX = {"image": True, "audio": True, "video": True, "texte": True}`).
5. Le notebook télécharge automatiquement `gen3ia-modeles-colab.zip` contenant :
   `modeles/*.onnx + *-etiquettes.json` (objets CIFAR-100, scènes Intel, animaux Oxford-Pets,
   personnes FairFace, familles ESC-50, genres GTZAN, **langues FLEURS 18**, actions UCF101,
   **intention CLINC150**), `corpus-multilingue/*.jsonl` (18 langues), `sources.json`
   (URL vérifiables), `metriques.json`, **`validation-retention.json`** (quiz sur jamais vus),
   **`validation-generations.json`** (cohérence rendu gen3 ↔ modèles entraînés) et le LISEZMOI d'intégration.

## Intégration dans gen3ia

1. Dézipper dans le dépôt gen3ia : copier `modeles/*` dans
   `lib/neural/entrainement-datasets/modeles/` et `corpus-multilingue/` dans
   `lib/neural/generation/corpus-multilingue/`.
2. `npm install` (le dépôt déclare `onnxruntime-node`) — la reconnaissance
   `reconnaissance-onnx.ts` charge les ONNX automatiquement (**fail-soft** : sans
   modèle, les classifieurs CPU gen3 restent actifs).
3. La priorité est : **ONNX GPU (précis) → classifieur CPU gen3 (repli)** — les deux
   niveaux restent honnêtes dans les métadonnées de chaque œuvre.

## Ce que couvre chaque objectif du propriétaire

| Objectif | Modèle(s) | Honnêteté |
|---|---|---|
| 1 image (objets/animaux/personnes/scènes + reproduction/modification) | ResNet-18 ×4 | gen3 DISTINGUE avec des exactitudes mesurées ; la REPRODUCTION reste le moteur de rendu gen3 (calibré par ces modèles) |
| 2 audio (voix/sons/instruments/orchestration) | ESC-50 familles + GTZAN genres + FLEURS langues | reconnaissance réelle ; la synthèse de voix reste paramétrique (prosodie gen3) |
| 3 vidéo (scènes/animation/montage/synchro labiale) | UCF101 actions | reconnaissance d'actions réelles = calibrage storyboard ; la synchro labiale reste le moteur bouche gen3 (pas de Wav2Lip en session) |
| 4 texte (18 langues, intention, sources) | corpus 18 langues + CLINC150 DistilBERT ONNX | transcriptions et extraits RÉELS, sources.json vérifiable |

## Sécurité

Le notebook ne contient AUCUN token en clair (GitHub push-protection le bloquerait).
Crée 2 **Secrets Colab** (icône 🔑) : `HF_TOKEN` (token `hf_…`) et `KAGGLE_KEY`
(token `KGAT_…`) — ou laisse les prompts les saisir à l'exécution. Les tokens déjà
partagés en clair par le passé (chat, fichiers) sont compromis : **les révoquer**
(HF → Access tokens, Kaggle → Expire token, GitHub → Developer settings).
