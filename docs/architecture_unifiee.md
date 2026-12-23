# GEN3-UNI — Audit n°2 : cartographie complète et fusion en une architecture unique

## 1. Cartographie des quatre architectures que gen3 possède (état au 2026-12-23)

| # | Architecture | Où elle vit physiquement | Composants clés |
|---|---|---|---|
| **A. gen3 produit** — l'agent hors-ligne | Machine de l'utilisateur (livrée en sessions antérieures) — **absente de ce sandbox** | Chaîne 7 étapes (lexique → recherche web → scraping → KB hybride SQLite FTS5 ~8 000 entrées sourcées → moteurs heuristiques déterministes : freemium, repas, énergie, netlinking, isl, rm/rbo → fusion scorée → audit_qualite.py), ModalityResolver, mode hors-ligne dégradé |
| **B. gen3 plateforme** — infra agent (config GRPO) | Machine de l'utilisateur — **absente de ce sandbox** | hooks `.zcode/hooks`, skills (`ledger_skills.json`), protocole `beta_codegen` (génération de code en sandbox), `POST_TRAITEMENT.md`, `meta_prompting.md` |
| **C. gen3ia** — chaîne d'entraînement | **Ce dépôt (physique)** | collecte 10 agents → corpus commercial c1 (16 081 docs, ~10,6 M tokens, manifeste licences) → SFT LoRA SmolLM2-135M-Instruct (ppl heldout 13,57 → 8,86, −16,35 %) → éval + sondes → infra Kaggle (datasets v2 bf16, kernels GPU hors-ligne) + HF privé + GitHub ; 360M en trajectoire |
| **D. ADC** — acquisition dynamique | **Ce dépôt (physique)** | `pipeline/adc/` : intent → BM25 mémoire dormante → web temps réel → mining datasets licenciés → intégration → moteur → persistance ; boucle mémoire **prouvée** (15 438 → 15 458 docs indexés), démo **18,4 s** bout-en-bout |

### 1.1 Verdict de l'audit n°2 : le problème structurel

Quatre architectures **parallèles et sans contrat entre elles**. gen3 produit (A) ignore que gen3ia (C/D) existe — il scrappe à la requête sans jamais profiter du corpus ni de la boucle mémoire. gen3ia (C/D) ignore que les moteurs heuristiques déterministes (A) existent — il répond donc avec un 135M ce qu'un moteur déterministe répondrait exactement. Redondances : **deux systèmes de recherche web** (A étape 2, D websearch), **deux bases de connaissances** (A SQLite FTS5, D acquired.jsonl), **deux audits qualité** (A audit_qualite.py, D rien au-delà du rendu). Aucun point d'entrée unique : impossible d'interroger « gen3 » sans savoir quelle architecture on appelle.

### 1.2 Faiblesses cumulées (à combler pendant la fusion) et points forts (à préserver)

**Faiblesses** : (1) qualité de synthèse du 135M (échos, dérives thématiques observées) ; (2) aucun contrôle de cohérence inter-sources (conflits non détectés) ; (3) pas de reranking/compression du contexte ; (4) évaluations non standard (aucun des deux audits n'a de bench) ; (5) recherche HF médiocre en français (contournée, pas résolue) ; (6) licences Kaggle invérifiables via API list ; (7) dispersion : 4 architectures, 2 comptables.

**Points forts** : chaîne d'entraînement reproductible + hygiène juridique (manifeste + ALLOW) ; boucle mémoire persistante ; fraîcheur temps réel web/datasets ; déterminisme des moteurs A (chiffres reproductibles) ; KB sourcée/datée ; mode hors-ligne ; audit qualité intégré côté A ; traçabilité JSON.

## 2. La fusion : GEN3-UNI, une seule architecture en 5 étages + 1 point d'entrée

```
                       ┌─────────────────────────────────────────────┐
 requête ──► ÉTAGE 0   │ ModalityResolver + mode (en ligne/hors-ligne)│  [A]
                       └─────────────────────────────────────────────┘
                              │
                       ┌──────▼──────────────────────────────────────┐
                       │ ÉTAGE 2 — KNOWLEDGEBUS (une seule interface) │
                       │  canal 4 temps réel   (web)          prio 4  │  [D]
                       │  canal 3 datasets licenciés          prio 3  │  [D]
                       │  canal 2 mémoire acquise + faits     prio 2/5│  [D]
                       │  canal 2 KB produit SQLite FTS5      prio 2  │  [A↔adaptateur]
                       │  canal 1 mémoire dormante (BM25 c1)  prio 1  │  [C+D]
                       │  → priorisation, dédup, détection de conflits,│
                       │    reranking par couverture, budget contexte │
                       └──────┬──────────────────────────────────────┘
                              │
                       ┌──────▼──────────────────────────────────────┐
                       │ ÉTAGE 1 — RAISONNEUR : SmolLM2+LoRA (ChatML) │  [C+D]
                       └──────┬──────────────────────────────────────┘
                              │
                       ┌──────▼──────────────────────────────────────┐
                       │ ÉTAGE 4 — QUALITÉ & SÉCURITÉ                 │
                       │  citations obligatoires, anti-dérive         │  [NOUVEAU]
                       │  conflits par fraîcheur/priorité             │  [NOUVEAU]
                       │  licences ALLOW + manifeste + garde-fous ADC │  [C+D]
                       │  audit_qualite produit (contrat plug-in)     │  [A]
                       │  verdict ok / repli honnête (sources listées)│
                       └──────┬──────────────────────────────────────┘
                              │
                       ┌──────▼──────────────────────────────────────┐
                       │ ÉTAGE 3 — SAVOIR-FAIRE : registre de moteurs │  [A]
                       │ heuristiques (plug-ins déterministes)        │
                       └──────┬──────────────────────────────────────┘
                              │
        ÉTAGE 5 — ORCHESTRATEUR UNIQUE `gen3_unifie.py` + config unique
                  + trace JSON unifiée + boucle mémoire (persistance) + evals
```

### 2.1 Garanties de non-régression (mêmes performances, mêmes capacités)

- **Aucune réécriture des composants existants** : GEN3-UNI *compose* les modules ADC (memory, websearch, datasetminer, integrator, engine) et lit les mêmes checkpoints → même ppl (8,86), même corpus, même boucle mémoire, même hygiène de licences.
- La latence est **re-mesurée après fusion** et comparée à la référence ADC (18,4 s) dans la démo.
- Le mode **hors-ligne** est préservé et étendu : canaux 3/4 coupés, tout le reste fonctionne (mémoire dormante + acquise + KB produit + raisonneur local).

### 2.2 Améliorations apportées par la fusion (faiblesses comblées)

1. **Anti-dérive + repli honnête** (quality.py) : si la réponse ne couvre pas le domaine ou ne cite rien, gen3 ne publie pas une synthèse douteuse — il rend la liste des sources trouvées. C'est le correctif direct des échos/dérives observés au 135M.
2. **Détection de conflits inter-sources** : chiffres divergents sur un même sujet → signalés dans la trace, la source la plus récente / prioritaire classée en premier.
3. **Reranking par couverture** : le contexte est trié par couverture des mots-clés (pas seulement par score brut) et compressé — moins de bruit pour le 135M.
4. **Suite d'évaluations unifiée** (eval_unifie.py) : latence, citations, couverture, verdict, delta mémoire — mesurés systématiquement.
5. **Adaptateur KB produit** (kb_adapter.py) : la KB SQLite FTS5 de l'architecture A se branche au canal 2 sans aucune modification du produit (contrat documenté, inactif tant que la base n'est pas fournie).
6. **Point d'entrée unique + config unique** : une seule commande interroge « gen3 », un seul fichier de configuration, une seule trace unifiée.

### 2.3 Contrats d'intégration pour ce qui vit sur votre machine (A et B)

- **KB produit** : fournir `db_path` dans `config_unifie.json` (table `connaissances`, colonnes `titre, contenu, source, date` — paramétrable). Le canal 2 s'enrichit automatiquement.
- **Moteurs heuristiques** : chaque moteur exposé dans `moteurs/` avec la signature `repondre(question, contexte) -> {"resultat", "sources", "confiance"}` devient un outil du registre (étage 3), appelable avant le raisonneur quand le domaine correspond.
- **audit_qualite** : branché en post-traitement via le même contrat plug-in.
- **Plateforme B** (hooks, skills, beta_codegen) : inchangée — elle pilote l'agent qui exécute GEN3-UNI ; aucune fusion nécessaire, elle est déjà « au-dessus ».

## 3. Limites assumées

La qualité de formulation reste celle du 135M tant que les checkpoints 360M+ ne sont pas entraînés (GPU en file) — la fusion améliore la **fiabilité** (repli honnête, sources, conflits) mais pas la capacité intrinsèque du raisonneur. Les moteurs heuristiques de A ne sont pas dans ce dépôt : le registre est livré avec son contrat, les plug-ins se branchent côté machine utilisateur sans régression.
