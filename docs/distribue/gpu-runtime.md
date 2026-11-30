# GPU RUNTIME — exécution réelle du kernel SNN WGSL (Tâche 1, 2026-11-30)

## Approche

Le kernel WGSL (`lib/neural/distribue/kernel-snn-wgsl.ts`, 3 passes : injection → décroissance/seuil → transmission+plasticité) est désormais **exécuté sur un device WebGPU réel** par `lib/neural/distribue/gpu-runtime.ts` :

- **Détection** : `navigator.gpu` (Chrome/Edge/Firefox natif, Deno `--unstable-webgpu`, Node avec polyfill) — un seul module pur pour tous les runtimes.
- **Device** : `requestAdapter({ powerPreference: "high-performance" })` puis `requestDevice` avec `requiredLimits.maxStorageBuffersPerShaderStage = adaptateur.limits.max` — **les passes SNN ont besoin de 10 storage buffers, la limite par défaut est 8** (bug réel découvert : sans ce requiredLimit, les pipelines sont marqués invalides et les dispatchs sont silencieusement ignorés → 0 spikes).
- **Validation par le compilateur réel** : la création du shader module passe par `getCompilationInfo()` — toute erreur WGSL est une erreur runtime explicite. Le compilateur réel (naga/wgpu côté Deno, Dawn côté Chrome) a rejeté le code d'origine 3 fois : `ptr<atomic<u32>>` sans espace d'adressage, paramètre pointeur storage interdit en fonction (naga), access mode `read_write` requis — **toutes corrigées, le kernel généré est compilable par le compilateur de référence**.
- **runStep** : upload des entrées (ids + valeurs Q16.16) → 3 dispatchs (`pasInjection`, `pasUpdateNeurones`, `pasTransmissionSynapses`) → `onSubmittedWorkDone` → lecture des flags de spike via staging buffer `MAP_READ`. Retour : même contrat que le miroir CPU (`{ spikes, latenceMs }`).
- **Fallback** : sans device, `pasSimule` bascule sur le miroir CPU bit-à-bit (`pasMiroirCpu`) — même arithmétique Q16.16, même ordre d'équations.
- **Ondes** : les entrées/sorties restent encodées par la couche ondes existante (`lib/ondes/encodeur.ts` : signatures [position, fréquence, phase, amplitude] float32 — le garde-fou float32 porte sur les ondes ; le Q16.16 du kernel est l'accumulateur d'énergie atomique déterministe, pas une quantification de poids).

## Test de parité (critère du plan : 100 % des spikes identiques)

`tests/distribue/parite-gpu.test.ts` lance `scripts/harnais-parite-gpu.ts` (Deno) :

| Mesure | Valeur |
|---|---|
| Réseau | 10 000 neurones, 49 992 synapses, graine 42 (mulberry32) |
| Pas | 100 (entrées déterministes FNV par pas, 8 stimulations > seuil) |
| **Parité GPU/CPU** | **100/100 pas — 0 divergence** (spikes identiques bit-à-bit) |
| Latence GPU p50 | 23,7 ms/pas (SwiftShader = **GPU logiciel**) |
| Latence GPU p99 | 30,3 ms/pas |
| Latence CPU miroir p50 | 0,14 ms/pas |

Le critère « latence GPU < 10 ms/pas » vise un GPU **matériel** ; l'environnement de test n'a que SwiftShader (Vulkan logiciel) — la valeur est documentée telle quelle, sans la maquiller. La parité elle-même (le critère dur) est remplie à 100 %.

Sans Deno ou sans ICD Vulkan (CI GitHub standard), le test GPU est **sauté avec la raison exacte** (jamais simulé) ; le test miroir CPU s'exécute partout.

## Erreurs découvertes et corrigées (par le compilateur réel, pas par invention)

1. `ptr<atomic<u32>>` → `ptr<storage, atomic<u32>, read_write>` (espace d'adressage + mode d'accès obligatoires).
2. Paramètre de fonction recevant un pointeur storage : **interdit par naga** → additions atomiques CAS inlinées dans chaque passe.
3. 10 storage buffers > limite 8 → `requiredLimits` sur `maxStorageBuffersPerShaderStage`.
4. Flag de spike : reset systématique avant le `return` early (sinon état obsolète → re-transmission).
5. Backticks dans un commentaire WGSL contenu dans un template string TS → SyntaxError (corrigé).

## Limites

- L'exécution réelle nécessite un backend Vulkan (matériel ou SwiftShader) ; Chromium headless de Playwright n'expose pas `navigator.gpu` dans ce sandbox (flags testés exhaustivement) — la voie retenue est Deno/wgpu, documentée et reproductible : `VK_ICD_FILENAMES=<bundle>/vk_swiftshader_icd.json deno run --allow-all --unstable-webgpu scripts/harnais-parite-gpu.ts`.
- La plasticité synaptique GPU n'est pas relue par le CPU pas à pas en production (coût de lecture) — le miroir CPU de référence du runtime suit les mêmes équations côté CPU pour la traçabilité.
