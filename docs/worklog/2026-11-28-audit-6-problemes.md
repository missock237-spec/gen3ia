# Worklog — 28 novembre 2026

## Audit 6 problèmes : intégration moteur + preuves réelles (P0-1, P0-2, P1-3→P1-6)

**Contexte** : le dépôt local était 612 commits derrière origin/main (reset du bac à sable). Synchronisation fast-forward vers 5e67725 avant toute correction.

**P0-1 — Générateur par construction branché au moteur** : `lib/neural/construction/integration-moteur.ts` + cascades du `NeuralEngine` (generate / generateStream / court-circuit éco / flux) — position : après les organes de rappel, avant vocation/décodeur. Source `construction_graphe`, justification complète dans `raw.langage.construction`, `SOURCES_MATERE_REELLE` étendu (la recherche web ne remplace plus la construction), cache d'extraction invalidé par `versionDeCorpus()` (nouvelle méthode du cortex, avec `pairesPourConstruction()`).

**P0-2 — Preuve pont multimodal** : `tests/verifie-pont-multimodal.test.ts` — visuel PNG 391 Ko / audio WAV / storyboard vidéo / cache par double appel réel / professeur honnête — 5/5.

**P1-3 — Qualité sémantique** : 6 gardes réels corrigés (anaphore, temporalité, participes, sujet-au-verbe, accords pluriel dans V, seuil de qualité 0.62) + composition multi-faits. Défauts observés puis refusés : « Le comment est une faible », « 1 on outils le réel », « La coupe est un suivi ».

**P1-4 — Benchmark généralisation** (`scripts/benchmark-generalisation-gen3.ts`) : A reformulations 100 % couvertes / 66,7 % exactitude ; B transfert croisé 5/5 refus honnêtes, 0 fausse couverture ; C multi-sauts atteint.

**P1-5 — Auto-apprentissage** (`lib/neural/construction/auto-apprentissage.ts`) : minage des échanges du moteur (preuve littérale par fait, dédup, rôle source tracé), fusion au graphe de construction. Un fait dit librement devient constructible (test bout-en-bout).

**P1-6 — Benchmark énergétique** (`scripts/benchmark-energie-gen3.ts`) : parité de tâche vs exact-match / TF-IDF kNN / MLP dense entraîné réel — Gen3 **75 mult-adds/requête** (×3 moins que dense-kNN 224, ×37 moins que MLP 2832) à réussite comparable (71 % vs 76 %) ; exact-match 0 op mais 0 % de généralisation (mesuré).

**Bugs de production réels trouvés par la preuve « Gen3 travaille »** : (1) garde de longueur jetant les appariements forts courts (« Bonjour ! » → web absurde → repli) — corrigé dans `savoirInsuffisant` ; (2) crash sur cortex partiels (stubs) — tolérance au canard ajoutée.

**Preuve finale** : `tests/preuve-travail-gen3.test.ts` — 6/6 épreuves sur le runtime réel (rappel, construction justifiée, auto-apprentissage, contexte, refus honnête, invariant de traçabilité).

**Rapport** : `docs/rapports/rapport-audit-6-problemes-2026-11-28.md` (+ copie download/).
