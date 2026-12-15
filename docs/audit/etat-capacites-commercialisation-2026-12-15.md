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

Le checkout était propre et shallow : uniquement `main` était locale, et `HEAD` était à `d35540d`. `git ls-remote --heads origin` a retourné 25 branches distantes. Une comparaison GitHub Compare en lecture seule a été faite pour chacune contre `main`; elle mesure seulement la relation de commits et le volume de fichiers modifiés, pas la qualité ni le statut des commits.

Branches recensées :

- `ameliorations/p0`
- `arena/01a0d07d-gen3ia`
- `audit/generation-100-locale`
- `audit/p0-ameliorations`
- `dependabot/npm_and_yarn/eslint-10.16.0`
- `dependabot/npm_and_yarn/fast-xml-parser-5.12.1`
- `dependabot/npm_and_yarn/opentelemetry/resources-3.1.1`
- `dependabot/npm_and_yarn/prod-minor-patch-9cd920f04a`
- `dependabot/npm_and_yarn/re2js-2.10.0`
- `dependabot/npm_and_yarn/services/sandbox/multi-9551d5d61c`
- `evolution/modules-gen3-12`
- `evolution/tests-robustesse-5`
- `evolution/webgpu-compute`
- `feat/connexion-cognitive`
- `feat/entrainement-ia-voix-artefacts-20261123`
- `feat/g-akae-autonomous-discovery`
- `feat/gen3ia-agent-connectors-settings-ads`
- `fix/photoreal-euler-schedule`
- `fix/photoreal-prompt-fr`
- `fix/photoreal-validation`
- `missock237-spec-patch-1`, `missock237-spec-patch-2`, `missock237-spec-patch-3`
- `reconstruction-webdev-gen3`
- `terminal-completion/fix-ci-experience`

Les comparaisons montrent des branches très divergentes : plusieurs branches `feat/*`, `evolution/*` et les reconstructions ont des écarts de plusieurs centaines à plus de mille commits derrière `main`; plusieurs correctifs Dependabot ne portent qu’un ou deux commits propres. Ces comptes ne sont pas une preuve de code compatible. Aucune branche n’a été fusionnée ou copiée.

Priorités de revue ultérieure :

1. `audit/generation-100-locale` : commits sur corpus, texte, recherche et médias, mais grand diff historique; reprendre les correctifs un par un, en excluant les changements contredits par le code courant.
2. `evolution/tests-robustesse-5` : beaucoup d’évolutions et de preuves prétendues; exécuter les tests ciblés et vérifier les métriques plutôt que réutiliser le résumé de commit.
3. `evolution/webgpu-compute` : comparer coûts et latence matériels réels au chemin CPU avant adoption.
4. `feat/connexion-cognitive`, `feat/g-akae-autonomous-discovery`, `feat/gen3ia-agent-connectors-settings-ads` : recouper l’orchestration et les connecteurs avec les systèmes déjà actifs.
5. `reconstruction-webdev-gen3` : branche très large/divergente, pas candidate à un merge global.
6. `ameliorations/p0` et `audit/p0-ameliorations` : vérifier conformité/consentement au regard de l’état actuel et de la revue légale.
7. Branches `fix/photoreal-*`, patchs `missock237-spec-*` et Dependabot : isoler chaque correction, vérifier qu’elle n’est pas déjà intégrée et tester ses effets.

Pour une décision de reprise, il faut récupérer le ref ciblé dans une worktree dédiée ou utiliser l’API Compare pour lire le diff, puis examiner commit, fichiers, tests et sécurité. Le shallow checkout ne permet pas d’affirmer ici une fusion-base historique complète ni d’exécuter la suite de ces branches.

## Décisions pour la suite

- Garder `gen3-snn` comme chemin local existant pendant l’audit; aucune intégration de fournisseur n’est activée implicitement. La compatibilité avec l’objectif de haute qualité doit être étudiée par adaptateur optionnel et décision produit, avec une politique explicite de confidentialité, budgets, consentement et repli.
- Utiliser la recherche web comme outil traçable; chaque affirmation temporelle devrait être reliée à des résultats visibles/vérifiables, ou clairement indiquer qu’elle n’a pas été vérifiée.
- Rendre les capacités disponibles, leurs limites et les modes de repli explicites à l’API/à l’interface; ne pas annoncer une capacité « multimodale » abstraite si une modalité n’est pas réellement comprise/générée.
- Avant entraînement, montée d’échelle ou activation WebGPU, établir un benchmark reproductible et un seuil de bénéfice, avec protection des données et arrêt/rollback.
- La phase actuelle n’a pas vérifié les secrets, les politiques de sécurité de toutes les routes, les performances de production, les benchmarks, l’état réel de disponibilité des services web, ni la conformité juridique. Ces points restent des bloqueurs de lancement commercial, pas des succès implicites.

## Vérification à lancer pour clôturer le Lot 0

1. Tests ciblés du pont de recherche et de l’outil web.
2. Typecheck/lint et suite CI sur le checkout de référence.
3. Évaluations de génération sur corpus versionné et jamais-vu; conserver scores et erreurs sans les extrapoler à d’autres domaines.
4. Revue des commits des branches présélectionnées sur une branche de travail dédiée, sans merge massif.
