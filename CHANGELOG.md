# Changelog

## 2026-12-04 — Entraînement gen3 à GRANDE ÉCHELLE sur GPU (système Colab) + pont ONNX

- **Système Colab** : nouveau `colab/gen3-entrainement-colab.ipynb` (23 cellules, T4 GPU, ~2,5 h, drapeaux par partie) — téléchargements Hugging Face + Kaggle (tokens via Secrets Colab 🔑 ou prompt, JAMAIS en clair — push-protection GitHub), 4 entraînements supervisés réels : IMAGE (CIFAR-100 objets, Intel scènes, Oxford-IIIT-Pet animaux, FairFace personnes — ResNet-18 transfert), AUDIO (ESC-50 familles, GTZAN genres, **FLEURS 18 langues** — CNN mel-spectrogrammes), VIDÉO (UCF101 actions, late fusion 16 trames), TEXTE (corpus multilingue 18 langues FLEURS+Wikipédia avec `sources.json` vérifiable + **classifier d'intention CLINC150** DistilBERT multilingue) ; métriques honnêtes sur données jamais vues, export ONNX + étiquettes + bundle `gen3ia-modeles-colab.zip` téléchargé automatiquement ; guide `colab/README.md`.
- **Pont ONNX en production** : nouveau `lib/neural/entrainement-datasets/reconnaissance-onnx.ts` — charge les modèles GPU Colab via `onnxruntime-node` (dépendance ajoutée) avec le MÊME prétraitement qu'au training (ImageNet 224, mel 128×128 TS pur sur FFT, 16 trames ffmpeg) ; **fail-soft de bout en bout** (paquet/modèle absent → null, classifieurs CPU gen3 restent actifs) ; `reconnaissance.ts` passe PRIORITÉ ONNX puis repli CPU, bonus `langue` (FLEURS) dans la reconnaissance audio ; validé en intégration RÉELLE par modèle fantôme ONNX (`scripts/modele_onnx_fantome.py`, IR 13 — test gated `GEN3_TEST_ONNX_FANTOME=1`) + 4 gardes fail-soft.
- **Note compatibilité** : onnxruntime-node 1.31 accepte IR ≤ 13 — le modèle fantôme est généré en `ir_version=13` ; les exports `torch.onnx` du notebook Colab utilisent des IR compatibles.

## 2026-12-03 — Capacités innovatrices multimodales + durcissement sécurité

- **Photoréalisme** : nouveau moteur `lib/neural/generation/rendu-photorealiste.ts` — calques de réalisme photographique (atmosphère motivée par scène, lumière volumétrique, bokeh d'ouverture, ombres douces, film grain, vignette, aberration chromatique, tone mapping) injectés automatiquement quand la demande est réaliste ; jamais bloquant, déterministe, 12 tests.
- **Voix adaptative** : nouveau `lib/multimodal/voix-adaptative.ts` — détection FR/EN pondérée (remplace la détection naïve), registre de voix par thème/registre, voix STABLE par personnage (cohérence inter-scènes), transcription segmentée datée + export `.transcription.txt`, 12 tests.
- **Lip-sync morphologique** : nouveau `lib/video/lipsync.ts` — comble le manque documenté dans voice-sync.ts (« présence/pouls, pas lip-sync ») : visèmes FR/EN (digraphes gérés), timeline normalisée à la durée réelle, sorties SMIL (`keyTimes`/`values`) + expression FFmpeg, indication de scène avec locuteur, 12 tests.
- **Sous-agents généraux** : nouveau `lib/agents/sous-agents/factory.ts` — décomposition déterministe de missions longues en tâches dépendantes (analyse → générations parallèles → transcription → assemblage → qc), exécution en vagues à concurrence bornée, cascades honnêtes, budget temps, journalisation sommaire, aucune écriture Firestore, 11 tests.
- **Sécurité (correctif massif)** : clé API Firebase web + mots de passe E2E fixes retirés de 38 fichiers (`scripts/*` e2e/prod, sondes Python) → variables d'environnement `GEN3IA_E2E_FIREBASE_API_KEY` / `GEN3IA_E2E_PASSWORD` (les tests émulateur gardent un mot de passe LOCAL distinct). La clé restant présente dans l'HISTORIQUE git et l'allowlist `.gitleaks.toml`, sa ROTATION côté console Firebase reste requise.
- **Hygiène** : `.env.example` — 2 lignes de commentaires corrompues réparées (NOTION, NEXT_PUBLIC_APP_URL).


## 2026-11-29 — Programme 10 axes (viser 9,5/10 par preuve mesurée)

- **Raisonnement** : raisonneur déductif (4 règles, chaînes auditées), prime de déduction ×0.85, H-R1 validée — 100 % ± 0 (n=5).
- **Génération** : discours par type de question, garde anti-doublon de connective, banc qualité à 6 critères objectifs (H-G1 ≥ 90 %, diversité 100 %).
- **Énergie** : évaluation adaptative à deux vagues + sortie anticipée comptée (21,4 % d'évaluations évitées), banc à parité de tâche — Gen3 86 % à 75 mult-adds (×3 moins que kNN dense, ×37 moins que MLP dense).
- **Apprentissage** : consolidation par rappel espacé + banc courbe/interférence/récupération (H-A1 : 0→50→100 %, renforcement +0.15).
- **Multimodalité** : preuve croisée image+audio+discours liés par la même analyse de scène (H-M1).
- **Mémoire** : preuve des 3 étages — fenêtre FIFO, anaphore par contexte avec HÉRITAGE DE RÉFÉRENT, ondes SNOU (H-MÉM1).
- **Architecture neuronale** : audit mesuré — convergence RPIA 87,5 % (7/8), résonances réelles par tour, métabolisme (H-N1).
- **Originalité** : 5 ADRs documentés (`docs/architecture/decisions-architecture.md`) + reçu cérébral auditable (7 sections, zéro champ inventé).
- **Industrialisation** : autodiagnostic de santé CI-ready (21/21), protocole scientifique reproductible (`experiences/protocole.md`), statistiques partagées (moyenne ± σ, IC95).
- **Bugs réels corrigés pendant la validation** : vérificateurs sensibles aux accents (faux échecs), anaphore accrochant le verbe de commande (« Décris… »), référent non hérité dans l'énergie évaluée, MLP de référence non semé (non reproductible), `theme` requis par `apprendre`.
