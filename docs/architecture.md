# Architecture gen3ia — Audit (Cycle 1) + couche ADC

## 1. Audit de l'architecture existante (état au 2026-12-23)

### 1.1 Cartographie du repo (1224 lignes de pipeline, 3 kernels)

| Couche | Composants | État |
|---|---|---|
| Collecte statique | `collect_hf.py` (4 agents HF), `collect_kaggle.py` (3 agents Kaggle), `collect_web.py` (3 agents web), `collect_c1.py` + `collect_c1_chat.py` (collecte commerciale pyarrow) | Opérationnelle, 10 tours/agent |
| Construction corpus | `build_corpus.py`, `build_corpus_c1.py` (+ manifeste licences) | Opérationnelle : 16 081 docs, 42,5 Mo (~10,6 M tokens), 4 sources commercial-safe |
| Entraînement | `train_nano_gpt.py` (0,69M params, archivé), `sft_c1.py` (LoRA sur SmolLM2-135M-Instruct, Apache-2.0) | SFT CPU OK : ppl heldout 13,57 → 8,86 (−16,35 %) |
| Évaluation | `evaluate.py`, `sft_c1.py` (loss tenu-à-l'écart + sondes) | Minimale : pas de bench standard, pas d'évals sécurité |
| Infrastructure | datasets Kaggle privés (corpus-c1, bases bf16 v2), kernels GPU hors-ligne (`gen3ia-sft-c1`), adaptateur HF privé | Infrastructure validée (2×T4) ; kernel GPU en file d'attente côté Kaggle |
| **Inférence / moteur** | **AUCUNE** | **Le trou majeur** : aucun code pour interroger le modèle, aucune récupération, aucune donnée temps réel, aucune mémoire |

### 1.2 Verdict de l'audit

**Forces** : chaîne collecte→corpus→SFT→éval complète et traçable ; hygiène juridique (licences auditées API, manifeste) ; infrastructure GPU reproductible.

**Faiblesses bloquantes** :
1. La connaissance est **figée** dans les poids à la date d'entraînement (10,6 M tokens ≈ négligeable face aux 10¹¹+ des géants) ;
2. Aucune boucle **requête → données → réponse** : le modèle ne sait que ce qu'il a digéré ;
3. Aucune **mémoire persistante** : une requête n'enrichit pas les suivantes ;
4. Pas de moteur d'inférence du tout.

## 2. Couche ADC — Acquisition Dynamique de Connaissances (ajout d'architecture)

### 2.1 Principe

Compenser la petite échelle du modèle par la **fraîcheur et la spécialisation des données au moment de la requête** : quand un utilisateur interroge gen3, le système réunit ce que le modèle possède déjà (corpus entraîné + mémoire acquise), va chercher l'actualité du domaine sur le web, puis **explore les plateformes de jeux de données** (Hugging Face, Kaggle) pour rapatrier des données pertinentes du domaine — filtrées par licences commerciales — et les injecte au moteur interne pour résoudre la requête en temps réel.

### 2.2 Flux

```
requête utilisateur
        │
        ▼
[adc/intent.py]   analyse : langue, domaine (12 taxonomies fr/en), mots-clés,
                  intention (actualité / définition / comparaison / comment),
                  2 requêtes expansées
        │
        ├────────────► [adc/memory.py]     BM25 sur corpus entraîné (train.jsonl)
        │                                    + mémoire acquise (acquired.jsonl)
        │                                    + faits/règles (facts.jsonl)
        │
        ├────────────► [adc/websearch.py]  recherche web temps réel (adapter z-ai
        │                                    ou ddgs), 2 requêtes expansées
        │
        └────────────► [adc/datasetminer.py] exploration HF Hub (API datasets,
                          licences ALLOW only) + Kaggle (candidats, licence non
                          vérifiable → exclus par sûreté), échantillons de lignes
                          via datasets-server
        │
        ▼
[adc/integrator.py]  chunks normalisés, déduplication, scoring par mots-clés,
                     extraction de faits/règles (regex définitions + chiffres),
                     budget de contexte (~2 300 caractères),
                     PERSISTANCE : chunks + faits écrits dans data/memory/
        │
        ▼
[adc/engine.py]      moteur interne : SmolLM2-135M-Instruct + adaptateur LoRA
                     (local ou HF), template ChatML, connaissance injectée,
                     réponse avec citations [W1]/[D1]/[F1]
        │
        ▼
réponse + trace JSON (data/logs/adc_<ts>.json : sources, licences, scores, timings)
```

### 2.3 Boucle d'apprentissage interne

Chaque requête enrichit `data/memory/acquired.jsonl` (chunks indexés par BM25 au tour suivant) et `data/memory/facts.jsonl` (règles extraites) : **la requête suivante hérite des connaissances acquises par la précédente**. C'est le mécanisme qui « établit de nouvelles règles et compétences en interne » — sans réentraînement.

### 2.4 Hygiène juridique conservée

Le datasetminer n'injecte au moteur que des jeux **dont la licence est vérifiée dans la liste ALLOW** (apache-2.0, mit, cc-by, bsd, cc0…). Les candidats Kaggle à licence non vérifiable sont listés dans la trace mais **exclus du contexte** par défaut (sûreté commerciale).

### 2.5 Limites assumées (honnêteté)

- La qualité de génération reste celle d'un 135M : l'ADC apporte des **faits frais et sourcés**, pas des capacités de raisonnement de niveau géant.
- L'extraction de « règles » est heuristique (patterns définition/chiffre), pas un apprentissage symbolique formel.
- Le web scraping d'articles complets n'est pas fait (snippets seulement) — les jeux de données complets ne sont pas téléchargés en entier (échantillons de lignes), pour rester temps réel.
