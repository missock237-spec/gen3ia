# G-AKAE — Livraison (Partie XII de la mission)

Branches : `feat/g-akae-autonomous-discovery` (cette branche) — **aucune fusion dans main sans autorisation explicite**.

## 1. Cartographie des composants réutilisés (audit réel, Partie I)

| Composant cité par la mission | État réel au dépôt | Décision |
|---|---|---|
| `lib/neural/runtime.ts` (661 l.) | **Existe** — singleton `NeuralRuntime` : reseau, noyau, superviseur, cortex, evolution, hippocampe, coucheRPIA, effecteurs | Réutilisé (contrat respecté, aucune modification) |
| `lib/neural/engine.ts` (853 l.) | **Existe** — `NeuralEngine` generate/generateStream | Réutilisé, non modifié |
| `lib/neural/training/` (11 fichiers) | **Existe** — job, trainer, domaines, persistence (+8 tests) | Réutilisé, non modifié |
| `lib/neural/training/entrainement-ondes.ts` | **Absent** (ce chemin) ; réel = `lib/ondes/entrainement-rpia.ts` + `entraineur-webgpu.ts` | Remplacé par les réels |
| `lib/neural/generation/memoire-ondes-multimodales.ts` | **Absent** (ce chemin) ; réel = `lib/ondes/rag-onde.ts` (index ondulatoire) + `generation/snapshot.ts` | Remplacé par le réel |
| `lib/neural/evolution.ts` (206 l.) | **Existe** — `MoteurEvolutionGen3` (observation + consolidation cortex) | Réutilisé pour la consolidation ; le NAS est net-nouveau |
| `lib/neural/memory/hippocampus.ts` (215 l.) | **Existe** — `HippocampusMemory` + `CentralSupervisor` | Réutilisé, non modifié |
| `lib/neural/omniflow/` | **Absent partout** (aucun *omniflow* dans le dépôt) | Non-applicable : compatibilité OmniFlowRuntime impossible — remplacée par le contrat `ModuleAgent` |
| `lib/entrainement-auto/` (16 fichiers) | **Existe** — boucle autonome HF/Kaggle, phases, maîtrise, plafonds | Réutilisé (mêmes conventions `var/`), non modifié |
| `lib/autonomous/**` | **Absent** | **Créé** (voir §3) — pas un doublon : aucun orchestrateur autonome n'existait |
| `lib/capabilities/training/model-training-manager.ts` | **Absent** ; `lib/capabilities/` ne contient que `catalog.ts` | Non-applicable : la gestion d'entraînement réelle est `lib/neural/training/job.ts` |
| `lib/mlops/pipeline.ts` (891 l.) | **Existe** — `executerPipeline` avec portes (gates) | Réutilisé, non modifié |
| `lib/security/autonomy-guard.ts` (96 l.) | **Existe** — risques, approvals persistées | Réutilisé ; le pare-feu G-AKAE le complète |
| `lib/tools/agent-suite/knowledge-graph.ts` (683 l.) | **Existe** — graphe de connaissances | Relations du graphe réutilisées via `relations` de la mémoire G-AKAE |
| `instrumentation.ts` (196 l.) | **Existe** — boot réel serveur | **Modifié** : hook G-AKAE (opt-in `GAKAE=1`) |
| Ondes (mission Partie VI) | Réels : `lib/ondes/` 28 fichiers (`rag-onde.ts`, `champ.ts`, `essaim.ts`, `suite-validation.ts`…) | **Réutilisés** — aucun second système d'ondes |
| Simulation (mission Module 4) | Réels : `lib/monde/` (RK4, pendule, ressort, Monte-Carlo, DFT…) + `lib/sandbox/` | **Pontés** — aucun moteur physique dupliqué |
| SymPy | Disponible localement (python3 1.14.0) | Pont subprocess réel `scripts/g-akae-sympy-bridge.py` |

## 2. Matrice de correspondance (Partie I)

- **Déjà implémenté et vérifié** : runtime neuronal, entraînement (job/trainer/domaines), boucle auto-apprentissage, ondes (RAG), monde physique, mlops portes, autonomy-guard, graphe de connaissances, hippocampe/superviseur.
- **Partiellement implémenté** : mémoire ondulatoire *multimodale* (l'ondulatoire ne couvre que le texte) → couvert par `indexation-decouvertes.ts` pour les découvertes ; validateur (aucun validateur indépendant complet) → créé.
- **Absent** : tout `lib/autonomous/**` (curiosité, hypothèses, expériences, simulation-générale, self-supervisé, scientifique, transfert, NAS, validation, ressources) → créé ; pont SymPy → créé ; benchmarks → créés.
- **Nécessitant une amélioration** : fait.
- **Incompatible avec les ressources disponibles** : OmniFlowRuntime (inexistant) ; tout NAS exigeant GPU → NAS CPU-first sonde par défaut, évaluateur réel injectable.

## 3. Fichiers créés

```
lib/autonomous/types.ts                                   — catégories (9), ModuleAgent, budgets
lib/autonomous/pipeline/queue.ts                          — file durable + worker séquentiel
lib/autonomous/knowledge/memoire-connaissances.ts         — mémoire (versions, rejets, supersession)
lib/autonomous/discovery/curiosity/moteur-curiosite.ts    — Module 1 (score 6 critères)
lib/autonomous/discovery/hypotheses/moteur-hypotheses.ts  — Module 2
lib/autonomous/discovery/experiments/moteur-experiments.ts— Module 3 (graine/protocole/budget/trace)
lib/autonomous/discovery/simulation/moteur-simulation.ts  — Module 4 (pont RK4 lib/monde + world model)
lib/autonomous/discovery/self-supervised/moteur-self-supervise.ts — Module 5 (6 tâches mesurées)
lib/autonomous/discovery/scientific/moteur-scientifique.ts— Module 6 (conjectures + pont SymPy)
lib/autonomous/discovery/transfer/moteur-transfert.ts     — Module 7 (analogie structurelle)
lib/autonomous/discovery/evolution/moteur-evolution-architecture.ts — Module 8 (NAS promotion/rollback)
lib/autonomous/discovery/validation/moteur-validation.ts  — Module 9 (validation indépendante)
lib/autonomous/resources/controleur-ressources.ts         — Module 10 (CPU-first, 2 Go)
lib/autonomous/ondes/indexation-decouvertes.ts            — Partie VI (ondes réutilisées + benchmark)
lib/autonomous/privacy/pare-feu-vie-privee.ts             — Partie VII
lib/autonomous/core/orchestrator.ts                       — Partie IV (coordination séquentielle)
lib/autonomous/benchmarks/metriques.ts                    — Partie IX (12 métriques)
lib/autonomous/index.ts                                   — façade/enregistrement
lib/autonomous/__tests__/socle.test.ts                    — tests file/mémoire/pare-feu
lib/autonomous/__tests__/modules.test.ts                  — tests des 10 modules
lib/autonomous/__tests__/integration.test.ts              — tests d'intégration + SymPy réel
scripts/g-akae-sympy-bridge.py                            — pont SymPy (python -I, JSON)
components/neural/supervision-gakae.tsx                   — UI supervision (Partie VIII)
app/neural/g-akae/page.tsx                                — page supervision (espace Cerveau IA)
app/api/g-akae/status/route.ts                            — API état réel + contrôles
docs/g-akae-livraison.md                                  — ce document
```

## 4. Fichiers modifiés

- `instrumentation.ts` — hook boot G-AKAE (import dynamique, non fatal, opt-in `GAKAE=1`).
- Aucun autre fichier existant modifié : **zéro contrat cassé** (règles Partie II respectées).

## 5. Nouvelles interfaces principales

- `ModuleAgent { id, nom, executerCycle(budget) }` — contrat unique de tous les modules.
- `MemoireConnaissances.ajouter/versionner/superseder/rejeter/lister/stats` — mémoire versionnée, rejets conservés.
- `FileTachesGakae` + `WorkerGakae` — file durable, reprise après redémarrage, max 3 tentatives.
- `OrchestrateurGakae.executerCycle()` + contrôles pause/reprise/arrêt/budget.
- `appelerSympy(commande, timeout)` — pont formel réel (identités, contre-exemples, dérivées).
- `benchmarkerOndes()` — comparaison mesurée ondes ↔ symbolique.
- API `GET/POST /api/g-akae/status` (cycle, pause, reprise, arret, budget).

## 6. Migrations

Aucune — la persistance G-AKAE suit la convention existante `var/<module>/…` (comme `entrainement-auto/etat.ts`).

## 7. Tests exécutés

- `lib/autonomous/__tests__/socle.test.ts` — file durable + reprise, mémoire (jamais de fusion HYPOTHESIS/CONFIRMED, versions conservées, rejets conservés), pare-feu vie privée.
- `lib/autonomous/__tests__/modules.test.ts` — 10 modules : scores bornés, lacunes, contradictions, hypothèses jamais auto-confirmées, reproductibilité graine exacte, falsification par protocole nul, RK4 (énergie décroissante/invariant), point fixe logique, multi-agents, world model qui améliore son erreur, auto-supervisé (précision mesurée avant/après), contre-exemple d'Euler n=41, transfert structurel, NAS promotion contrôlée + rollback, validation (causale/temporelle/contamination/calibration), ressources (garde 2 Go).
- `lib/autonomous/__tests__/integration.test.ts` — 10 modules réels en cycle complet, progression sur 2 cycles, pause/arrêt respectés, pare-feu branché, ondes réelles (`lib/ondes/rag-onde`), **pont SymPy exécuté réellement** (`python3 -I`), métriques Partie IX.

## 8. Résultats mesurés (exécutions réelles)

Voir la sortie CI/PR — extraits vérifiés localement :
- Pont SymPy : `(x+1)² = x²+2x+1` → `demo_formelle` ; conjecture `somme_impairs(n) = (n+1)²` vérifiée jusqu'à n=200 ; **contre-exemple réel** `n²−n+41` premier jusqu'à n=40, composé à **n=41 (1681=41²)** ; dérivée `x³ → 3x²`.
- Simulation RK4 : énergie amortie décroissante, invariant d'énergie sur oscillateur libre (écart < 1e-6).
- Expériences : même graine → mêmes résultats bit à bit (reproductible) ; protocole nul → verdict non-confirmé.
- Ressources : garde mémoire 2 Go active (refus/suspension avant 85 % de la limite).

## 9. Fonctionnalités opérationnelles

Curiosité (lacunes/contradictions/maîtrise → objectifs scorés → planificateur), hypothèses (jamais enregistrées comme vérités), expérimentation reproductible (graine+protocole+budget+trace+rapport), simulation générale (physique réelle RK4, logique, temporel, multi-agents, world model), auto-supervisé (6 tâches, mesures avant/après), découverte scientifique (conjectures, contre-exemples, SymPy formel, invariants), transfert structurel interdomaines (avec expérience de vérification), évolution d'architecture (promotion contrôlée + rollback), validation indépendante (6 niveaux + contamination + calibration), ressources CPU-first 2 Go, intégration ondes existante (bench comparatif), pare-feu vie privée, orchestrateur séquentiel + supervision UI/API.

## 10. Fonctionnalités partielles / limitations honnêtes

- **NAS** : l'évaluateur par défaut est une sonde CPU (régression linéaire) — l'évaluation du VRAI cerveau exige de brancher `lib/neural/training/job.ts` (lourd, >2 Go risque) ; le contrat `EvaluateurArchitecture` est prêt pour ce branchement.
- **Self-supervisé** : modèle compact (bigrammes/contrastif 1 pas) — compatible corpus synthétique Gen3ia mais pas un pré-entraînement massif.
- **Transfert** : gain mesuré = hypothèse générée/confirmée ; les gains réels demandent plusieurs cycles.
- **Ondes vs symbolique** : benchmark exécuté sur l'état courant ; verdict honnête (equivalentes/ondes_supérieures/symbolique_supérieure) selon données.
- **OmniFlow** : inexistant dans le dépôt → contrat `ModuleAgent` à la place.
- **UI** : page supervision complète mais sobre (données réelles, contrôles, sans graphique temps réel).

## 11. Ressources nécessaires

- Runtime : Node 20+, 2 Go RAM (garde dure intégrée), CPU seul (GPU optionnel via WebGPU du runtime existant).
- Python 3 + SymPy ≥1.14 pour la validation formelle (dégradation gracieuse sans).
- Activation : `GAKAE=1` au boot ; cycles via `POST /api/g-akae/status {"action":"cycle"}`.
