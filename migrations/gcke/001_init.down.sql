-- Migration 001 — ROLLBACK (réversible, sans perte de données créées après).
-- Attention : cet ordre détruit le schéma GCKE PostgreSQL (jamais appliqué
-- automatiquement — opération admin manuelle).

BEGIN;
DROP TABLE IF EXISTS user_private_memory CASCADE;
DROP TABLE IF EXISTS knowledge_versions CASCADE;
DROP TABLE IF EXISTS knowledge_evaluations CASCADE;
DROP TABLE IF EXISTS knowledge_events CASCADE;
DROP TABLE IF EXISTS knowledge_jobs CASCADE;
DROP TABLE IF EXISTS knowledge_conflicts CASCADE;
DROP TABLE IF EXISTS knowledge_embeddings CASCADE;
DROP TABLE IF EXISTS knowledge_evidence CASCADE;
DROP TABLE IF EXISTS knowledge_relations CASCADE;
DROP TABLE IF EXISTS knowledge_claims CASCADE;
DROP TABLE IF EXISTS knowledge_concepts CASCADE;
DROP TABLE IF EXISTS knowledge_domains CASCADE;
DROP TABLE IF EXISTS document_versions CASCADE;
DROP TABLE IF EXISTS documents CASCADE;
DROP TABLE IF EXISTS knowledge_sources CASCADE;
COMMIT;
