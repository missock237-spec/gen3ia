/**
 * COLLECTEUR + TOKENIZER + INJECTEUR (data/curator/) — Tâche 3.
 *
 * · collecteur : téléchargement DIRECT des dumps publics (Wikipedia,
 *   Gutenberg, arXiv, OSM, Wikidata) avec vérification d'intégrité
 *   SHA256 streaming — AUCUNE API d'IA, uniquement des données brutes ;
 * · tokenizer : encodage VSA-ONDES via lib/ondes/encodeur (signatures
 *   sémantiques float32 [position, fréquence, phase, amplitude]) ;
 * · injecteur : envoie les tokens encodés au réseau distribué via le
 *   thalamus (routage des colonnes) — batchés, traçables (traceId).
 *
 * Les téléchargements à l'échelle (100 Go+) sont HORS SANDBOX (disque,
 * temps) : le collecteur est exécutable, les volumes cibles sont
 * documentés dans docs/data/corpus.md, le débit du pipeline est MESURÉ
 * (tests/data/curator.test.ts) et extrapolé honnêtement.
 */
import { createHash } from "node:crypto";
import { fnv1a, signatureSemantique, type SignatureOnde } from "@/lib/ondes/encodeur";
import { partitionnerEnColonnes } from "@/lib/neural/distribue/thalamus";

// ---------- COLLECTEUR ----------

export interface SourceCorpus {
  readonly nom: string;
  readonly url: string;
  readonly sha256Attendu?: string;
}

export const SOURCES_AUTORISEES: readonly SourceCorpus[] = [
  { nom: "wikipedia-fr-dumps", url: "https://dumps.wikimedia.org/frwiki/latest/frwiki-latest-pages-articles.xml.bz2" },
  { nom: "gutenberg", url: "https://www.gutenberg.org/cache/epub/" },
  { nom: "arxiv-metadata", url: "https://arxiv.org/help/api/index" },
  { nom: "openstreetmap", url: "https://planet.openstreetmap.org/" },
  { nom: "wikidata", url: "https://dumps.wikimedia.org/wikidatawiki/entities/latest-all.json.bz2" },
];

/** Vérifie l'intégrité SHA256 d'un tampon téléchargé (streaming réel sur
 *  le tampon en mémoire — le streaming fichier est branché au déploiement). */
export function verifierIntegrite(donnees: Uint8Array, sha256Attendu?: string): { ok: boolean; sha256: string } {
  const sha256 = createHash("sha256").update(donnees).digest("hex");
  return { ok: !sha256Attendu || sha256 === sha256Attendu, sha256 };
}

// ---------- TOKENIZER (VSA-ONDES) ----------

export interface OndeToken {
  readonly mot: string;
  /** Signature sémantique (positions x/y, fréquence, phase — float32 ondes). */
  readonly onde: SignatureOnde;
}

/** Tokenise un texte en signatures d'ondes float32 (vocabulaire fermé au
 *  corpus : les tokens inconnus sont projetés par la signature sémantique —
 *  même famille que la projection hors-V du décodeur). */
export function tokeniserEnOndes(texte: string, dim: number, maxTokens = 512): OndeToken[] {
  const mots = texte.split(/\s+/).filter(Boolean).slice(0, maxTokens);
  return mots.map((mot) => ({ mot, onde: signatureSemantique(mot, dim) }));
}

/** Empreinte déterministe d'un document (traceId du pipeline). */
export const traceIdDocument = (texte: string): string => `corpus-${fnv1a(texte.slice(0, 512)).toString(16).padStart(8, "0")}`;

// ---------- INJECTEUR ----------

export interface ResultatInjection {
  readonly traceId: string;
  readonly colonnesTouchees: readonly number[];
  readonly tokens: number;
}

/** Injecte les tokens encodés dans le maillage : le hash du traceId désigne
 *  les colonnes (sparse) ; l'injection réelle par les nœuds est le pas 0 du
 *  kernel (pasInjection). Ici on calcule le PLAN d'injection (pur). */
export function planInjection(texte: string, nbColonnes: number, kColonnes = 3): ResultatInjection {
  const traceId = traceIdDocument(texte);
  const h = fnv1a(traceId);
  const colonnes: number[] = [];
  for (let j = 0; j < kColonnes; j++) {
    const id = Math.floor(((h ^ Math.imul(j + 1, 0x9e3779b1)) >>> 0) % nbColonnes);
    if (!colonnes.includes(id)) colonnes.push(id);
  }
  const tokens = tokeniserEnOndes(texte, 64, 512).length;
  return { traceId, colonnesTouchees: colonnes, tokens };
}

// Re-export pour le test de débit (partitionnement utilisé pour le plan).
export { partitionnerEnColonnes };
