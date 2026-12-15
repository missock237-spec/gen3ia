# Gen3ia — référence de capacités pour la commercialisation

Date de référence : 2026-12-15  
Branche source inspectée : `main`, `d35540d96234257a92ba39c18b692839f8434f56`  
Portée : inspection du code actif et des références distantes, pas audit d’une instance de production ni re-mesure de benchmarks.

## Résumé exécutif

Le dépôt contient un produit logiciel étendu et un runtime Gen3 local, mais le code ne justifie pas l’affirmation d’une IA de niveau « géant ». L’interface IA générique aboutit à un unique moteur `gen3-snn`; les pièces jointes images sont validées mais explicitement non interprétées par le moteur. La recherche web existe déjà via plusieurs moteurs et un pont vers les réponses, mais ce n’est ni une connaissance permanente garantie ni une recherche effectuée pour chaque message. Les composants image/audio/vidéo ne doivent pas être présentés comme équivalents à des modèles génératifs généraux sans tests indépendants adaptés.

Les documents de roadmap déjà présents déclarent par ailleurs un écart de benchmark très important (MMLU autour de 8 % vs une référence de grand modèle autour de 87 %). Cette valeur est rapportée ici comme affirmation du document projet, pas comme mesure reproduite dans cet audit.

## Références de code vérifiées

| Capacité | Chemin effectivement constaté | Statut de référence | Limite importante / prochain test |
|---|---|---|---|
| Texte | `lib/ai/router.ts` délègue à `getNeuralRuntime().engine`; `lib/neural/engine.ts` orchestre le moteur local | Implémenté dans le dépôt, mais qualité générale non établie par cette inspection | Benchmark de tâches indépendantes, français/anglais, factualité, raisonnement et suivi d’instructions; coûts et latences p50/p95 en production |
| Recherche web | `lib/tools/web/search.ts`, agrégateur `lib/recherche-web/moteurs/agregateur.ts`, pont `lib/neural/recherche-web-pont.ts` | Recherche multi-moteur et composition sourcée implémentées; résultat dépendant de la disponibilité des moteurs externes | Vérifier citations exactes, pertinence, fraîcheur, domaines hostiles, taux d’échec et comportement hors ligne; « constante » ne veut pas dire exécutée à chaque requête |
| Images entrantes | `lib/ai/models.ts` valide un type de pièce jointe; `lib/ai/router.ts` contrôle les pièces jointes | Validation de format présente; compréhension visuelle par le moteur IA non prise en charge dans le contrat actif | L’interface doit annoncer l’absence d’analyse vision tant qu’un moteur image n’est pas branché et évalué |
| Image/audio/vidéo générés | Moteurs médias décrits dans `docs/multimodal/gen3-multimodal.md` et services associés | Génération scénique locale décrite; état des poids, disponibilité et fidélité doivent être mesurés modalité par modalité | Mesures distinctes (fidélité, qualité, durée, formats), ressources et cas d’échec; ne pas confondre animation/storyboard et génération vidéo générale |
| Outils/agents | Registry `lib/tools/`, runtime agent, permissions et routes API | Nombreux systèmes présents dans le dépôt; présence du fichier seule ne prouve pas que chaque parcours est câblé | Graphe appels → route → runtime, matrice autorisations, tests par outil, budgets, approbation humaine, arrêt et reprise |
| Mémoire / apprentissage | Moteur neural, mémoire et modules d’apprentissage dans `lib/neural/` | Modules et tests présents; pas de validation de qualité durable ou de dérive menée dans cette référence | Split train/validation/test, provenance/licences, tests avant/après, rollback et protection des données utilisateur |
| Déploiement commercial | `docs/roadmap.md`, scripts et documentation exploitation | Infrastructure et contrôles de production décrits dans le dépôt | Vérifier état réel du déploiement, RGPD/CGU, billing, isolation tenant, SLO, restauration et réponse incident avant ouverture |

## Résultat de l’inventaire des branches

Le checkout était propre et shallow : uniquement `main` était locale, et `HEAD` était à `d35540d`. `git ls-remote --heads origin` a retourné 25 branches distantes. GitHub Compare a comparé chacune à `main` en lecture seule. Les colonnes « en avance », « en retard » et « fichiers » sont celles retournées par l’API à cette date; les comptes ne sont pas une preuve de compatibilité ni de sûreté.

| Branche | Commits en avance | En retard sur `main` | Fichiers touchés | Sujet d’après les commits | Triage initial |
|---|---:|---:|---:|---|---|
| `ameliorations/p0` | 5 | 357 | 10 | CGU, confidentialité, consentement signup | Revoir les parcours actuels et les tests; cherry-pick seulement une correction absente et validée |
| `arena/01a0d07d-gen3ia` | 4 | 1736 | 82 | Branche arena, commits éloignés | Ne pas fusionner; examiner les fichiers nécessaires seulement |
| `audit/generation-100-locale` | 9 | 357 | 162 | qualité texte, corpus, recherche, médias, sécurité | Candidate de référence pour changements atomiques; pas de merge de branche |
| `audit/p0-ameliorations` | 4 | 357 | 15 | conformité P0 / sécurité | Comparer avec `ameliorations/p0` et les protections déjà sur `main` |
| `dependabot/npm_and_yarn/eslint-10.16.0` | 1 | 347 | 2 | version ESLint | Vérifier la compatibilité du flat config avant adoption |
| `dependabot/npm_and_yarn/fast-xml-parser-5.12.1` | 1 | 357 | 1 | mise à jour XML | Tester la dépendance et son advisory; adoption atomique seulement |
| `dependabot/npm_and_yarn/opentelemetry/resources-3.1.1` | 1 | 357 | 2 | mise à jour OpenTelemetry | Vérifier l’alignement des paquets OTel et CI |
| `dependabot/npm_and_yarn/prod-minor-patch-9cd920f04a` | 1 | 338 | 2 | dépendances production groupées | Lire les versions/advisories; séparer si possible |
| `dependabot/npm_and_yarn/re2js-2.10.0` | 1 | 370 | 1 | mise à jour re2js | Vérifier usage et tests de regex/DoS |
| `dependabot/npm_and_yarn/services/sandbox/multi-9551d5d61c` | 1 | 1044 | 1 | dépendance du sandbox | Vérifier compatibilité runtime, sans merger le contexte ancien |
| `evolution/modules-gen3-12` | 1 | 399 | 6 | module Gen3 | Étudier les six fichiers, prouver appel actif avant reprise |
| `evolution/tests-robustesse-5` | 23 | 357 | 183 | robustesse et génération multimodale | Réutiliser les tests/correctifs isolés; reproduire les preuves annoncées |
| `evolution/webgpu-compute` | 2 | 996 | 8 | gestionnaire matériel WebGPU/CPU | Évaluer sur matériel réel; garder le repli CPU et ne rien activer sans gain mesuré |
| `feat/connexion-cognitive` | 23 | 996 | 202 | runtime, contrats, entraînement, auth et multimodalité | Très large et ancien; isoler tout changement d’auth, ne pas reprendre en bloc |
| `feat/entrainement-ia-voix-artefacts-20261123` | 3 | 996 | 42 | entraînement, voix et édition d’artefacts | Confronter aux permissions, coûts, données et implémentation courante |
| `feat/g-akae-autonomous-discovery` | 4 | 996 | 43 | découverte autonome, dépendances et expériences | Revue menace/budgets avant toute activation; comparer la mise à jour de dépendances |
| `feat/gen3ia-agent-connectors-settings-ads` | 28 | 1773 | 18 | vérification OAuth/connecteurs, paramètres et publicité | Les contrôles « vérifié » sont intéressants, mais vérifier l’auth actuelle et isoler toute partie ads |
| `fix/photoreal-euler-schedule` | 1 | 11 | 3 | correction de calendrier photoréaliste | Candidate proche; vérifier si intégrée et lancer tests de rendu ciblés |
| `fix/photoreal-prompt-fr` | 1 | 11 | 2 | prompts image FR | Candidate proche; inspecter prompt et tests de non-régression |
| `fix/photoreal-validation` | 1 | 9 | 6 | validation photoréaliste | Candidate proche; comparer au code actif, notamment formats/sorties |
| `missock237-spec-patch-1` | 1 | 1395 | 1 | patch localisé | Examiner le fichier et l’origine, branche très ancienne |
| `missock237-spec-patch-2` | 1 | 1392 | 1 | patch localisé | Examiner le fichier et l’origine, branche très ancienne |
| `missock237-spec-patch-3` | 1 | 1390 | 1 | patch localisé | Examiner le fichier et l’origine, branche très ancienne |
| `reconstruction-webdev-gen3` | 2 | 976 | 300 | reconstruction large, garanties réponse et corpus | Refuser le merge massif; considérer uniquement une correction petite et reproduite |
| `terminal-completion/fix-ci-experience` | 3 | 454 | 2 | expérience terminal/CI | Vérifier que ces fichiers appartiennent au produit actuel et tester le parcours |

Les résumés et fichiers listés sont des indices de triage extraits des commits, pas une revue ligne par ligne. Les branches ayant beaucoup de commits en retard ne sont pas des bases sûres pour un merge direct. Aucune branche n’a été fusionnée ou copiée.

Pour adopter un changement, récupérer le ref ciblé dans une worktree dédiée, comparer le diff avec le code courant, vérifier sécurité/secrets, reproduire le test associé puis cherry-pick uniquement le commit utile. L’état shallow ne permet pas de produire une merge-base locale complète ni d’exécuter tous les tests de ces branches.

## Décisions pour la suite

- Garder `gen3-snn` comme chemin local existant pendant l’audit; aucune intégration de fournisseur n’est activée implicitement. La compatibilité avec l’objectif de haute qualité doit être étudiée par adaptateur optionnel et décision produit, avec une politique explicite de confidentialité, budgets, consentement et repli.
- Utiliser la recherche web comme outil traçable; chaque affirmation temporelle devrait être reliée à des résultats visibles/vérifiables, ou clairement indiquer qu’elle n’a pas été vérifiée.
- Rendre les capacités disponibles, leurs limites et les modes de repli explicites à l’API/à l’interface; ne pas annoncer une capacité « multimodale » abstraite si une modalité n’est pas réellement comprise/générée. Correctif appliqué sur cette branche : le routeur rejette désormais `requiresVision` avant l’inférence, au lieu de transmettre silencieusement une demande d’analyse d’image au moteur qui ne la prend pas en charge.
- Avant entraînement, montée d’échelle ou activation WebGPU, établir un benchmark reproductible et un seuil de bénéfice, avec protection des données et arrêt/rollback.
- La phase actuelle n’a pas vérifié les secrets, les politiques de sécurité de toutes les routes, les performances de production, les benchmarks, l’état réel de disponibilité des services web, ni la conformité juridique. Ces points restent des bloqueurs de lancement commercial, pas des succès implicites.

## Vérification à lancer pour clôturer le Lot 0

1. Tests ciblés du pont de recherche et de l’outil web.
2. Typecheck/lint et suite CI sur le checkout de référence.
3. Évaluations de génération sur corpus versionné et jamais-vu; conserver scores et erreurs sans les extrapoler à d’autres domaines.
4. Revue des commits des branches présélectionnées sur une branche de travail dédiée, sans merge massif.
