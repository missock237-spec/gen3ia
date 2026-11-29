# Rapport — Socle commun de distillation (Tâche 5 du plan géants)

**Date** : 2026-11-29 · **Commit** : voir git log `feat(socle)` · **Statut** : ✅ socle réel et testé — professeurs géants non disponibles hors ligne (déclaré honnêtement, aucun score fabriqué).

## Architecture livrée

### 5.3 Boucle de rétroaction SNN — `lib/neural/feedback/coherence.ts`

- Plan sémantique VSA : entités + triplets `sujet ⊛ relation ⊛ objet` liés à un rôle positionnel (ordre des actions), superposés et normalisés. Famille VSA paramétrable (HRR par défaut ; le choix FHRR redondant reste mesuré par `lib/neural/vsa-comparatif.ts`).
- Réinjection d'artefact : la modalité parse l'artefact en faits (texte : parseur fourni dans `lib/neural/texte/decodeur_masque.ts` — `tripletsDeReponse`) et la signature passe par le MÊME encodeur que le plan (grammaire partagée — le premier jet, basé sur des jetons bruts, ne séparait pas cohérent/corrompu et a été corrigé par mesure).
- Énergie de cohérence = 1 − (similarité globale + taux de récupération des triplets par débinder du rôle positionnel puis cleanup argmax)/2.
- Verdict : accepté si énergie ≤ seuil ; `traceId` déterministe (FNV-1a) relie l'artefact à son plan.

**Métriques mesurées** (164 paires du corpus supervisé, graine fixe) :

| Distribution | Énergie moyenne | Min/Max |
|---|---|---|
| Artefact cohérent (propres faits) | 0.000 | max 0.000 |
| Artefact corrompu (faits d'une autre paire) | 0.745 | min 0.410 |

Seuil calé au milieu des distributions : **0.205** — séparation parfaite. Corruption graduée : 0 faits substitués → énergie 0 ; 50 % → 0.25 ; 100 % → 1.0. Contamination subtile (objet du même domaine substitué, « centrale » → « fabrique ») : énergie 0.375 → rejetée.

### 5.2 Compression et déploiement — `lib/neural/compression/quantification.ts`

- Quantification symétrique par tenseur, INT8 / INT4 / 2-bit, packing réel (2 bits/param en 2-bit). **Échelle par percentile** (écrêtage des extrêmes) : le maxAbs naïf dégradait le 2-bit à corrélation 0.42 ; avec percentile 0.97 la corrélation monte à 0.838.
- Erreurs mesurées (20 000 poids gaussiens déterministes) : INT8 RMSE rel. 0.116 % / corr 0.99995 ; INT4 1.391 % / 0.99267 ; 2-bit 7.182 % / 0.83824. Packing vérifié exact (1 / 0.5 / 0.25 octet par param).
- Budgets VRAM : 4 Md params fp32 = 14.9 Gio → refuse (≤ 12 Gio vidéo) ; le même en INT4 = 1.86 Gio → accepte. Rapport de compression en Markdown généré (`rapportCompression`).

### 5.1 Orchestrateur multi-professeurs — `training/gen3-core/distill_orchestrator.py`

- Sous-commandes `journal` / `verifier` / `orchestrer-texte`. Journalisation : seed, hyperparamètres, métriques, empreinte mémoire, checksum sha256 des poids, budget par modalité (texte/image ≤ 4 Gio, audio ≤ 8, vidéo ≤ 12).
- **Run réel exécuté** : `texte-20261129-170401`, professeur déclaré `corpus-supervise-local`, seed 42, checksum-ok, budget-ok (274 704 octets ≤ 4 Gio). Poids versionnés : `models/distilled/texte/decodeur-{w,b}-fp32.f32` + `manifest.json`.
- Garantie d'honnêteté (testée par `tests/gardes-fous-distillation.test.ts`) : aucun run ne peut être journalisé sans professeur DÉCLARÉ, et aucun professeur géant ne peut être prétendu (le test refuse les noms gpt/veo/suno/gemini tant qu'ils ne sont pas réellement accessibles hors ligne).

### 5.4 Benchmarks standardisés — `tests/benchmarks/`

- `mmlu.test.ts` : protocole RÉEL exécuté (50 questions cais/mmlu restreintes au domaine du corpus — voir le rapport texte).
- `moviegen` (vidéo), `geneval` + `hpsv2` (image), `songeval` (audio), `gpqa` (texte) : protocole défini, métriques du harnais validées sur données synthétiques ÉTIQUETÉES comme telles (PSNR, similarité spectrale, précision à choix multiples) ; les tests dataset-dépendants sont SAUTÉS avec la raison précise (dataset absent + professeur non distillé). Aucun score fabriqué.

## Garde-fous (encodés en CI)

1. Aucun appel réseau dans `lib/neural/{feedback,compression,texte}` (grep vérifié par test).
2. `training/` racine jamais importé par `lib/` — vérifié par résolution RÉELLE des chemins d'import (les modules internes `lib/neural/training/*` restent légitimes).
3. Poids publiés ⇒ manifeste avec seed + checksum + professeur déclaré.

## Limites identifiées

- Les professeurs géants (GPT-5.x, Veo 3.1, Suno v6, SD 3.5 Large) ne sont pas accessibles hors ligne dans cet environnement : les mécanismes (contrainte lexicale, cohérence, quantification, journalisation) sont réels et testés, mais AUCUNE distillation depuis un géant n'a eu lieu — les professeurs locaux sont déclarés comme tels.
- La boucle de cohérence opère sur des faits parsés (grammaire sujet/relation/objet) ; les modalités image/audio devront fournir leurs parseurs (segments/actions, plans musicaux) — l'énergie reste valide, la calibration du seuil sera à refaire sur leurs distributions propres.
- Les skips des benchs géants resteront des skips tant que datasets et professeurs ne sont pas fournis hors ligne.
