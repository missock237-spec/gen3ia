# gen3ia — plan de montée en échelle (analyse honnête)

## Ce que cette session a validé

Le pipeline complet **fonctionne de bout en bout** : collecte multi-agents
(10 agents × 10 tours sur web / Hugging Face / Kaggle), construction de corpus
dédupliqué, entraînement en 10 tours avec courbe de validation, évaluation
avant/après, déploiement de kernels GPU Kaggle. C'est la **chaîne
infrastructurale** ; à l'échelle nano (modèle ~3M paramètres, CPU) elle ne
produit pas un produit commercial — elle prouve que chaque maillon est réel.

## Écarts entre la démo nano et un modèle multimodal commercial

| Dimension | Démo nano (ce dépôt) | Niveau commercial (référence : Llama-3 / GPT-4o class) |
|---|---|---|
| Paramètres | ~3M | 8B–1T+ |
| Texte d'entraînement | ~20–40 Mo | 10–15 000 milliards de tokens |
| Paires image-texte | manifeste + captions Flickr8k | 1–2 milliards de paires (LAVIS, DataComp) |
| Audio | transcriptions minds14 | >1 million d'heures annotées |
| Calcul | 2 cœurs CPU (~1 h) | ~10²⁵ FLOPs, clusters de 10³–10⁴ GPU, mois de calcul |
| Alignement | aucune | SFT + RLHF/DPO sur des centaines de milliers de préférences humaines |
| Évaluation | perplexité char-level | MMLU, GPQA, HumanEval, IFEval, evals de sécurité à grande échelle |

## Trajectoire réaliste sur l'infrastructure Kaggle (quota GPU ~30 h/semaine)

Le pré-entraînement d'un modèle frontière est **hors de portée** de Kaggle.
La voie réaliste est le **fine-tuning de modèles ouverts multimodaux** :

1. **Stage 1 — texte** : fine-tuning (LoRA/QLoRA) d'un LLM ouvert 1–8B
   (Qwen2.5, Llama-3.2) sur le corpus SFT collecté (ultrachat, no_robots,
   DailyDialog + données web). Faisable sur T4 x2.
2. **Stage 2 — vision-langage** : LoRA sur Qwen2.5-VL-3B/7B ou Llama-3.2-Vision
   avec des paires image-caption (Flickr8k puis DataComp-small).
3. **Stage 3 — audio** : Whisper (ASR) + XTTS-v2 / Piper (TTS voix naturelle),
   entraînés ou adaptés sur des transcriptions + audio libres (Common Voice,
   LibriSpeech, minds14).
4. **Stage 4 — fusion + alignement** : adapter vision/audio au LLM (projecteurs
   entraînables), puis DPO sur des préférences.
5. **Stage 5 — évaluation continue** : chaque version passe un bench fixe
   (perplexité, VQA miniature, WER/CER, juges LLM) régression-détectée.

## Estimations de coût si l'on vise vraiment le niveau « géants »

- Pré-entraînement 8B multimodal de qualité : ~10³ GPU-jours A100/H100,
  soit environ 100 000–300 000 $ de location cloud (hors données, R&D).
- Données : la curation (nettoyage, déduplication, filtrage qualité, licence)
  représente souvent plus d'ingénierie que l'entraînement lui-même.
- Commercialisation : ajouter hébergement (latence, GPU serving), conformité
  (RGPD, AI Act), sécurité (red-teaming, jailbreaks), support.

## Décision recommandée

Ne pas pré-entraîner : **assembler**. Partir d'un modèle ouvert multimodal,
l'adapter aux données fraîchement collectées à chaque boucle (ce dépôt fournit
la boucle), et mesurer à chaque tour sur un bench fixe. C'est le seul chemin
où l'infrastructure Kaggle actuelle peut produire des gains visibles.

## Condition d arrêt (ordonnée utilisateur, 2026-12-24)

- Le cycle d entraînement continue et ne s arrête QUE lorsque gen3 atteint **15 milliards de paramètres**.
- Moyens ordonnés : déploiement complet de tous les agents IA + sites d entraînement open source pour obtenir des datasets en millions/milliards en une seule fois.
- Implémentation retenue (honnête) : base open source **Qwen2.5-14B-Instruct (14,77 Md ≈ 15 Md, Apache-2.0)** adoptée comme corps de gen3 + fine-tune QLoRA lancé sur GPU Kaggle (kernel loverose237). Le pré-entraînement from-scratch de 15 Md est hors de portée de la sandbox (2 CPU, 3 Go RAM) et du quota Kaggle gratuit : ~10^23-10^24 FLOPs nécessaires.
- Les agents collectent/cadrent le corpus (c3 : 58 643 records) ; le kernel Kaggle streame des millions de records côté serveur (smoltalk ~1,1 M) pendant le fine-tune.
