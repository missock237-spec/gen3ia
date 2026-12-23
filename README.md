# gen3ia — pipeline d'entraînement multimodal

Projet d'assistant IA multimodal (texte / image / audio) entraîné par boucles de
collecte → entraînement → évaluation. Ce dépôt contient le code du pipeline :
collecte multi-agents, construction de corpus, entraînement, évaluation et
déploiement sur les GPU Kaggle.

## Étapes du pipeline

1. **Analyse des connaissances actuelles** — évaluation de la baseline
   (modèle non entraîné) et audit des écarts de compétences (texte, image, audio).
2. **Collecte de données** — 10 agents × 10 tours :
   - 3 agents **web** (recherche z-ai : snippets textuels),
   - 4 agents **Hugging Face** (wikitext, no_robots, ultrachat, minds14),
   - 3 agents **Kaggle** (dialogues, image+captions, transcriptions vocales).
3. **Entraînement** — `pipeline/train_nano_gpt.py` (validation CPU, 10 phases
   = 10 tours) et `kaggle/gen3ia-train-stage1/` (fine-tuning GPU sur Kaggle).
4. **Vérification** — `pipeline/evaluate.py` : perplexité avant/après, échantillons.
5. **Amélioration par tour** — courbe de validation enregistrée à chaque phase
   (`data/logs/train_curve.json`).

## Usage

```bash
python pipeline/collect_web.py      # agents web
python pipeline/collect_hf.py       # agents Hugging Face
python pipeline/collect_kaggle.py   # agents Kaggle
python pipeline/build_corpus.py     # fusion + stats
python pipeline/train_nano_gpt.py   # entraînement 10 tours
python pipeline/evaluate.py         # évaluation + échantillons
```

## Authentification

Les jetons Kaggle / HF / GitHub ne sont **jamais** stockés dans le dépôt :
ils sont passés par variables d'environnement (`KAGGLE_API_TOKEN`,
`HF_TOKEN`, `GH_TOKEN`).

## Portée honnête

La démo CPU locale (modèle « nano ») sert à valider le pipeline de bout en bout.
L'entraînement d'un modèle multimodal compétitif exige des GPU (kernels Kaggle
fournis ici) et des corpus bien plus grands — voir `docs/plan.md`.

## Architecture unifiée (GEN3-UNI)

Depuis l'audit n°2, les quatre architectures de gen3 (produit hors-ligne,
plateforme agent, chaîne d'entraînement gen3ia, acquisition dynamique ADC)
sont fusionnées en une seule — cartographie, garanties de non-régression et
contrats d'intégration dans `docs/architecture_unifiee.md`. Point d'entrée
unique :

```bash
python3 -m pipeline.unifie.orchestrator "votre requête"   # en ligne (web + datasets)
python3 -m pipeline.unifie.orchestrator "requête" --offline   # hors-ligne
python3 -m pipeline.unifie.orchestrator --eval                # suite d'évaluations
```

La KB produit (SQLite FTS5) et les moteurs heuristiques se branchent via
`pipeline/unifie/config_unifie.json` et le contrat plug-in documenté, sans
aucune réécriture du produit existant.
