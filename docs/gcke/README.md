# GEN3IA COGNITIVE KNOWLEDGE ENGINE (GCKE)

Moteur cognitif de **connaissance universelle** pour Gen3ia : acquisition
continue, extraction de faits, vérification multi-sources, graphe universel,
mémoire privée isolée, recherche hybride, raisonnement traçable, pipeline
autonome 24 h/24 borné en ressources.

## Position (audit Phase 0 — pas de doublon)

| Système existant | Rôle | GCKE ajoute |
|---|---|---|
| `lib/knowledge` | RAG des documents PAR UTILISATEUR/PROJET | le corpus UNIVERSEL (faits SPO multi-sources vérifiés) |
| `lib/chat/vector-index` | vecteurs de conversations | affirmation structurée + statuts de vérification |
| `lib/memory` | mémoire de service (episodic/keyvalue) | mémoire privée 5 types isolée par user `gcke_user_private_memory` |
| `lib/neural/encoding/lexical-embedding` | encodeur 512-d local | **RÉUTILISÉ** (aucun modèle chargé en permanence) |
| `lib/queue` | files missions (Firestore historique) | jobs persistants r2fs avec idempotence/DLQ/verrous/budget |
| `lib/r2fs` | BASE RÉELLE (JSON dans R2, If-Match) | **RÉUTILISÉ** comme store (`gcke_*`) |
| `lib/recherche-web` | recherche web ponctuelle | acquisition CONTINUE planifiée + déduplication + licences |

## Les 12 moteurs (`lib/gcke/`)

| # | Moteur | Fichier | Points clés |
|---|---|---|---|
| 1 | Knowledge Acquisition | `acquisition.ts` | fetch borné (15 s / 2 Mo), cheerio, URL canonique, dédup par empreinte SHA-256, licences, ETag |
| 2 | Knowledge Understanding | `understanding.ts` | langue FR/EN, 10 domaines scientifiques (règles pondérées), mots-clés, signaux temporels |
| 3 | Knowledge Extraction | `extraction.ts` | gabarits SPO FR/EN (est_un, cause, permet…), hors gabarit = RIEN (jamais inventé), ids stables |
| 4 | Knowledge Verification | `verification.ts` | **copies ≠ confirmations** (hosts indépendants), candidate→corroborated→verified, conflits→disputed, fraîcheur→outdated (conservée), rejet jamais automatique |
| 5 | Universal Knowledge Graph | `graph.ts` | concepts canoniques + alias, relations typées pondérées, BFS borné, relations candidates par co-occurrence |
| 6 | Cognitive Memory (privée) | `memory-private.ts` | 5 types (sémantique/épisode/procédurale/relationnelle/temporelle), isolation vérifiée à chaque lecture, JAMAIS mixée au corpus |
| 7 | Cognitive Reasoning | `reasoning.ts` | chaînage avant sur concepts, incertitude composée (produit des confiances), chaîne causale, traçabilité par affirmation |
| 8 | Intelligent Retrieval | `retrieval.ts` | BM25 inversé réel + cosinus 512-d + expansion graphe + filtres (statut/domaine/fraîcheur) + fusion RRF (k=60) |
| 9 | Continuous Learning | `pipeline.ts` | jobs persistés r2fs, idempotence par clé, retries+backoff, dead-letter, reprise orphelines, verrous bornés, budget horaire |
| 10 | Expert Intelligence | `expert-router.ts` | registre des modèles EXISTANTS de Gen3ia, sélection par domaine/difficulté/qualité/RAM/coût, repli moteur interne |
| 11 | Knowledge Evolution | `evolution.ts` | versionnement complet, rollback (republication), fusion de doublons, obsolescence marquée (jamais supprimée) |
| 12 | Cognitive Security | `security.ts` + `api-auth.ts` | isolation stricte, motifs d'injection FR/EN, redaction de secrets, clôture SOURCE_EXTERNE, HMAC service-à-service |

## Pipeline autonome (ordre obligatoire)

découverte → accessibilité → acquisition → nettoyage → normalisation →
déduplication → compréhension → extraction → vérification → comparaison →
contradictions → relations → consolidation → indexation → évaluation →
publication (statut explicite — **jamais « vérifié » d'office**).

Worker indépendant du backend : `node scripts/gcke-worker.mjs` (heap 256 Mo,
pm2 `--max-memory-restart 300M`), ou lazy dans le processus Next via
`getGckeService().pipeline.démarrer(intervalleMs)` (flag
`GCKE_WORKER_INPROCESS=1`).

## API cognitive (Partie 7)

| Endpoint | Rôle | Accès |
|---|---|---|
| POST `/api/knowledge/search` | recherche hybride traçable | admin OU service HMAC |
| POST `/api/knowledge/retrieve` | récupération cognitive complète (router + raisonnement + avis d'insuffisance + mémoire privée) | admin OU service |
| POST `/api/knowledge/learn` | enfiler une acquisition (non bloquant) | admin OU service |
| POST `/api/knowledge/verify` | re-vérification multi-sources | admin OU service |
| POST `/api/knowledge/extract` | extraction SPO sèche (persist optionnel, statut candidate) | admin OU service |
| POST `/api/knowledge/relations` | voisinage / chemin BFS / connexion de concepts | admin OU service |
| GET `/api/knowledge/concepts/{id}` | fiche concept + relations | admin OU service |
| GET `/api/knowledge/sources/{id}` · POST | fiche source + suspension | admin |
| GET `/api/knowledge/jobs/{id}` · POST | état tâche + retry admin | admin OU service |
| GET `/api/knowledge/health` | compteurs réels + RAM + latences | admin OU service |
| GET/POST `/api/knowledge/memory` | Memory Explorer (console) | admin |
| GET/POST `/api/knowledge/experts` | registre + sélection d'expert | admin OU service |

Auth service : en-têtes `x-gcke-timestamp` + `x-gcke-signature`
(HMAC-SHA256 de `timestamp|corps`, fenêtre 5 min) — `signerCharge()` côté
appelant. Console : `app/cognitive/page.tsx` (session admin).

## Intégration agents (Partie 8)

```ts
import { contexteCognitif } from "@/lib/gcke";
const bloc = await contexteCognitif(question, { mémoireUtilisateur: userId });
if (bloc.texte) prompt += "\n\n" + bloc.texte; // statuts + extraits clôturés
if (bloc.preuvesInsuffisantes) consigne = "dire honnêtement que la base ne couvre pas ce sujet";
```

## Variables d'environnement (aucune obligatoire pour démarrer)

| Variable | Défaut | Rôle |
|---|---|---|
| `GCKE_SERVICE_SECRET` | — (service auth désactivé) | secret partagé HMAC (≥16 caractères) |
| `GCKE_BUDGET_ACQUISITIONS_HEURE` | 30 | plafond d'acquisitions/heure (anti-surcharge VPS) |
| `GCKE_WORKER_INTERVALLE_MS` | 30000 | cycle du worker |
| `GCKE_WORKER_INPROCESS` | 0 | démarrer la boucle dans le processus Next (défaut : worker pm2 séparé) |
| (R2 existant) | — | le store utilise la configuration R2 de `lib/storage/r2` déjà en place |

## Base de données

Runtime : collections r2fs `gcke_sources`, `gcke_documents`,
`gcke_document_versions`, `gcke_domains`, `gcke_concepts`, `gcke_claims`,
`gcke_relations`, `gcke_evidence`, `gcke_conflicts`, `gcke_jobs`,
`gcke_events`, `gcke_evaluations`, `gcke_versions`,
`gcke_user_private_memory` (+ `gcke_embeddings` côté SQL).

Chemin PostgreSQL optionnel (VPS gen3db) : `migrations/gcke/001_init.sql`
(réversible : `001_init.down.sql`) — mêmes champs/index, pgvector non
requis (vecteurs 512-d portés par les lignes ; index HNSW = évolution).

## Installation & déploiement

1. Aucune dépendance npm nouvelle — `npm ci` standard du dépôt.
2. Tests : `npx vitest run lib/gcke` (49 tests réels, store r2fs complet
   sur S3 mémoire — pattern officiel `lib/r2fs/r2fs.test.ts`).
3. VPS : `pm2 start scripts/gcke-worker.mjs --name gcke-worker --max-memory-restart 300M`.
4. Console : `/cognitive` (session admin).
5. SQL optionnel : `psql gen3db -f migrations/gcke/001_init.sql`.

## Limitations (honnêteté)

Voir [LIMITATIONS.md](./LIMITATIONS.md) — en bref : extraction lexicale
(gabarits, pas de LLM), embeddings lexicaux 512-d (pas sentence-transformers),
recherche vectorielle par scan borné (pas ANN/pgvector), graphe en r2fs
(pas Neo4j/AGE), fetch sans rendu JS, résumé des compteurs borné (limit
200), interface admin en onglets simples (pas de graphe visuel WebGL).
Chacune a un chemin d'évolution documenté dans le fichier.
