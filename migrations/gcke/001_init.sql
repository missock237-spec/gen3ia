-- =============================================================
-- GCKE — SCHÉMA POSTGRESQL (déploiement VPS optionnel, gen3db)
-- Migration 001 : création — RÉVERSIBLE (voir 001_init.down.sql)
--
-- Le runtime GCKE utilise r2fs (documents JSON dans R2) par défaut
-- sur le VPS 2 Go. Ce schéma offre le chemin PostgreSQL équivalent
-- (15 « tables » = les collections gcke_*) lorsque la base est
-- disponible : mêmes champs, mêmes index, mêmes statuts.
-- pgvector : NON requis ici — les vecteurs 512-d sont portés par les
-- tables gcke (float4[]) et comparés applicativement ; activer l'extension
-- pgvector + index HNSW est une évolution documentée (docs/gcke/).
-- =============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS knowledge_sources (
  id            TEXT PRIMARY KEY,
  url           TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('web','api','depot','manuel')),
  host          TEXT NOT NULL,
  titre         TEXT,
  licence       TEXT NOT NULL DEFAULT 'inconnue' CHECK (licence IN ('permissive','inconnue','restreinte')),
  suspendue     BOOLEAN NOT NULL DEFAULT FALSE,
  etat_http     JSONB   NOT NULL DEFAULT '{}',
  fiabilite_moyenne REAL NOT NULL DEFAULT 0.5 CHECK (fiabilite_moyenne BETWEEN 0 AND 1),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sources_host ON knowledge_sources (host);
CREATE INDEX IF NOT EXISTS idx_sources_suspendue ON knowledge_sources (suspendue);

CREATE TABLE IF NOT EXISTS documents (
  id            TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  url           TEXT NOT NULL,
  empreinte     TEXT NOT NULL,
  titre         TEXT NOT NULL DEFAULT '',
  texte         TEXT NOT NULL DEFAULT '',
  langue        TEXT NOT NULL DEFAULT 'fr' CHECK (langue IN ('fr','en','autre')),
  domaines      TEXT[] NOT NULL DEFAULT '{}',
  supersedes    TEXT,
  licence       TEXT NOT NULL DEFAULT 'inconnue',
  acquis_le     TIMESTAMPTZ NOT NULL DEFAULT now(),
  publie_le     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_empreinte ON documents (empreinte);
CREATE INDEX IF NOT EXISTS idx_documents_source ON documents (source_id);

CREATE TABLE IF NOT EXISTS document_versions (
  id            TEXT PRIMARY KEY,
  document_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL CHECK (version > 0),
  empreinte     TEXT NOT NULL,
  extrait       TEXT NOT NULL DEFAULT '',
  archive_le    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_docversions_document ON document_versions (document_id);

CREATE TABLE IF NOT EXISTS knowledge_domains (
  id            TEXT PRIMARY KEY,
  nom           TEXT NOT NULL UNIQUE,
  description   TEXT NOT NULL DEFAULT '',
  nb_affirmations INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS knowledge_concepts (
  id            TEXT PRIMARY KEY,
  canonique     TEXT NOT NULL UNIQUE,
  alias         TEXT[] NOT NULL DEFAULT '{}',
  domaines      TEXT[] NOT NULL DEFAULT '{}',
  nb_liens      INTEGER NOT NULL DEFAULT 0,
  embedding     REAL[]
);
CREATE INDEX IF NOT EXISTS idx_concepts_canonique_trgm ON knowledge_concepts (canonique text_pattern_ops);

CREATE TABLE IF NOT EXISTS knowledge_claims (
  id            TEXT PRIMARY KEY,
  sujet         TEXT NOT NULL,
  pred_cat      TEXT NOT NULL,
  objet         TEXT NOT NULL,
  contexte      TEXT NOT NULL DEFAULT '',
  domaine       TEXT NOT NULL DEFAULT 'general',
  sources       TEXT[] NOT NULL DEFAULT '{}',
  preuves       TEXT[] NOT NULL DEFAULT '{}',
  score_confiance REAL NOT NULL DEFAULT 0.3 CHECK (score_confiance BETWEEN 0 AND 1),
  statut        TEXT NOT NULL DEFAULT 'candidate'
                CHECK (statut IN ('candidate','corroborated','verified','disputed','outdated','rejected')),
  fraicheur     REAL NOT NULL DEFAULT 1 CHECK (fraicheur BETWEEN 0 AND 1),
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now(),
  valide_jusqua TIMESTAMPTZ,
  version       INTEGER NOT NULL DEFAULT 1,
  embedding     REAL[],
  obsolete      BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_claims_triplet ON knowledge_claims (sujet, pred_cat, objet);
CREATE INDEX IF NOT EXISTS idx_claims_statut ON knowledge_claims (statut);
CREATE INDEX IF NOT EXISTS idx_claims_sujet ON knowledge_claims (sujet);
CREATE INDEX IF NOT EXISTS idx_claims_domaine ON knowledge_claims (domaine);

CREATE TABLE IF NOT EXISTS knowledge_relations (
  id            TEXT PRIMARY KEY,
  sujet_id      TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE CASCADE,
  objet_id      TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE CASCADE,
  type          TEXT NOT NULL,
  affirmation_ids TEXT[] NOT NULL DEFAULT '{}',
  poids         REAL NOT NULL DEFAULT 1,
  historique    TEXT[] NOT NULL DEFAULT '{}',
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_relations_sujet ON knowledge_relations (sujet_id);
CREATE INDEX IF NOT EXISTS idx_relations_objet ON knowledge_relations (objet_id);

CREATE TABLE IF NOT EXISTS knowledge_evidence (
  id            TEXT PRIMARY KEY,
  document_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  source_id     TEXT NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  extrait       TEXT NOT NULL,
  position      INTEGER NOT NULL DEFAULT 0,
  affirmation_id TEXT REFERENCES knowledge_claims(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_affirmation ON knowledge_evidence (affirmation_id);

CREATE TABLE IF NOT EXISTS knowledge_embeddings (
  id            TEXT PRIMARY KEY,
  affirmation_id TEXT NOT NULL REFERENCES knowledge_claims(id) ON DELETE CASCADE,
  dimension     INTEGER NOT NULL DEFAULT 512,
  vecteur       REAL[] NOT NULL,
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_embeddings_affirmation ON knowledge_embeddings (affirmation_id);

CREATE TABLE IF NOT EXISTS knowledge_conflicts (
  id            TEXT PRIMARY KEY,
  affirmation_a TEXT NOT NULL REFERENCES knowledge_claims(id) ON DELETE CASCADE,
  affirmation_b TEXT NOT NULL REFERENCES knowledge_claims(id) ON DELETE CASCADE,
  nature        TEXT NOT NULL CHECK (nature IN ('objet_different','signe_inverse','temporel')),
  resolution    TEXT NOT NULL DEFAULT 'ouverte' CHECK (resolution IN ('ouverte','majorite','fraicheur','autorite')),
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_conflicts_a ON knowledge_conflicts (affirmation_a);
CREATE INDEX IF NOT EXISTS idx_conflicts_b ON knowledge_conflicts (affirmation_b);

CREATE TABLE IF NOT EXISTS knowledge_jobs (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN ('decouverte_source','acquisition','comprehension','extraction','verification','consolidation','indexation','evaluation','publication')),
  cle_idempotence TEXT NOT NULL UNIQUE,
  entree        JSONB NOT NULL DEFAULT '{}',
  priorite      SMALLINT NOT NULL DEFAULT 5 CHECK (priorite BETWEEN 0 AND 9),
  essais        INTEGER NOT NULL DEFAULT 0,
  max_essais    INTEGER NOT NULL DEFAULT 4,
  etat          TEXT NOT NULL DEFAULT 'en_attente' CHECK (etat IN ('en_attente','en_cours','terminee','echec','dead_letter')),
  retenter_apres TIMESTAMPTZ NOT NULL DEFAULT now(),
  verrou        TEXT,
  verrou_jusqua TIMESTAMPTZ,
  erreur        TEXT,
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now(),
  maj_le        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jobs_etat ON knowledge_jobs (etat);
CREATE INDEX IF NOT EXISTS idx_jobs_priorite ON knowledge_jobs (priorite, cree_le);

CREATE TABLE IF NOT EXISTS knowledge_events (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL,
  cible         TEXT NOT NULL DEFAULT '',
  detail        JSONB NOT NULL DEFAULT '{}',
  horodatage    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_events_cible ON knowledge_events (cible);
CREATE INDEX IF NOT EXISTS idx_events_type ON knowledge_events (type);

CREATE TABLE IF NOT EXISTS knowledge_evaluations (
  id            TEXT PRIMARY KEY,
  cible_type    TEXT NOT NULL CHECK (cible_type IN ('affirmation','reponse','pipeline')),
  cible_id      TEXT NOT NULL,
  score         REAL NOT NULL CHECK (score BETWEEN 0 AND 1),
  detail        JSONB NOT NULL DEFAULT '{}',
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_evaluations_cible ON knowledge_evaluations (cible_id);

CREATE TABLE IF NOT EXISTS knowledge_versions (
  id            TEXT PRIMARY KEY,
  affirmation_id TEXT NOT NULL REFERENCES knowledge_claims(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL,
  contenu       JSONB NOT NULL,
  note          TEXT NOT NULL DEFAULT '',
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_versions_affirmation ON knowledge_versions (affirmation_id, version DESC);

CREATE TABLE IF NOT EXISTS user_private_memory (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('semantique','episodique','procedurale','relationnelle','temporelle')),
  contenu       TEXT NOT NULL,
  meta          JSONB NOT NULL DEFAULT '{}',
  embedding     REAL[],
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_usermemory_user ON user_private_memory (user_id);
-- Isolement : toute lecture doit filtrer par user_id (index dédié) —
-- l'API n'expose AUCUN accès cross-utilisateur.

COMMIT;
