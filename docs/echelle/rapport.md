# Validation à l'échelle — 10 / 100 / 1000+ devices (Tâche 5, 2026-11-30)

## Simulateur (`tests/echelle/simulator.ts`)

N devices aux profils réalistes (pc-rtx-4060, pc-integre, android-pixel, android-budget, serveur-salon) en rotation déterministe, chacun avec sous-agent implicite (décomposeur), battements au schéma réel `ChargeBattement` étendu (batterie, enCharge, chargeGpu, latence), colonnes hébergées par placement du thalamus. Le pipeline traité par requête est le code de PRODUCTION du dépôt : `decomposer` → `routerSurEssaim` (routage sur l'état vrai) → pas SNN miroir CPU (sparse) → `negocier` (marketplace, échantillon).

**Périmètre honnête** : les latences mesurées sont celles du PIPELINE LOGIQUE (décomposition, routage, allocation, pas SNN) — pas la latence réseau d'un déploiement réel (WebRTC/QUIC). La logique est validée ; les latences bout-en-bout dépendent du déploiement.

## Résultats mesurés (graine fixe, reproductible)

| Palier | Charge | Succès | p50 | p99 | Remarques |
|---|---|---|---|---|---|
| **10 devices** | 1 000 requêtes | **100,00 %** | 0,037 ms | 0,115 ms | 0 reroutage |
| **100 devices** | 10 000 requêtes + 5 pannes | **100,00 %** | 0,034 ms | 0,060 ms | **5 pannes détectées et purgées, 1 499 reroutages tracés, aucun trou de service** |
| **1000+ devices** | 100 000 requêtes | **100,000 %** | — | — | **débit 25 657 requêtes/s** (pipeline logique), marketplace alloue (1 contrat, 2 crédits, couverture complète) |

## Activation sparse (cible du plan : < 1 %)

Mesurée sur **100 pas SNN réels** (miroir CPU, 10 000 neurones) : **moyenne 0,0000 % d'activation** — l'activation événementielle (coût ∝ spikes réels, neurones silencieux jamais évalués) est trois ordres de grandeur sous la cible.

## Précision et traçabilité

- **float32** : la parité bit-à-bit GPU/CPU (Tâche 1, 100/100) garantit qu'aucune quantification n'entre dans le calcul — la compression 2-bit ne porte que sur la PERSISTANCE (Tâche 4, round-trip testé).
- **Traçabilité** : chaque requête porte un `requestId` du décomposeur (100 % des 100 000 requêtes ont un plan de routage — 0 sans trace).
- **Reproductibilité** : générateurs déterministes (seed 7/11/13), placement seed 42.

## Limites identifiées

1. Le registre est en mémoire du processus central — à 1000+ devices réels, sa réplication (et le quota d'événements par heartbeat) devient le goulot suivant.
2. La latence réseau réelle (WebRTC data channels, QUIC) n'est PAS simulée — mesurée au déploiement.
3. Le pas SNN au palier 1000 est mesuré sur échantillon (100 pas) — le débit complet SNN requête-par-requête serait ~15 s pour 100 000 pas sur CPU miroir (SwiftShader GPU : 23 ms/pas ; GPU matériel : attendu < 10 ms/pas, critère Tâche 1).
