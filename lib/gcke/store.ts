import { getR2Fs, type Firestore } from "@/lib/r2fs";

import type {
  Affirmation,
  Concept,
  Conflit,
  DocumentConnaissance,
  Domaine,
  Evenement,
  Evaluation,
  MemoirePrivee,
  Preuve,
  Relation,
  Source,
  Tache,
  VersionConnaissance,
  VersionDocument,
} from "./types";

/**
 * STORE GCKE — couche de persistance par-dessus r2fs (la base documentaire
 * JSON de Gen3ia dans R2, écrites conditionnelles If-Match — voir
 * lib/r2fs). Collections `gcke_*` : l'équivalent documentaire des tables
 * PostgreSQL décrites dans migrations/gcke/001_init.sql (même champ,
 * mêmes index — le chemin SQL sert au déploiement VPS optionnel).
 *
 * La couche est INTENTIONNELLEMENT mince : pas de cache, pas d'ORM —
 * chaque moteur (acquisition, extraction, vérification…) appelle ici et
 * reste testable via le mock standard de r2fs (pattern lib/r2fs/r2fs.test.ts).
 */

export const COLLECTIONS = {
  sources: "gcke_sources",
  documents: "gcke_documents",
  documentVersions: "gcke_document_versions",
  domaines: "gcke_domains",
  concepts: "gcke_concepts",
  affirmations: "gcke_claims",
  relations: "gcke_relations",
  preuves: "gcke_evidence",
  conflits: "gcke_conflicts",
  taches: "gcke_jobs",
  evenements: "gcke_events",
  evaluations: "gcke_evaluations",
  versions: "gcke_versions",
  memoirePrivee: "gcke_user_private_memory",
} as const;

export class GckeStore {
  private readonly db: Firestore;

  constructor(db?: Firestore) {
    this.db = db ?? getR2Fs();
  }

  private col(nom: keyof typeof COLLECTIONS) {
    return this.db.collection(COLLECTIONS[nom]);
  }

  /** Écriture idempotente (upsert) d'un document typé. */
  async enregistrer<T extends object>(nom: keyof typeof COLLECTIONS, id: string, data: T): Promise<void> {
    await this.col(nom).doc(id).set(data as Record<string, unknown>);
  }

  async fusionner<T extends object>(nom: keyof typeof COLLECTIONS, id: string, patch: Partial<T>): Promise<void> {
    await this.col(nom).doc(id).set(patch as Record<string, unknown>, { merge: true });
  }

  async lire<T>(nom: keyof typeof COLLECTIONS, id: string): Promise<T | null> {
    const snap = await this.col(nom).doc(id).get();
    return snap.exists ? (snap.data() as unknown as T) : null;
  }

  async supprimer(nom: keyof typeof COLLECTIONS, id: string): Promise<void> {
    await this.col(nom).doc(id).delete();
  }

  async rechercher<T>(
    nom: keyof typeof COLLECTIONS,
    champ: string,
    valeur: unknown,
    limite = 100,
  ): Promise<T[]> {
    const snap = await this.col(nom)
      .where(champ, "==", valeur)
      .limit(limite)
      .get();
    return snap.docs.map((d) => d.data() as unknown as T);
  }

  /** Liste paginée sans filtre (tâches, revue admin). */
  async lister<T>(nom: keyof typeof COLLECTIONS, limite = 100): Promise<T[]> {
    const snap = await this.col(nom).limit(limite).get();
    return snap.docs.map((d) => d.data() as unknown as T);
  }

  /** Comptage approximatif par requête indexée (borné — limite R2/RAM). */
  async compter(nom: keyof typeof COLLECTIONS, champ: string, valeur: unknown): Promise<number> {
    const snap = await this.col(nom).where(champ, "==", valeur).limit(200).get();
    return snap.docs.length;
  }

  // ── Raccourcis typés (lisibilité des moteurs) ─────────────────────────

  source(id: string) { return this.lire<Source>("sources", id); }
  sources(toutes = false) { return toutes ? this.lister<Source>("sources", 500) : this.rechercher<Source>("sources", "suspendue", false, 500); }
  enregistrerSource(s: Source) { return this.enregistrer("sources", s.id, s); }

  document(id: string) { return this.lire<DocumentConnaissance>("documents", id); }
  enregistrerDocument(d: DocumentConnaissance) { return this.enregistrer("documents", d.id, d); }

  affirmation(id: string) { return this.lire<Affirmation>("affirmations", id); }
  affirmationsParStatut(statut: Affirmation["statut"], limite = 200) { return this.rechercher<Affirmation>("affirmations", "statut", statut, limite); }
  enregistrerAffirmation(a: Affirmation) { return this.enregistrer("affirmations", a.id, a); }

  relation(id: string) { return this.lire<Relation>("relations", id); }
  relationsDe(sujetId: string) { return this.rechercher<Relation>("relations", "sujetId", sujetId); }
  enregistrerRelation(r: Relation) { return this.enregistrer("relations", r.id, r); }

  concept(id: string) { return this.lire<Concept>("concepts", id); }
  enregistrerConcept(c: Concept) { return this.enregistrer("concepts", c.id, c); }

  preuve(id: string) { return this.lire<Preuve>("preuves", id); }
  enregistrerPreuve(p: Preuve) { return this.enregistrer("preuves", p.id, p); }

  conflit(id: string) { return this.lire<Conflit>("conflits", id); }
  enregistrerConflit(c: Conflit) { return this.enregistrer("conflits", c.id, c); }

  tache(id: string) { return this.lire<Tache>("taches", id); }
  enregistrerTache(t: Tache) { return this.enregistrer("taches", t.id, t); }
  tachesParEtat(etat: Tache["etat"], limite = 50) { return this.rechercher<Tache>("taches", "etat", etat, limite); }

  evenements(limite = 100) { return this.lister<Evenement>("evenements", limite); }
  enregistrerEvenement(e: Evenement) { return this.enregistrer("evenements", e.id, e); }

  evaluations(cibleId: string) { return this.rechercher<Evaluation>("evaluations", "cibleId", cibleId); }
  enregistrerEvaluation(e: Evaluation) { return this.enregistrer("evaluations", e.id, e); }

  versionConnaissance(id: string) { return this.lire<VersionConnaissance>("versions", id); }
  enregistrerVersionConnaissance(v: VersionConnaissance) { return this.enregistrer("versions", v.id, v); }
  versionsDAffirmation(affirmationId: string) { return this.rechercher<VersionConnaissance>("versions", "affirmationId", affirmationId, 50); }

  versionDocument(id: string) { return this.lire<VersionDocument>("documentVersions", id); }
  enregistrerVersionDocument(v: VersionDocument) { return this.enregistrer("documentVersions", `dv_${v.documentId}_${v.version}`, v); }

  memoiresPrivees(userId: string) { return this.rechercher<MemoirePrivee>("memoirePrivee", "userId", userId, 200); }
  memoirePrivee(id: string) { return this.lire<MemoirePrivee>("memoirePrivee", id); }
  enregistrerMemoirePrivee(m: MemoirePrivee) { return this.enregistrer("memoirePrivee", m.id, m); }

  domaine(id: string) { return this.lire<Domaine>("domaines", id); }
  enregistrerDomaine(d: Domaine) { return this.enregistrer("domaines", d.id, d); }
}
