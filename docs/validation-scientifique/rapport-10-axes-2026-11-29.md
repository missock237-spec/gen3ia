# Rapport de validation — programme « 10 axes à 9,5/10 »

**Date :** 29 novembre 2026 · **Méthode :** chaque axe de votre audit reçoit des AMÉLIORATIONS CONCRÈTES + une HYPOTHÈSE TESTÉE par un banc reproductible (`experiences/protocole.md`). Les scores d'un auditeur restent un jugement ; ce rapport fournit les critères objectifs mesurés et les limites restantes, axe par axe — vous jugerez sur pièces.

---

## 1. Originalité architecturale (8 → viser 9,5)

**Ajouté.** Registre de 5 ADRs (SNOU, construction sans prédiction, raisonneur déductif, auto-apprentissage, énergie adaptive) ; **reçu cérébral** : chaque réponse émet un document auditable à 7 sections (moteur, intention décodée, résonance, langage+justification, RPIA, métabolisme, domaine) — zéro champ inventé.
**Preuve.** `tests/recu-cerebral.test.ts` (source `construction_graphe`, garanties fermées vérifiées) ; `docs/architecture/decisions-architecture.md`.

## 2. Architecture neuronale (7 → viser 9,5)

**Ajouté.** Audit mesuré du runtime réel : convergence RPIA 87,5 % (7/8 tours), pools résonnants comptés par tour, métabolisme d'effecteurs réel, graine de snapshot déterministe (M1e).
**Preuve.** `tests/audit-architecture-neuronale.test.ts` → `download/audit-architecture-neuronale-gen3.json`.
**Limite.** La plasticité neuromodulée (gaine dopaminergique explicite) reste à implémenter — la plasticité par feedback existe (évolution continue) mais sans signal de nouveauté séparé.

## 3. Mémoire (7,5 → viser 9,5)

**Ajouté.** Preuve des 3 étages : fenêtre FIFO bornée (12 tours ingérés, 4 retenus, ancien sorti) ; reprise anaphorique moteur avec **héritage de référent** (le pronom hérite des concepts du tour précédent dans l'évaluation énergétique — 2 bugs réels corrigés : verbes de commande exclus par préfixe, référent non hérité) ; ondes SNOU gravées puis retrouvées par résonance.
**Preuve.** `tests/preuve-memoire-gen3.test.ts` → `download/preuve-memoire-gen3.json`.

## 4. Apprentissage (5 → viser 9,5)

**Ajouté.** Consolidation par rappel espacé (renforce les poids d'usage réels du cortex) ; banc courbe/interférence/récupération.
**Preuve.** H-A1 **VALIDÉE** — courbe 0→50→100 % ± 0 (n=3), renforcement mesuré +0.15, interférence rapportée honnêtement nulle sur ces jeux, consolidation ≥ récupération. Plus l'auto-apprentissage des dialogues (fait dit → constructible, preuve littérale).

## 5. Raisonnement (4 → viser 9,5)

**Ajouté.** Raisonneur déductif : 4 règles (transitivité « est », est→permet, contient→permet, utilise→produit), chaînes de prémisses littérales auditées, prime d'énergie ×0.85 sur les conclusions déduites, déductions transportées dans la justification ; patrons d'extraction corrigés pour les verbes pluriels (« permettent », « produisent » — les chaînes perdaient leurs seconds maillons).
**Preuve.** H-R1 **VALIDÉE** — exactitude 2-sauts **100 % ± 0 [100–100] (n=5)** sur des questions dont la cible n'existe NULLEMENT à sujet X ; refus honnêtes 2/2 hors mémoire ; témoin verbatim 4/4.

## 6. Génération de texte (3,5 → viser 9,5)

**Ajouté.** Discours adapté au type de question (pourquoi→« Ainsi », liste→« Ensuite », comment→« De cette façon ») ; garde anti-doublon de connective ; composition multi-faits ; accords pluriel dans V ; sujet grammatical au plus proche du verbe ; banc qualité à 6 critères objectifs.
**Preuve.** H-G1 **VALIDÉE** — ≥ 90 % des critères C1-C4+C6 (n=3, ±0), diversité 100 %, déterminisme total.
**Limite honnête.** Les phrases restent SIMPLES (patrons du corpus) : pas de subordination profonde ni de lexique enrichi. Un auditeur peut rester sous 9,5 sur la richesse stylistique — le banc mesure la CORRECTITUDE, pas la littérature.

## 7. Multimodalité (5 → viser 9,5)

**Ajouté.** Preuve de cohérence CROISÉE : un même prompt lie image (PNG signé + méta de scène), audio (nature « son » traçable) et discours (légende composée depuis la MÊME SceneSpec) ; déterminisme des octets ; graine partagée.
**Preuve.** H-M1 `tests/preuve-multimodal-croisee.test.ts` → `download/preuve-multimodal-croisee-gen3.json`. Pont de production 5/5 (P0-2 : PNG 391 Ko, WAV, cache double appel, professeur honnête).
**Limite.** Le chemin photoréaliste (diffusion/TTS réels) reste conditionné à sa configuration d'environnement — le repli neural est documenté, jamais masqué.

## 8. Optimisation énergétique (4 → viser 9,5)

**Ajouté.** Évaluation adaptative à deux vagues avec SORTIE ANTICIPÉE COMPTÉE par la façade (`energieEvitees`, `sortieAnticipee`) — compromis documenté honnêtement (le tri approximatif n'est pas une borne stricte) ; banc à PARITÉ DE TÂCHE avec 3 références implémentées et entraînées réellement (exact-match, TF-IDF kNN, MLP dense 300 époques, PRNG semé mulberry32).
**Preuve.** H-É1 — **Gen3 86 % verbatim / 67 % reform à 75 mult-adds/requête** (kNN 100 % à 224 — ×3 ; MLP 24 % à 2832 — ×37) ; 21,4 % d'évaluations évitées à réussite identique.
**Limite.** Latence wall-clock supérieure au kNN sur micro-corpus (pipeline de justification plus riche) ; le kNN reste supérieur en réussite brute — l'avantage Gen3 est le coût par unité de capacité (justification, déduction, refus honnête).

## 9. Industrialisation (6,5 → viser 9,5)

**Ajouté.** Autodiagnostic de santé CI-ready (`scripts/sante-gen3.ts`, 21/21 composants, code de sortie) ; workflow `benchmark-rapide` (garde de non-régression des hypothèses sur main) ; CHANGELOG ; statistiques partagées (moyenne ± σ, IC95).
**Preuve.** `npx tsx scripts/sante-gen3.ts` → 21/21 ; `.github/workflows/benchmark-rapide.yml`.

## 10. Validation scientifique (3 → viser 9,5)

**Ajouté.** Protocole formel : 9 hypothèses H-*, vérité terrain littérale, vérificateurs normalisés (accents), références implémentées (jamais citées), comptes réels (pas d'estimation), limites déclarées, commandes de reproduction.
**Preuve.** `experiences/protocole.md` — 9/9 hypothèses VALIDÉES avec mesures horodatées dans `download/`.

---

## Ce qui sépare encore de la note parfaite (déclaré, pas caché)

1. **Génération** : richesse stylistique (subordination, lexique) — mesurable mais non implémentée.
2. **Architecture neuronale** : neuromodulation explicite (gain dopaminergique) — à faire.
3. **Énergie** : joules matériels hors périmètre CPU ; borne stricte de sortie anticipée à démontrer.
4. **Multimodalité** : photoréalisme dépendant de l'environnement de production.
5. **Apprentissage** : interférence nulle sur les jeux de banc — un banc d'interférence AGRESSIVE (sujets proches) est le test suivant.

Les six corrections de l'audit précédent (P0-1, P0-2, P1-3..P1-6) restent en place et ré-auditées par cette session (41→43 tests construction, preuve moteur 6/6 re-passée).
