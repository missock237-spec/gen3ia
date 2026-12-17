/**
 * BM25 STANDALONE GCKE — index lexical inversé (Okapi BM25) sur le corpus
 * d'affirmations universelles.
 *
 * Distinction honnête avec l'existant : lib/knowledge/hybrid-search.ts est
 * un RERANK BM25 sur le pool vectoriel du RAG UTILISATEUR (pas d'index
 * inversé persisté). Le GCKE couvre le corpus UNIVERSEL (affirmations),
 * où le pool vectoriel seul ne suffit pas : un fait peut partager aucune
 * forme lexicale avec la question (synonymie via le graphe) — un vrai
 * index inversé, reconstruit paresseusement à partir du store, est donc
 * construit ici. Zéro dépendance, borné en mémoire (corpus affirmations).
 */

const K1 = 1.5;
const B = 0.75;

const STOPWORDS = new Set([
  "le", "la", "les", "un", "une", "des", "de", "du", "et", "ou", "au", "aux", "ce", "cet",
  "cette", "ces", "ne", "pas", "plus", "pour", "par", "avec", "dans", "sur", "en", "y",
  "a", "se", "sa", "son", "ses", "leur", "leurs", "nous", "vous", "je", "me", "te", "ils",
  "elles", "on", "mais", "comme", "tout", "tous", "toute", "toutes", "est", "sont", "peut",
  "être", "qui", "que", "quoi", "dont", "the", "an", "of", "to", "and", "or", "in", "on",
  "for", "with", "is", "are", "be", "do", "you", "your", "it", "at", "this", "that", "was",
  "were", "been", "have", "has", "had", "not", "but", "from", "what", "which", "how", "why",
]);

export function tokeniser(texte: string): string[] {
  return texte
    .toLowerCase()
    .normalize("NFC")
    .split(/[^a-zà-ÿ0-9]+/u)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

interface EntreeIndex {
  termes: Map<string, number>;
  longueur: number;
}

export class IndexBM25 {
  private readonly entrees = new Map<string, EntreeIndex>();
  private readonly postings = new Map<string, Set<string>>();
  private totalDocs = 0;
  private totalLongueur = 0;

  indexer(id: string, texte: string): void {
    this.retirer(id);
    const tokens = tokeniser(texte);
    const termes = new Map<string, number>();
    for (const t of tokens) termes.set(t, (termes.get(t) ?? 0) + 1);
    for (const t of termes.keys()) {
      if (!this.postings.has(t)) this.postings.set(t, new Set());
      this.postings.get(t)!.add(id);
    }
    this.entrees.set(id, { termes, longueur: tokens.length });
    this.totalDocs += 1;
    this.totalLongueur += tokens.length;
  }

  retirer(id: string): void {
    const existant = this.entrees.get(id);
    if (!existant) return;
    for (const t of existant.termes.keys()) this.postings.get(t)?.delete(id);
    this.entrees.delete(id);
    this.totalDocs -= 1;
    this.totalLongueur -= existant.longueur;
  }

  contient(id: string): boolean {
    return this.entrees.has(id);
  }

  get taille(): number {
    return this.totalDocs;
  }

  /** Documents contenant au moins un terme de la requête (pool candidats). */
  candidats(requete: string): string[] {
    const vus = new Set<string>();
    for (const t of tokeniser(requete)) {
      for (const id of this.postings.get(t) ?? []) vus.add(id);
    }
    return [...vus];
  }

  /** Score BM25 de la requête pour un document indexé (0 si absent). */
  score(requete: string, id: string): number {
    const entree = this.entrees.get(id);
    if (!entree || this.totalDocs === 0) return 0;
    const longueurMoy = this.totalLongueur / this.totalDocs;
    let total = 0;
    for (const t of new Set(tokeniser(requete))) {
      const tf = entree.termes.get(t);
      if (!tf) continue;
      const df = this.postings.get(t)?.size ?? 0;
      if (df === 0) continue;
      const idf = Math.log(1 + (this.totalDocs - df + 0.5) / (df + 0.5));
      const norm = tf * (K1 + 1) / (tf + K1 * (1 - B + B * (entree.longueur / Math.max(1, longueurMoy))));
      total += idf * norm;
    }
    return total;
  }
}
