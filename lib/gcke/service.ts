import { acquérirDocument, déclarerSource, hostDe } from "./acquisition";
import { embarquer } from "./embedding";
import { IndexBM25 } from "./bm25";
import { assurerConcept, connecterAffirmation } from "./graph";
import { idAffirmation, idAleatoire } from "./ids";
import { mémoriser, rappeler } from "./memory-private";
import { Pipeline, sécuriserEntrée, type HandlersPipeline } from "./pipeline";
import { raisonner, chaîneCausale } from "./reasoning";
import { MoteurRecherche } from "./retrieval";
import { analyserTexteAcquis, clôturerExtrait } from "./security";
import { détecterConflit, vérifierAffirmation, traçabilitéVérification } from "./verification";
import { comprendre } from "./understanding";
import { dédupliquerBrutes, extraireAffirmations, matérialiser } from "./extraction";
import { fusionnerDoublons, marquerObsolete } from "./evolution";
import { GckeStore } from "./store";
import type { Affirmation, DocumentConnaissance, Evenement, Source } from "./types";

/**
 * ORCHESTRATEUR GCKE — façade unique branchée par les API et le worker.
 *
 * Implémente le pipeline autonome (Partie 6) dans l'ordre obligatoire :
 * découverte → accessibilité → acquisition → nettoyage → normalisation →
 * déduplication → compréhension → extraction → vérification → comparaison →
 * contradictions → relations → consolidation → indexation → évaluation →
 * publication (statut candidate/corroborated/verified — JAMAIS « connaissance
 * vérifiée » d'office).
 */

export class GckeService {
  readonly store: GckeStore;
  readonly recherche: MoteurRecherche;
  readonly pipeline: Pipeline;
  private indexBM25Docs = new IndexBM25();

  constructor(store?: GckeStore) {
    this.store = store ?? new GckeStore();
    this.recherche = new MoteurRecherche(this.store);
    this.pipeline = new Pipeline(this.store, this.handlersPipeline());
  }

  // ── Enregistrement d'une source (découverte + accessibilité) ─────────

  async déclarerSource(url: string, type: Source["type"] = "web", titre?: string): Promise<Source> {
    const source = await déclarerSource(this.store, url, type, titre);
    await this.journaliser("source.declaree", source.id, { url });
    await this.pipeline.enfiler("decouverte_source", `decouverte:${source.id}`, { sourceId: source.id }, 4);
    return source;
  }

  /** Accessibilité : ping HTTP court (statut + latence). */
  async vérifierAccessibilité(url: string): Promise<{ accessible: boolean; statut: number | null; latenceMs: number }> {
    const début = Date.now();
    try {
      const controleur = new AbortController();
      const minuteur = setTimeout(() => controleur.abort(), 8000);
      const r = await fetch(url, { method: "HEAD", signal: controleur.signal });
      clearTimeout(minuteur);
      return { accessible: r.ok, statut: r.status, latenceMs: Date.now() - début };
    } catch {
      return { accessible: false, statut: null, latenceMs: Date.now() - début };
    }
  }

  // ── Acquisition complète d'une URL (pipeline séquentiel) ─────────────

  async acquérirEtTraiter(sourceId: string, url: string): Promise<{
    document: DocumentConnaissance | null;
    affirmations: Affirmation[];
    raison: string;
  }> {
    const source = await this.store.source(sourceId);
    if (!source) throw new Error(`source inconnue: ${sourceId}`);

    const acquisition = await acquérirDocument(source, url);
    if (!acquisition.document) {
      await this.journaliser("acquisition.echec", sourceId, { url, raison: acquisition.raison });
      return { document: null, affirmations: [], raison: acquisition.raison };
    }
    let doc = acquisition.document;

    // Déduplication par empreinte (avec les documents existants du store).
    const existant = await this.store.document(doc.id);
    if (existant && existant.empreinte === doc.empreinte) {
      return { document: existant, affirmations: [], raison: "doublon_exact" };
    }
    if (existant && existant.empreinte !== doc.empreinte) {
      await this.store.enregistrerVersionDocument({ documentId: existant.id, version: 1, empreinte: existant.empreinte, extrait: existant.texte.slice(0, 400), archivéLe: new Date().toISOString() });
      doc = { ...doc, supersedes: existant.empreinte };
    }

    // Compréhension (langue, domaines, mots-clés, temporel).
    const compr = comprendre(doc.texte);
    doc = { ...doc, langue: compr.langue, domaines: compr.domaines };
    if (compr.signauxTemporels.some((s) => /^\d{4}$/.test(s))) {
      const année = compr.signauxTemporels.find((s) => /^\d{4}$/.test(s));
      if (année) doc = { ...doc, publieLe: `${année}-01-01T00:00:00.000Z` };
    }
    await this.store.enregistrerDocument(doc);
    this.indexBM25Docs.indexer(doc.id, `${doc.titre} ${doc.texte.slice(0, 2000)}`);

    // Sécurité : dégradation de fiabilité si la source tente l'injection.
    if (acquisition.injectionDetectee) {
      const pénalisée: Source = { ...source, fiabiliteMoyenne: Math.max(0.05, source.fiabiliteMoyenne - 0.2), updatedAt: new Date().toISOString() };
      await this.store.enregistrerSource(pénalisée);
      await this.journaliser("securite.injection_detectee", source.id, { url, labels: analyserTexteAcquis(doc.texte).labelsInjection });
    }

    // Extraction + matérialisation (idempotente par identité du triplet).
    // Les gabarits couvrent FR/EN ; « autre » → FR (faux amis FR les plus probables).
    const langueExtraction = doc.langue === "en" ? "en" : "fr";
    const brutes = dédupliquerBrutes(extraireAffirmations(doc.texte, langueExtraction));
    const créées: Affirmation[] = [];
    for (const brute of brutes.slice(0, 60)) {
      const a = matérialiser(brute, doc.id, doc.sourceId, langueExtraction);
      a.embedding = await embarquer(`${a.sujet} ${a.predCat.replace(/_/g, " ")} ${a.objet}`);

      const existante = await this.store.affirmation(a.id);
      if (existante) {
        // Même fait, source potentiellement nouvelle : ajouter si host distinct.
        const nouvelleSource = !existante.sources.includes(doc.sourceId);
        if (nouvelleSource) {
          const fusion: Affirmation = {
            ...existante,
            sources: [...new Set([...existante.sources, doc.sourceId])],
            preuves: [...new Set([...existante.preuves, doc.id])],
          };
          await this.store.enregistrerAffirmation(fusion);
          créées.push(fusion);
        }
        continue;
      }
      await this.store.enregistrerAffirmation(a);
      await this.store.enregistrerPreuve({ id: idAleatoire("pr"), documentId: doc.id, sourceId: doc.sourceId, extrait: a.contexte, position: doc.texte.indexOf(a.contexte.slice(0, 30)), affirmationId: a.id });
      créées.push(a);
    }

    // Comparaison + contradictions + consolidation graphe.
    for (const a of créées) {
      const rapport = await this.vérifierEtConsolider(a);
      void rapport;
    }
    this.recherche.invaliderIndex();
    await this.journaliser("acquisition.terminee", doc.id, { url, affirmations: créées.length, domaines: compr.domaines });
    return { document: doc, affirmations: créées, raison: "ok" };
  }

  /** Vérification complète + consolidation graphe d'une affirmation. */
  async vérifierEtConsolider(a: Affirmation): Promise<{ statut: string; hosts: number; conflits: number }> {
    // Sœurs potentiellement contradictoires : même sujet (approximatif) via le store.
    const sœurs: Affirmation[] = [];
    for (const statut of ["candidate", "corroborated", "verified", "disputed"] as const) {
      for (const autre of await this.store.affirmationsParStatut(statut, 300)) {
        if (autre.id !== a.id && autre.sujet === a.sujet && autre.predCat === a.predCat) sœurs.push(autre);
      }
    }
    const fiabilites = new Map<string, number>();
    for (const s of await this.store.sources(true)) fiabilites.set(s.id, s.fiabiliteMoyenne);
    const docs = new Map<string, DocumentConnaissance>();
    for (const sourceId of a.sources.slice(0, 5)) {
      const src = await this.store.source(sourceId);
      if (src) {
        const docId = (await this.store.rechercher<DocumentConnaissance>("documents", "sourceId", sourceId, 20))[0];
        if (docId) docs.set(docId.id, docId);
      }
    }

    const rapport = await vérifierAffirmation(a, sœurs, (id) => this.store.source(id), docs, fiabilites);
    for (const c of rapport.conflits) {
      const existant = await this.store.conflit(c.id);
      if (!existant) {
        await this.store.enregistrerConflit(c);
        await this.store.enregistrerAffirmation({ ...a, statut: "disputed" });
        await this.store.enregistrerEvenement({ id: idAleatoire("ev"), type: "verification.conflit", cible: a.id, detail: { conflit: c.id }, horodatage: new Date().toISOString() });
      }
    }
    await this.store.enregistrerAffirmation(rapport.affirmation);
    await this.store.enregistrerEvenement(traçabilitéVérification(a.id, rapport.décision, rapport.hosts.length));

    // Graphe : concepts + relation.
    const sujet = await assurerConcept(this.store, a.sujet, a.domaine, rapport.affirmation.embedding);
    const objet = await assurerConcept(this.store, a.objet, a.domaine);
    await connecterAffirmation(this.store, rapport.affirmation, sujet.id, objet.id);

    return { statut: rapport.affirmation.statut, hosts: rapport.hosts.length, conflits: rapport.conflits.length };
  }

  /** Recherche hybride avec traçabilité (preuves + contexte clôturé). */
  async chercher(requête: string, options: { domaine?: string; inclureObsoletes?: boolean } = {}) {
    const hits = await this.recherche.rechercher(requête, options);
    return hits.map((h) => ({
      id: h.affirmation.id,
      sujet: h.affirmation.sujet,
      predicat: h.affirmation.predCat,
      objet: h.affirmation.objet,
      statut: h.affirmation.statut,
      confiance: h.affirmation.scoreConfiance,
      fraicheur: h.affirmation.fraicheur,
      domaine: h.affirmation.domaine,
      sources: h.affirmation.sources,
      contexte: clôturerExtrait(h.affirmation.contexte, h.affirmation.sources[0] ?? "inconnue"),
      scores: { bm25: Math.round(h.scoreBM25 * 100) / 100, vectoriel: Math.round(h.scoreVectoriel * 1000) / 1000, graphe: Math.round(h.scoreGraphe * 100) / 100, final: Math.round(h.scoreFinal * 1000) / 1000 },
    }));
  }

  /** Raisonnement avec traçabilité. */
  raisonner(terme: string, cible?: string, causal = false) {
    return causal ? chaîneCausale(this.store, terme) : raisonner(this.store, terme, cible);
  }

  /** Mémoire privée (délégation isolée). */
  mémoire = {
    mémoriser: (userId: string, type: Parameters<typeof mémoriser>[2], contenu: string, meta?: Record<string, unknown>) => mémoriser(this.store, userId, type, contenu, meta),
    rappeler: (userId: string, requête: string, limite?: number) => rappeler(this.store, userId, requête, limite),
  };

  /** Fusion admin de doublons + obsolescence explicite. */
  fusionner = {
    doublons: (canonique: string, doublon: string) => fusionnerDoublons(this.store, canonique, doublon),
    obsolete: (id: string, raison: string) => marquerObsolete(this.store, id, raison),
  };

  // ── Handlers du pipeline (workers) ───────────────────────────────────

  private handlersPipeline(): HandlersPipeline {
    return {
      decouverte_source: async (entree) => {
        const sourceId = String(entree.sourceId ?? "");
        const source = await this.store.source(sourceId);
        if (!source) throw new Error("source introuvable");
        const accès = await this.vérifierAccessibilité(source.url);
        await this.store.fusionner("sources", sourceId, { etatHttp: { dernierAccès: new Date().toISOString(), statut: String(accès.statut ?? "ko") } });
        if (accès.accessible) {
          return { nouvelleTâches: [{ type: "acquisition", entree: { sourceId, url: source.url }, priorite: 4 }], note: `HTTP ${accès.statut} en ${accès.latenceMs}ms` };
        }
        throw new Error(`source injoignable (HTTP ${accès.statut})`);
      },
      acquisition: async (entreeBrute) => {
        const entree = sécuriserEntrée(entreeBrute);
        const résultat = await this.acquérirEtTraiter(String(entree.sourceId), String(entree.url));
        if (résultat.raison !== "ok" && résultat.raison !== "doublon_exact") throw new Error(résultat.raison);
        return { note: `${résultat.affirmations.length} affirmations (${résultat.raison})` };
      },
      verification: async (entree) => {
        const a = await this.store.affirmation(String(entree.affirmationId ?? ""));
        if (!a) throw new Error("affirmation introuvable");
        const rapport = await this.vérifierEtConsolider(a);
        return { note: `${rapport.statut} (hosts=${rapport.hosts}, conflits=${rapport.conflits})` };
      },
      evaluation: async (entree) => {
        const affirmationId = String(entree.affirmationId ?? "");
        const a = await this.store.affirmation(affirmationId);
        if (!a) throw new Error("affirmation introuvable");
        const score = Math.round((a.scoreConfiance * 0.7 + a.fraicheur * 0.3) * 100) / 100;
        await this.store.enregistrerEvaluation({ id: idAleatoire("ev"), cibleType: "affirmation", cibleId: affirmationId, score, detail: { statut: a.statut }, creeLe: new Date().toISOString() });
        return { note: `score=${score}` };
      },
      comprehension: async () => ({ note: "géré en ligne dans acquérirEtTraiter" }),
      extraction: async () => ({ note: "géré en ligne dans acquérirEtTraiter" }),
      consolidation: async () => ({ note: "géré en ligne dans vérifierEtConsolider" }),
      indexation: async () => { this.recherche.invaliderIndex(); return { note: "index invalidé" }; },
      publication: async () => ({ note: "publication = statuts explicites, rien à faire" }),
    };
  }

  private async journaliser(type: string, cible: string, detail: Record<string, unknown>): Promise<Evenement> {
    const e: Evenement = { id: idAleatoire("ev"), type, cible, detail, horodatage: new Date().toISOString() };
    await this.store.enregistrerEvenement(e);
    return e;
  }

  /** Santé globale (API /knowledge/health). */
  async santé() {
    const [candidates, corroborées, vérifiées, disputées, obsolètes, tachesAttente, deadLetter] = await Promise.all([
      this.store.compter("affirmations", "statut", "candidate"),
      this.store.compter("affirmations", "statut", "corroborated"),
      this.store.compter("affirmations", "statut", "verified"),
      this.store.compter("affirmations", "statut", "disputed"),
      this.store.compter("affirmations", "statut", "outdated"),
      this.store.compter("taches", "etat", "en_attente"),
      this.store.compter("taches", "etat", "dead_letter"),
    ]);
    return {
      ok: true,
      moteur: "gcke-1.0",
      connaissances: { candidates, corroborées, vérifiées, disputées, obsolètes, total: candidates + corroborées + vérifiées + disputées + obsolètes },
      pipeline: { tachesAttente, deadLetter },
      memoireRamMo: Math.round(process.memoryUsage().rss / 1024 / 1024),
    };
  }
}

/** Singleton paresseux (un seul index BM25 par processus). */
let singleton: GckeService | null = null;
export function getGckeService(): GckeService {
  singleton ??= new GckeService();
  return singleton;
}

export { hostDe, idAffirmation, détecterConflit };
