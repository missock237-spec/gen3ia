import { z } from "zod";

/**
 * TYPES GCKE — GEN3IA COGNITIVE KNOWLEDGE ENGINE.
 *
 * Le GCKE est la couche de CONNAISSANCE UNIVERSELLE de Gen3ia : faits
 * structurés (sujet-prédicat-objet), vérifiés multi-sources, reliés en
 * graphe, servables à tous les agents. Il est DISTINCT du RAG utilisateur
 * (lib/knowledge — documents par utilisateur/projet) et de la mémoire
 * conversationnelle (lib/chat, lib/memory) : aucune de ces couches ne
 * gère des affirmations vérifiées multi-sources avec traçabilité complète.
 *
 * Stockage : collections r2fs `gcke_*` (documents JSON dans R2 — la base
 * de production de Gen3ia depuis la migration R2 totale, voir
 * lib/firebase/admin.ts). Le schéma SQL équivalent (migrations/gcke/)
 * sert au déploiement PostgreSQL optionnel (VPS gen3db) — même champ,
 * mêmes index.
 */

/** Statut de vérification d'une affirmation (cycle de vie complet). */
export const STATUTS_VERIFICATION = [
  "candidate",
  "corroborated",
  "verified",
  "disputed",
  "outdated",
  "rejected",
] as const;
export type StatutVerification = (typeof STATUTS_VERIFICATION)[number];

export const REGISTRE = ["universel"] as const;
export const NIVEAUX_ACCES = ["public", "org", "prive"] as const;
export type NiveauAcces = (typeof NIVEAUX_ACCES)[number];

/** Une source d'acquisition (connecteur web/API/dépôt autorisé). */
export const SourceSchema = z.object({
  id: z.string(),
  /** URL canonique de la source (racine ou flux). */
  url: z.string(),
  type: z.enum(["web", "api", "depot", "manuel"]),
  /** Domaine (host) — sert à la règle anti-copies : même host ≠ confirmation indépendante. */
  host: z.string(),
  titre: z.string().optional(),
  /** Licence déclarée ou détectée (permissive, inconnue, restreinte). */
  licence: z.enum(["permissive", "inconnue", "restreinte"]).default("inconnue"),
  /** true = acquisition suspendue par l'administrateur. */
  suspendue: z.boolean().default(false),
  /** ETag/last-modified vus lors du dernier passage (surveillance de mise à jour). */
  etatHttp: z.record(z.string(), z.string()).default({}),
  fiabiliteMoyenne: z.number().min(0).max(1).default(0.5),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Source = z.infer<typeof SourceSchema>;

/** Document acquis (contenu brut nettoyé), versionné. */
export const DocumentSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  url: z.string(),
  /** Empreinte SHA-256 du contenu normalisé — base de la déduplication. */
  empreinte: z.string(),
  titre: z.string(),
  texte: z.string(),
  langue: z.enum(["fr", "en", "autre"]).default("fr"),
  domaines: z.array(z.string()).default([]),
  /** true si une version antérieure du même document existe (gcke_document_versions). */
  supersedes: z.string().optional(),
  licence: z.string().default("inconnue"),
  acquisLe: z.string(),
  /** Horodatage de publication du document si détectable (obsolescence). */
  publieLe: z.string().optional(),
});
export type DocumentConnaissance = z.infer<typeof DocumentSchema>;

export const VersionDocumentSchema = z.object({
  documentId: z.string(),
  version: z.number().int().positive(),
  empreinte: z.string(),
  extrait: z.string(),
  archivéLe: z.string(),
});
export type VersionDocument = z.infer<typeof VersionDocumentSchema>;

export const DomaineSchema = z.object({
  id: z.string(),
  nom: z.string(),
  description: z.string().default(""),
  nbAffirmations: z.number().int().nonnegative().default(0),
});
export type Domaine = z.infer<typeof DomaineSchema>;

export const ConceptSchema = z.object({
  id: z.string(),
  /** Forme canonique (normalisée : casse, accents conservés). */
  canonique: z.string(),
  alias: z.array(z.string()).default([]),
  domaines: z.array(z.string()).default([]),
  nbLiens: z.number().int().nonnegative().default(0),
  embedding: z.array(z.number()).optional(),
});
export type Concept = z.infer<typeof ConceptSchema>;

/**
 * AFFIRMATION — l'unité de connaissance universelle : sujet-prédicat-objet
 * avec sources, preuves, contexte, confiance, statut, dates et version.
 */
export const AffirmationSchema = z.object({
  id: z.string(),
  sujet: z.string(),
  predCat: z.string(),
  objet: z.string(),
  /** Phrase d'origine normalisée (contexte de la découverte). */
  contexte: z.string(),
  domaine: z.string(),
  /** IDs des sources DISTINCTES (par host — copies exclues). */
  sources: z.array(z.string()).default([]),
  /** IDs des preuves (extraits + localisation). */
  preuves: z.array(z.string()).default([]),
  scoreConfiance: z.number().min(0).max(1).default(0.3),
  statut: z.enum(STATUTS_VERIFICATION).default("candidate"),
  /** Score de fraîcheur 0..1 (décroît avec l'âge et les signaux de péremption). */
  fraicheur: z.number().min(0).max(1).default(1),
  creeLe: z.string(),
  /** Date de validité estimée — null = toujours vraie (faits stables). */
  valideJusquA: z.string().nullable().default(null),
  version: z.number().int().positive().default(1),
  embedding: z.array(z.number()).optional(),
  /** Vraie si détectée périmée par le moteur d'évolution (conservée, pas supprimée). */
  obsolete: z.boolean().default(false),
});
export type Affirmation = z.infer<typeof AffirmationSchema>;

export const RelationSchema = z.object({
  id: z.string(),
  sujetId: z.string(),
  objetId: z.string(),
  /** Type relationnel canonique (est_un, permet, cause, contient, cite…). */
  type: z.string(),
  affirmationIds: z.array(z.string()).default([]),
  poids: z.number().min(0).default(1),
  /** Historique des versions de la relation (ids d'affirmations supersedées). */
  historique: z.array(z.string()).default([]),
  creeLe: z.string(),
});
export type Relation = z.infer<typeof RelationSchema>;

export const PreuveSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  sourceId: z.string(),
  /** Extrait exact cité (traçabilité). */
  extrait: z.string(),
  /** Position approximative (offset caractère) dans le document. */
  position: z.number().int().nonnegative().default(0),
  affirmationId: z.string().optional(),
});
export type Preuve = z.infer<typeof PreuveSchema>;

export const ConflitSchema = z.object({
  id: z.string(),
  affirmationA: z.string(),
  affirmationB: z.string(),
  /** Nature du désaccord (objet différent pour même sujet+prédicat…). */
  nature: z.enum(["objet_different", "signe_inverse", "temporel"]),
  resolution: z.enum(["ouverte", "majorite", "fraicheur", "autorite"]).default("ouverte"),
  creeLe: z.string(),
});
export type Conflit = z.infer<typeof ConflitSchema>;

/** Tâche du pipeline continu (persistée, idempotente, reprenable). */
export const TacheSchema = z.object({
  id: z.string(),
  type: z.enum([
    "decouverte_source",
    "acquisition",
    "comprehension",
    "extraction",
    "verification",
    "consolidation",
    "indexation",
    "evaluation",
    "publication",
  ]),
  /** Clé d'idempotence : re-exécuter ne duplique pas l'effet. */
  cleIdempotence: z.string(),
  entree: z.record(z.string(), z.unknown()).default({}),
  priorite: z.number().int().min(0).max(9).default(5),
  essais: z.number().int().nonnegative().default(0),
  maxEssais: z.number().int().positive().default(4),
  etat: z.enum(["en_attente", "en_cours", "terminee", "echec", "dead_letter"]).default("en_attente"),
  /** Prochaine exécution tentée à (epoch ms) — backoff exponentiel. */
  retenterApres: z.number().nonnegative().default(0),
  verrou: z.string().nullable().default(null),
  verrouJusquA: z.number().nonnegative().default(0),
  erreur: z.string().nullable().default(null),
  creeLe: z.string(),
  majLe: z.string(),
});
export type Tache = z.infer<typeof TacheSchema>;

export const EvenementSchema = z.object({
  id: z.string(),
  type: z.string(),
  cible: z.string().default(""),
  detail: z.record(z.string(), z.unknown()).default({}),
  horodatage: z.string(),
});
export type Evenement = z.infer<typeof EvenementSchema>;

export const EvaluationSchema = z.object({
  id: z.string(),
  cibleType: z.enum(["affirmation", "reponse", "pipeline"]),
  cibleId: z.string(),
  score: z.number().min(0).max(1),
  detail: z.record(z.string(), z.unknown()).default({}),
  creeLe: z.string(),
});
export type Evaluation = z.infer<typeof EvaluationSchema>;

/** Version de connaissance (moteur d'évolution — rollback conservatif). */
export const VersionConnaissanceSchema = z.object({
  id: z.string(),
  affirmationId: z.string(),
  version: z.number().int().positive(),
  contenu: z.record(z.string(), z.unknown()),
  note: z.string().default(""),
  creeLe: z.string(),
});
export type VersionConnaissance = z.infer<typeof VersionConnaissanceSchema>;

/** Mémoire PRIVÉE par utilisateur — jamais mixée au corpus universel. */
export const MemoirePriveeSchema = z.object({
  id: z.string(),
  userId: z.string(),
  type: z.enum(["semantique", "episodique", "procedurale", "relationnelle", "temporelle"]),
  contenu: z.string(),
  meta: z.record(z.string(), z.unknown()).default({}),
  embedding: z.array(z.number()).optional(),
  creeLe: z.string(),
});
export type MemoirePrivee = z.infer<typeof MemoirePriveeSchema>;

/** Résultat de recherche hybride. */
export interface HitRecherche {
  affirmation: Affirmation;
  scoreBM25: number;
  scoreVectoriel: number;
  scoreGraphe: number;
  scoreFinal: number;
}
