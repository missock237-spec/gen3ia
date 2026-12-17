# LIMITATIONS GCKE — honnêteté complète (Partie 13.13 de la mission)

Chaque limitation est RÉELLE (constatée pendant le développement), a un
test ou une mesure qui l'établit, et un chemin d'évolution documenté.

## Moteurs

1. **Extraction par gabarits lexicaux** (FR/EN ~26 règles). Précis et
   traçable mais couverture partielle : une phrase hors gabarit ne produit
   RIEN (choix assumé : jamais inventer). Évolution : extraction LLM
   optionnelle (`@huggingface/transformers` présent dans les deps) derrière
   la même interface `extraireAffirmations`, avec vérification renforcée
   (statut candidate permanent + corroboration obligatoire).
2. **Classification de domaines lexicale** (10 domaines à marqueurs).
   Faible sur textes ambigus — les ambiguïtés sont conservées en tableau,
   jamais forcées. Évolution : classifieur entraîné sur le corpus de
   domaines (lib/training), évalué avant remplacement.
3. **Embeddings lexicaux 512-d** (hashing déterministe, réutilisation
   Gen3ia). Capture le recouvrement lexical, pas la synonymie profonde.
   Évolution : sentence-transformers local chargé À LA DEMANDE dans le
   worker (jamais résident — VPS 2 Go).
4. **Recherche vectorielle par scan borné** (fenêtre ~240 affirmations par
   statut). Suffisant à l'échelle de démarrage ; l'index BM25 est réel
   mais reconstruit par processus. Évolution : pgvector + HNSW (SQL fourni)
   ou index ANN persisté.
5. **Graphe en r2fs** (pas de Neo4j/Apache AGE). BFS borné (profondeur 3,
   60-200 nœuds) pour ne jamais exploser la RAM. Évolution : AGE sur
   gen3db si les traversées deviennent un besoin produit.
6. **Acquisition sans rendu JavaScript** (fetch + cheerio) : les SPA ne
   livrent que leur squelette (documenté, raison `contenu_trop_court`).
   Évolution : service headless à la demande (hors VPS 2 Go).

## Pipeline

7. **Compteurs et listes bornés** (`limit 200`) : les vues admin/health
   reflètent un échantillon indexé, pas un COUNT(*) exact — l'honnêteté
   d'affichage est assumée (« échantillon »), jamais un chiffre fabriqué.
8. **Verrou distribué mono-instance** (champ verrou + expiration) : la
   reprise after crash est testée ; deux workers pm2 en parallèle sont
   supportés via les écritures conditionnelles r2fs mais sans garantie
   FIFO stricte. Évolution : file Redis/Upstash si multi-instances.
9. **Backoff plafonné à 30 min** et dead-letter après 4 essais : une
   panne R2 longue nécessite l'action admin « retenter » (console/API).

## Sécurité

10. **Redaction de secrets par motifs** : les formats exotiques non
    listés peuvent passer — le redact n'est pas un secret manager.
    Évolution : scan par modèle de détection d'entités + alerte admin.
11. **Détection d'injection par motifs FR/EN** : les paraphrases non
    répertoriées ne sont pas détectées ; la DÉFENSE principale reste le
    fencing (SOURCE_EXTERNE) + le statut candidate obligatoire des
    affirmations d'une source dégradée — pas la détection seule.

## Interface

12. **Console en onglets texte** (JSON/formulaires) : pas de rendu WebGL
    du graphe. Les données sont réelles ; la visualisation graphique est
    une évolution UI pure.
13. **API sans pagination cursors avancée** : `limit` simple partout
    (bornes 50-300). Évolution : cursors r2fs si les collections croissent.

## Infrastructure

14. **PostgreSQL fourni mais NON branché au runtime** (choix : ne pas
    dupliquer la source de vérité — r2fs est la base réelle Gen3ia).
    Le schéma SQL (15 tables, réversible) est prêt et testé en lecture
    manuelle uniquement — il n'est PAS exécuté par la CI (pas de gen3db
    dans les runners). L'activation se fait au déploiement VPS.
15. **GPU facultatif non exploité** : aucune opération cognitive ne
    requiert de GPU (choix VPS 2 Go) ; les entraînements restent dans
    lib/training (hors GCKE), avec évaluation + rollback, jamais
    automatiques (règle finale de la mission).
