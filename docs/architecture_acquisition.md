# Acquisition de connaissances et de compétences à la requête — architecture

État : **implémentée et testée (35/35)**. Contrainte respectée : **aucune API
de modèle d'IA externe** (génération, routage, reformulation, résumé,
embeddings distants) — toute décision, fusion, synthèse et génération reste
locale ; gen3 génère avec son moteur interne (SmolLM2-135M + LoRA, chargé du
disque).

## 1. Où ça se branche : GEN3-UNI, étage 2b

```
requête ─► ÉTAGE 0 intention (déterministe)
        ─► ÉTAGE 2  KnowledgeBus (6 canaux existants)
        ─► ÉTAGE 2b ACQUISITION (nouveau)  ◄── ce document
              1. gap_detector  : y a-t-il une lacune ?
              2. router        : quel plan d'actions (règles) ?
              3. exécution     : compétences → docs locaux → cache → externes
              4. synthesize    : phrases clés + citations OU incertitude
              5. store         : écriture filtrée (dédup/TTL/score)
        ─► ÉTAGE 1  raisonneur gen3 (chunks bus + chunks acquisition)
        ─► ÉTAGE 4  qualité (citations O/X/L/C reconnues) → repli honnête
```

Intégration : `pipeline/unifie/orchestrator.py` appelle
`acquisition_engine.enrichir(query, intention, chunks_bus, online=…)` après le
bus ; `--no-acquisition` désactive ; `pipeline/unifie/quality.py` et
`render_block` reconnaissent les nouveaux labels `[O*]` (outils), `[X*]`
(sources externes), `[L*]` (docs locaux), `[C*]` (cache).

## 2. Modules (`pipeline/acquisition/`)

| Module | Rôle | Points clés |
|---|---|---|
| `gap_detector.py` | lacune AVANT génération | couverture BM25 des mots-clés dans les chunks locaux, taux d'inconnus, règles d'intention (calcul/actualité) ; seuils config |
| `router.py` | plan déterministe | ordre : compétences → docs_locaux → ext:* (whitelist), jamais d'externe hors-ligne |
| `local_docs.py` | indexation incrémentale | TXT/MD/JSON/JSONL/CSV/PDF (pypdf)/SQLite ; SQLite chunks + BM25 (réutilise `pipeline/adc/memory.BM25`) ; skip par mtime ; PDF corrompu → ignoré |
| `external_fetch.py` | sources NON-IA | Wikipedia API MediaWiki (REST), DuckDuckGo HTML (scraping, fragile = non stocké), RSS/Atom (stdlib), REST JSON (hôtes whitelistés) ; timeout court ; `noai_guard.assert_url_ok` sur CHAQUE URL |
| `skills.py` | outils déterministes | calcul sûr par AST (liste blanche, `__import__` bloqué), conversions (longueur/masse/volume/données/temps/vitesse/température), dates (jour, différences), stats colonne CSV/JSON ; extension par modules (`SKILLS`) |
| `synthesize.py` | extraction + synthèse locale | classement passages (couverture + priorité type), phrases clés (règles), citations `[S1]` avec source/date/URL, aveu d'incertitude explicite si rien de fiable |
| `store.py` | cache/apprentissage contrôlé | SQLite ; écriture SEULEMENT si source autorisée + couverture ≥ seuil + longueur ≥ min ; dédup sha1 ; TTL 720 h purgé à l'écriture ; `oublie_source()` révocation ; plafond d'entrées |
| `noai_guard.py` | garantie zéro API IA | hosts d'inférence interdits (OpenAI/Anthropic/Gemini/Mistral/Cohere/router HF/…), scan AST des imports, check runtime `sys.modules` ; transformers/torch locaux AUTORISÉS (modèle sur disque) |
| `engine.py` | orchestration | renvoie des chunks compatibles KnowledgeBus + comptes (`net`, `cache_hits`, `stores`, `skills`) ; cache-suffit ⇒ zéro réseau ; hors-ligne ⇒ annonce honnête |
| `config.json` | tout est configurable | réseau actif + sources autorisées, seuils (couverture 0.5, inconnus 0.5, store 0.3), TTL, docs à indexer, compétences |

## 3. Flux d'une requête à lacune (exemple)

1. `intent.analyze` → mots-clés `[capitale, bolivie]` ; chunks bus vides →
   `gap_detector` : lacune (couverture 0.0).
2. `router` : `["docs_locaux", "ext:wikipedia", "ext:duckduckgo", …]`.
3. cache vide → `external_fetch.rechercher` : Wikipedia renvoie le passage ;
   chunks `[X1]` injectés dans le bus ; écriture cache (sha1, TTL, score).
4. Requête suivante identique : **cache hit, ZÉRO appel réseau** (compteurs
   dans la trace JSON).
5. Hors-ligne (`--offline`) : étapes externes sautées, synthèse dit
   « mode hors-ligne : sources externes indisponibles » — rien n'est inventé.

## 4. Tests (`tests/test_acquisition.py`, exécution directe)

T1 local suffit → 0 réseau · T2 outil calcul exact hors-ligne (23×47=1081) ·
T2b lacune → externe déclenchée + citation URL · T3 hors-ligne propre +
échec source → incertitude · T4 cache 1er/2e passage (0 net au 2e) ·
T5 zéro API IA (scan AST + runtime + garde URL) · T6 incrémental mtime ·
T7 conversions + injection bloquée. Les sources externes sont simulées
(monkeypatch) : aucun réseau requis pour la suite.

## 5. Étendre

- **Nouvelle source** : un fetcher `fetch_xxx(query, compteur, timeout)` dans
  `external_fetch.py` + une entrée dans `config.json → reseau.sources_autorisees`
  + (si stockable) type ajouté à `store._STORABLE`.
- **Nouvelle compétence** : un dict `{id, matcher, run}` dans `skills.SKILLS`
  ou un module externe listé dans `config.json → competences.modules_supplementaires`.
- **Nouveau corpus local** : déposer des fichiers dans `data/knowledge/`
  (ingérés par `scripts/ingest_catalogs.py`) — `docs_locaux.chemins` les
  indexe automatiquement à la prochaine requête.
- **Interdire/oublier** : `store.oublie_source(source_ou_url, cfg)`.

## 6. Limites assumées

La reformulation/restauration du texte reste celle du raisonneur local
(135M) — l'acquisition fiabilise les faits (citations, chiffres exacts des
outils, repli honnête) mais pas le style. DuckDuckGo HTML est fragile (pas
stocké). Le PDF illisible est ignoré. Le cache stocke les sources à contenu
stable (Wikipedia/RSS/REST whitelistés), jamais les snippets de recherche.
