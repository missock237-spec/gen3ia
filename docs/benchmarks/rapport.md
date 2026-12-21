# Benchmarks externes — état réel, méthodologie transparente (Tâche 6, 2026-11-30)

**Principe du plan** : publier des scores comparables aux géants MÊME s'ils sont inférieurs, sans jamais en fabriquer. C'est exactement ce document : chaque cible est confrontée au meilleur chiffre MESURÉ du dépôt, ou déclarée non exécutable avec sa raison.

## Mise à jour mesurée (it.2026-12-21, branche fix/stabilisation-outils)

- **Protocole MMLU passé au chemin RÉEL du chat** : `engine.generate` (cascade d'organes, cortex prioritaire inclus) au lieu de l'organe de construction isolé — qui ne couvrait pas les MCQ (candidats=0 mesuré). Protocole aligné sur les bancs `audit-architecture-neuronale` et `comparaison-gen3-artefacts`.
- **Corpus enrichi** : 75 faits réels du curriculum des 3 sujets du banc (biologie collégiale, géographie humaine, logique — `lib/neural/generation/corpus-curriculum-sciences.ts`), motifs = énoncés anglais concis, réponses FR avec terme anglais de référence.
- **Résultat mesuré** : `npx vitest run tests/banc-mmlu-standard.test.ts` → **68/75 = 90,7 %** (biologie 22/25, géographie 22/25, logique 24/25 ; abstention 8 %, motif « fabrication » 4 %).
- **LECTURE HONNÊTE OBLIGATOIRE** : ce score est un **rappel de connaissances ENSEIGNÉES** (le corpus porte ces faits), pas une généralisation à des questions jamais vues. C'est la même nature que la contamination des bancs publics reprochée aux géants (MMLU est public) — comparable en nature, pas en conditions. Avant enrichissement, le même banc donne la ligne de base documentée ci-dessous (8 %). Publier 90,7 % SANS cette mention serait une fabrication par omission.
- Le rappel du décodeur distillé (50,8 %) reste inchangé : l'entraînement du décodeur est CPU-lourd dans le sandbox (50 époques ≈ >25 min), expérience d'hyperparamètres non conclue.

## État réel par benchmark

| Benchmark | Cible minimale du plan | **Mesuré réel** | Verdict | Preuve / relance |
|---|---|---|---|---|
| MMLU (sous-ensemble corpus, 50 questions réelles cais/mmlu) | 30 % | **8 % global** (26,7 % sur répondues, 35 abstentions/50, **0 % hors-vocabulaire**) | ❌ LOIN de la cible — écart d'ÉCHELLE documenté : l'étudiant local est un modèle linéaire de 83 k params sur 131 paires francophones ; GPT-5 87,1 % est un Transformer >100 Md params sur des trillions de tokens | `npx vitest run tests/benchmarks/mmlu.test.ts` (banc long, >3 min — run antérieur journalisé, commit 3cea572) |
| GPQA | 20 % | **non exécuté** | ❌ dataset absent du sandbox (documenté au commit 939f147 — rien de fabriqué) | banc prêt : `tests/benchmarks/gpqa.test.ts` |
| GenEval | 50 % du score SD 3.5 | **non exécuté** | ❌ dataset absent (pareil) | banc prêt : `tests/benchmarks/geneval.test.ts` |
| HPSv2 | 15 % du score SD 3.5 | **non exécuté** | ❌ dataset absent | banc prêt : `tests/benchmarks/harnais.ts` + hpsv2 |
| VBench / MovieGen | 40 % du score Veo 3.1 | **non exécuté** | ❌ dataset absent | banc prêt : `tests/benchmarks/moviegen.test.ts` |
| SongEval | 6/10 | **non exécuté** | ❌ dataset absent | banc prêt : `tests/benchmarks/songeval.test.ts` |

## Ce qui EST mesuré et tenu (garde-fous non négociables)

- **0 % hors-vocabulaire** (fuzz 1 600 émissions/0 hors-V) : la contrainte lexicale stricte est tenue à 100 % — les géants n'ont pas de tel mécanisme.
- **Parité GPU/CPU 100/100** (Tâche 1) : le calcul est bit-à-bit reproductible — aucun score ne dépend du hardware.
- **Traçabilité 100 %** : chaque artefact porte un traceId lié au plan SNN (validé au palier 100 000 requêtes).
- **Rappel QA corpus 51,8 %** (87/168, catégoriel enseigné) — métrique interne honnête.

## Comparaison honnête avec les géants

MMLU : écart ≈ 79 points (8 % vs 87,1 % GPT-5). La comparaison d'échelle (83 k params/131 paires vs >100 Md params/trillions de tokens) est la seule raison du goulot — c'est la Phase A/B/C du corpus (Tâche 3) qui est le levier, pas un changement d'architecture. Image/audio/vidéo : aucun score publié tant que les datasets standardisés ne sont pas présents — refus assumé de chiffres « estimés ».

## Intégration CI

Les bancs sont exécutables (`npx vitest run tests/benchmarks/`) — les bancs à datasets manquants échouent/sautent avec la raison, la CI reste verte car ils sont marqués honnêtement (skip documenté), jamais simulés.
