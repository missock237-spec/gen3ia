# Tâche 4 — Persistance distribuée + synchronisation partielle (rapport d'intégration, 2026-11-30)

## Approche

1. **Schéma** (`lib/persistence/schema.ts`) : 3 stores (`colonnes`, `episodes`, `metadata`), interface abstraite `StockageLocal` (IndexedDB navigateur / Map mémoire pour tests et simulateur), colonnes persistées **quantifiées 2-bit** avec version monotone + traceId + empreinte.
2. **Client** (`lib/persistence/client.ts`) : écriture float32 → `quantifier(..., 2)` (le packer réel du banc INT8/INT4/2-bit) ; lecture → `dequantifier()` **nouvellement exportée** dans `lib/neural/compression/quantification.ts` (même convention que la closure `dequantiser()` de `quantifier()` — le round-trip est testé). Chiffrement **AES-GCM réel** via `crypto.subtle` (clé dérivée PBKDF2-SHA256, 100 000 itérations, IV aléatoire par enregistrement). Mémoire épisodique locale pour le replay hippocampique.
3. **Sync** (`lib/neural/distribue/sync.ts`) :
   - **delta sync** par version (n'envoie que les colonnes modifiées depuis les versions connues du pair, anti-retour-arrière version stricte) ;
   - **arbre de Merkle** SHA-256 (feuilles = hash(id|version|traceId|codes)) : racines différentes ⇒ divergence ;
   - **anti-divergence** : quand les racines diffèrent (écritures CONCURRENTES de même version — invisibles au delta par version), échange des colonnes entières et résolution ;
   - **conflits** : ordre TOTAL sur les traceId (epoch PUIS lexicographique — la clé de la convergence déterministe) ; **quorum** pour les conflits majeurs (la majorité 2/3 l'emporte sur le plus récent, décision tracée) ;
   - cycle périodique (5 min) ou post-replay.

## Métriques mesurées (tests réels, `tests/persistence/sync.test.ts`, 4/4 verts)

| Mesure | Valeur |
|---|---|
| Convergence 3 devices (mêmes colonnes modifiées) | **4,9 ms** (critère plan : < 1 min) |
| Racines de Merkle après sync | **identiques sur les 3 devices** |
| Conflits résolus et tracés | 16 décisions (mode `traceId-recent`) |
| Quorum (2/3) | majorité l'emporte, perdus tracés |
| Round-trip 2-bit | RMSE relatif < 15 %, corrélation > 0,9 (classe du banc 2-bit du dépôt) |
| AES-GCM | chiffre/déchiffre, mauvais mot de passe rejeté |

## Limites

- Le stockage IndexedDB réel n'existe pas dans ce sandbox (Node) — l'implémentation navigateur est prévue par l'interface ; les tests exercent le chemin complet logique + crypto.subtle réel via le stockage mémoire.
- Le sync complet anti-divergence est O(n) par paire divergente ; à l'échelle 1000+ devices, l'échange par FEUILLES de Merkle (seulement les sous-arbres divergents) est l'optimisation prévue (documentée, hors périmètre de ce palier).
