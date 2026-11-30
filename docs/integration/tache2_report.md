# Tâche 2 — Thalamus ↔ état réel de l'essaim (rapport d'intégration, 2026-11-30)

## Approche

Le routeur de colonnes ne suppose plus d'état : il route sur les **battements réels** du protocole d'agents existant (`lib/essaim-agents`, messages `"battement"`).

1. **Extension rétrocompatible v1** de `ChargeBattement` (types.ts) : champs optionnels `batterie`, `enCharge`, `chargeGpu`, `chargeCpu`, `latenceMs`, `colonnes`, `neuronesDisponibles` — les nœuds v1 (amplitude/capacité seulement) continuent de fonctionner sans changement.
2. **`RegistreEssaim`** (`lib/neural/distribue/thalamus-essaim.ts`) : registre temps réel alimenté par `ingérerBattement(nœud, charge, recuA)` ; éligibilité explicite par raison ; purge des expirés (pannes) avec liste des nœuds perdus.
3. **Politiques** (défauts = critères du plan) : timeout battement 30 s → panne ; batterie > 0,2 **ou en charge** ; charge GPU < 0,8 ; latence < 200 ms.
4. **`routerSurEssaim`** : réutilise le thalamus logique (`routerRequete`) avec `noeudDisponible = registre.eligible` → les colonnes ne partent QUE sur des nœuds éligibles ; en cas de panne du porteur, re-routage vers les secours du placement, **tracé** dans `reroutages`.

## Tests (5/5 verts — `tests/distribue/thalamus-essaim.test.ts`)

Scénario 5 nœuds (nexus-central, pc-atelier, pc-creation, android-mobile, android-terrain ; 1 000 neurones → 10 colonnes) :

| Scénario | Résultat mesuré |
|---|---|
| Essaim sain (tous battements frais) | 3 colonnes routées, cibles toutes éligibles, 0 reroutage |
| Batterie 10 % hors charge | exclu, raison `batterie-trop-basse (0.1)` ; **en charge → éligible** (plan respecté) |
| Charge GPU 90 % | exclu, raison `surcharge-gpu (0.9)` |
| Panne (silence 31 s) | battements expirés purgés, re-routage vers secours, **aucun routage vers un nœud expiré** |
| Perte massive (40 s, seul le central survit) | aucune cible fantôme — les cibles restantes sont éligibles, dégradation assumée |

## Hyperparamètres

`timeoutMs=30000`, `batterieMin=0.2`, `chargeGpuMax=0.8`, `latenceMaxMs=200`, `colonnesActivesK` paramétrable (sparse), graine de placement 42.

## Limites

- Le registre est en mémoire (un registre par processus central) — la réplication multi-instances du registre (pour 100+ devices) relève du palier de validation Tâche 5.
- Les battements réels des devices Android/PC embarquent aujourd'hui batterie/GPU/CPU s'ils les déclarent ; un nœud qui ne les déclare pas est éligible par défaut (comportement bénin, conforme v1).
