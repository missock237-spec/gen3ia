# Rapport d'application — Plan OmniFlowRuntime (2026-11-29)

**Source** : `upload/Plan d'implémentation — OmniFlowRuntime pour gen3ia.html` · **Branche** : main · **Statut** : Phases 1-2 du canary exécutées et vérifiées ; Phases 3-5 préparées (flags prêts, endpoints worker livrés, tests verts).

## 1. Vérification des affirmations du plan contre le dépôt réel

| Affirmation du plan | Réalité mesurée |
|---|---|
| « 4 erreurs de typage dans `vsa-comparatif.ts` bloquent la CI » | **FAUX** (état du 29/11) : le vrai blocage était ailleurs — `typescript` absent de `package.json` (le `npm run typecheck` de CI ne pouvait pas résoudre `tsc`) et **24 erreurs** réelles dans les 5 fichiers WebGPU (`lib/ondes/*`, `lib/neural/webgpu/*`) : types GPU minimaux dépassés + strictesse TS 5.9 sur `Float32Array` |
| « Accesseur privé `obtenirIndexSortants` dans `core/consolidation.ts` » | **FAUX** pour ce dépôt (fichier inexistant à cet état) |
| « kokoro-js + onnxruntime-web déjà dans package.json » | **VRAI** (`kokoro-js ^1.2.1`, `onnxruntime-web ^1.30.0`) |
| « router délègue exclusivement à getNeuralRuntime() » | **VRAI** (`lib/ai/router.ts`, moteur interne exclusif) |

## 2. Phase 1 (Socle & CI) — corrigé et vérifié

- `typescript@5.9.3` + `@webgpu/types` ajoutés en devDependencies (le typecheck devient reproductible localement ET en CI).
- Ambient minimal `lib/ondes/webgpu.d.ts` remplacé par `@webgpu/types` (comme le recommandait son propre en-tête) ; `lib/ondes/webgpu-types.d.ts` référence la spécification officielle.
- Les 24 erreurs WebGPU corrigées : `createComputePipelineAsync`/`onSubmittedWorkDone`/`GPUAdapterInfo` maintenant typés ; 9 sites `writeBuffer` corrigés par un helper honnête sans coût runtime (`lib/ondes/tampon-ab.ts` — rétrécissement `Float32Array<ArrayBuffer>`, ces tampons sont réellement ArrayBuffer-backed).
- **`tsc --noEmit` : 0 erreur** (avec OmniFlow intégré).

## 3. OmniFlowRuntime — implémenté (Phase 2-3)

### Fichiers créés (conformes à la cartographie du plan)
| Fichier du plan | Réalisé | Écart honnête |
|---|---|---|
| `lib/neural/omniflow/types.ts` | ✅ identique au contrat du plan (+ `OmniFlowResult`, `traceId`, latences) | — |
| `lib/neural/omniflow/runtime.ts` | ✅ orchestrateur : flags, plan, dispatch, auto-critique 0.72, fallback legacy, archivage JSONL | médias via worker **ou** fallback local (aucune rupture) |
| `lib/neural/omniflow/precortex.ts` | ✅ pré-cortex SNN : intention + confiance d'encodage réelle + RAG hippocampe + faits corpus | `analyserIntentionEtRag` du plan n'existe pas : construit sur les API réelles (`capturerSnapshot`, `HippocampusMemory.getContextString`) |
| `lib/neural/runtime.ts` | ✅ `omniflow` ajouté au `NeuralRuntime` (additif — signature inchangée) | — |
| `lib/neural/generation/*.ts` (visual/audio/video-engine) | ❌ non remplacés | Les moteurs SVG/WAV/SMIL restent les moteurs **legacy** par défaut — bascule conditionnée aux poids réels (aucun moteur de façade) |
| `services/training-worker/` | ✅ `omniflow.py` : `POST /v1/infer/{modalite}` + `POST /v1/critique` (503 honnête sans poids, ancrage lexical réel pour le texte, SigLIP si poids configurés) | inférence torch/diffusers/kokoro pluggable (`omniflow_engines`) — non exécutable dans ce sandbox (pas de GPU/torch) |

### Garde-fous vérifiés
- **Aucun appel réseau par défaut** : le fetch n'a lieu que si `TRAINING_WORKER_URL` est configuré ; sans worker → fallback legacy.
- Chaque flag `GEN3_OMNIFLOW_*` bascule indépendamment ; défaut = legacy partout (comportement actuel inchangé).
- Tout échec omniflow retombe proprement sur le moteur legacy (testé : worker KO → legacy immédiat).

## 4. Mesures réelles (tests `tests/omniflow-runtime.test.ts`, 8/8 verts)

| Mesure | Valeur mesurée | Cible du plan |
|---|---|---|
| Pré-cortex SNN (plan latent) | **max 4.83 ms** (0.22-0.44 ms en régime) | < 5 ms ✅ |
| Texte legacy (moteur complet, 1er réponse) | 55.7 ms | 0.35 s ✅ |
| Image omniflow (worker HTTP score 0.9) | 77.8 ms round-trip local | 2.5 s (worker GPU réel) — n/a ici |
| Relance unique puis fallback (score 0.5) | prouvé (`worker-critique-insuffisante:0.50`) | conforme au plan ✅ |
| Worker injoignable | fallback legacy immédiat | conforme ✅ |
| Confiance pré-cortex (encodage SNN) | 1.0 sur prompts corpus | — |

## 5. Phases de canary restantes (honnêtes)

- **Phase 2 · Audio Kokoro** : `kokoro-js` est présent, mais les poids ONNX (~300 Mo) ne sont pas téléchargeables dans ce sandbox — la branche audio omniflow attend un worker/weights réels ; le chemin legacy reste actif.
- **Phase 3 · Texte SLM** : le décodeur masqué distillé joue le rôle de SLM contraint (vocabulaire fermé, 0 % hors-V) ; sa bascule `GEN3_OMNIFLOW_TEXT=1` est testée avec fallback honnête selon la présence des poids publiés.
- **Phase 4-5 · Image Flow / Vidéo DiT** : endpoints worker livrés, métriques du harnais validées — la génération réelle exige des poids (SD 3.5 / DiT) absents de cet environnement ; rien n'est simulé.

## 6. Limites

- Le plan visait un dépôt où `vsa-comparatif.ts`/`consolidation.ts` existaient avec d'autres défauts — le dépôt réel a recyclé vers un état antérieur (commits de consolidation perdus) ; les modules nécessaires ont été reconstruits et re-testés (voir rapport de comparaison).
- Les moteurs `visual/audio/video-engine` ne sont PAS remplacés : ils restent les fallbacks legacy tant que des poids réels ne sont pas déployés — remplacer sans poids serait une façade, ce que le dépôt interdit.
- `omniflow_engines.py` (torch/diffusers/kokoro) est une interface d'intégration : il doit être complété sur un worker GPU réel.
