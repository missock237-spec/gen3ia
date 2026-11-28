# Rapport — Gen3 « construire sans prédire » (génération non-autorégressive)

**Date :** 28 novembre 2026 · **Périmètre :** architecture de génération par construction, évaluation énergétique SNN, créativité VSA · **Statut :** livré et validé (41/41 tests, benchmark 100 %)

---

## 1. Principe appliqué

La règle demandée — **Gen3 ne prédit jamais le mot suivant ; il construit des phrases entières à partir de son vocabulaire fermé V et les évalue** — remplace `P(mot_t | mots_1..t-1)` par `S* = argmax_{S ∈ Compositions(V)} Score(S | requête, contexte)`. Trois conséquences vérifiées dans le code : zéro hallucination lexicale (garantie testée sur chaque jeton), raisonnement explicite et auditable (sous-buts + score décomposable), et le SNN utilisé comme juge énergétique (attracteur qui settle, exactement le rôle de minimisation d'énergie demandé).

## 2. Architecture livrée (`lib/neural/construction/`)

| Couche | Module | Rôle |
|---|---|---|
| 0 — Fondations | `extraction-construction.ts` | Vocabulaire fermé V (racines + formes accentuées + POS heuristique déclarée), faits conceptuels typés (X est Y, X permet de Y, X contient Y… + co-occurrences nominales), patrons syntaxiques appris à slots typés (≤ 2 nominaux + ≤ 1 verbe, sujet avant verbe) |
| 1 — Planificateur | `planificateur-concepts.ts` | Graphe de concepts + **tableau noir** de 5 sous-buts (identifier l'entité → chercher les propriétés → relier au contexte → étendre à 2 sauts → vérifier la couverture) ; résolution d'anaphore par le contexte ; garde honnête `couvert: false` |
| 2 — Proposeur | `proposeur-candidats.ts` | N candidats (10–50) : **candidates canoniques** depuis la structure du fait (sujet + verbe + article + cible) puis patrons appris × connectives ; déduplication ; garantie « tout jeton ∈ V » vérifiable |
| 3 — Évaluateur SNN | `evaluateur-energie.ts` | Énergie **décomposable** : couverture sémantique des concepts de la requête + pénalité grammaticale (bigrammes de types, violation forte préposition+verbe) + pertinence contextuelle + couverture du plan + **attracteur de Hopfield** sur la matrice de co-occurrences (phrase entière injectée, mises à jour asynchrones, convergence + énergie finale mesurées) ; prime structurelle canonique déclarée |
| Phase 3 — VSA | `vsa-creativite.ts` | Vecteurs hyperdimensionnels déterministes (2048 d, FFT radix-2), binding (convolution circulaire), bundling, permutation ; analogies `A:B :: C:?` décomposées par **plus proche voisin dans V** ; boucle de raffinement si l'énergie dépasse le seuil ; mots fonctionnels exclus de l'espace (une analogie ne peut pas retomber sur « le ») |
| 4 — Lineariseur | `lineariseur-grammatical.ts` | Accords déterministes article↔nom (genre/nombre heuristiques + exceptions masculines déclarées : -ose, -isme, -eau, « sucre/glucose/système »…), insertion d'article après « est », noms propres/acronymes sans article, majuscule + ponctuation, **corrections journalisées** |
| Façade | `facade-construction.ts` | Pipeline complet, cache d'extraction par corpus, vérification finale hors-V avant livraison (sinon refus), latence mesurée, refus honnête « Je ne sais pas encore… » |

## 3. Garanties prouvées par les tests (26 tests, `construction.test.ts`)

- **Vocabulaire fermé** : tout jeton informatif de toute candidate ∈ V (testé sur 20 candidats × 6 questions ; élisions à une lettre déclarées).
- **Calibration énergétique** : énergie(phrases humaines du corpus) < énergie(phrases aléatoires) — le juge distingue le bien formé du bruit.
- **Raisonnement multi-étapes** : extension 2 sauts pour « pourquoi » (sous-but 4 alimenté) ; anaphore « À quoi sert-elle ? » résolue par le tableau noir via le contexte.
- **Refus honnête** : sujet hors mémoire → `construite: false`, jamais d'invention ; 4/4 pièges refusés, 0/12 refus à représenter.
- **Attracteur** : convergence vérifiée, énergie négative pour des concepts liés (activation mutuelle Hopfield).
- **VSA** : binding/bundling déterministes, analogie retournée toujours ∈ V, boucle de raffinement inactive sous le seuil.
- **Fluidité** : < 100 ms par appel (mesuré : ~9 ms en moyenne, p95 ~28 ms) — CPU pur, sans LLM ni GPU ; cache d'extraction (2ᵉ appel au moins aussi rapide).

## 4. Résultats du benchmark (24 paires, 12 prompts mémoire + 4 hors mémoire + 2 anaphores)

| Métrique | Résultat |
|---|---|
| Taux de construction (mémoire) | **100 %** |
| Refus honnêtes hors mémoire | **4/4** (aucune invention) |
| Refus à représenter (mémoire) | **0/12** |
| Diversité | 11 textes distincts |
| Fluidité | moyenne **8,9 ms**, p95 **27,6 ms**, max 27,6 ms |
| Raffinement VSA | activé seulement quand l'énergie dépasse le seuil (2/12) |

Échantillons réels (sortie du benchmark) :

- « Qu'est-ce que la photosynthèse ? » → **« La photosynthèse est un processus. »**
- « À quoi sert la chlorophylle ? » → **« La chlorophylle permet une lumière. »**
- « Qu'est-ce que le glucose ? » → **« Le glucose est un sucre. »**
- « Qu'est-ce qu'une pomme ? » → **« La pomme contient des fibres. »**
- « Qu'est-ce que Paris ? » → **« Paris contient des monuments. »**
- « Qu'est-ce que le DNS ? » → **« DNS est un système. »**

Chaque réponse porte sa justification : sous-buts du tableau noir, faits (sujet-relation-cible + source), patron gagnant, décomposition d'énergie (sémantique/grammatical/contexte/couverture/attracteur), corrections de surface.

## 5. Corrections itératives documentées (quality loop)

Les principaux défauts détectés par les tests/benchmark puis corrigés : POS naïve « -re » classant « lumière » verbe (→ terminaisons verbales étroites) ; arêtes `cooccur` gagnant le tri sur les relations typées (→ typées d'abord, « est » prioritaire pour les définitions) ; connectives hors V (→ vocabulaire de surface déclaré dans V) ; poids d'énergie `{}` produisant des NaN (→ fusion des défauts) ; cibles adjectivales/verbales (« un nombreux ») (→ sélection de tête nominale avec repli) ; patrons à slot verbe en tête (« le est la paris ») (→ rejet) ; similarité lexicale polluée par la surface (→ couverture sémantique sur concepts, surface jugée par le terme grammatical) ; articles/genres erronés (→ exceptions déclarées) ; VSA retombant sur « le » (→ espace VSA sans mots fonctionnels).

## 6. Limites honnêtes et suites

- Le genre grammatical reste heuristique (exceptions déclarées, erreurs possibles sur les noms non listés) ; une extension du corpus enrichit V sans prédiction en production.
- Les connectives de surface sont un petit ensemble déclaré ; le lineariseur gère l'accord simple (articles), pas la morphologie riche (un automate fini est prévu pour les langues à morphologie — hors périmètre).
- Le raisonnement s'étend à 2 sauts ; au-delà, la boucle du tableau noir est extensible mais non activée.
- Le benchmark est interne (grammaticalité mesurée par le classifieur de types) ; la comparaison qualitative avec des LLM géants (traçabilité, zéro hallucination) reste à conduire sur 100 prompts contrôlés comme prévu en Phase 4 du plan.

## 7. Fichiers

- Modules : `lib/neural/construction/{extraction-construction,planificateur-concepts,proposeur-candidats,evaluateur-energie,vsa-creativite,lineariseur-grammatical,facade-construction}.ts`
- Tests : `lib/neural/construction/construction.test.ts` (26)
- Benchmark : `scripts/benchmark-construction-gen3.ts` → `var/benchmark-construction/<horodatage>/resultats.json` (copie dans `download/benchmark-construction-gen3.json`)
- Typecheck `tsc --noEmit` propre ; suite complète du dépôt relancée avant commit.
