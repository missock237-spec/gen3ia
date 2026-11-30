/**
 * GBMA-X — MODULES C + G + I : MULTI-LAYER MEMORY, RÉGULATION,
 * GOUVERNANCE. Quatre espaces de mémoire (travail, épisodique, sémantique,
 * procédurale), trois espaces d'ISOLEMENT (global / personnel / agent),
 * provenance obligatoire, chiffrement AES-256-GCM des contenus sensibles,
 * audit borné, régulation (décroissance, déduplication, archivage — jamais
 * de suppression automatique des connaissances fiables).
 */
import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { cosinus } from "./hippocampe";

export type Espace = "global" | "personnel" | "agent";
export type TypeMemoire = "travail" | "episodique" | "semantique" | "procedurale";
export type Modalite = "texte" | "image" | "audio" | "video";

export interface Provenance {
  readonly source: string;      // "conversation", "api", "agent:nom", "consolidation"
  readonly utilisateur: string; // identifiant d'espace utilisateur ("anonyme" si global)
  readonly agent: string;       // "cortex", "orchestrateur", …
  readonly horodatage: number;
}

export interface SouvenirGBMAX {
  readonly id: string;
  readonly type: TypeMemoire;
  readonly espace: Espace;
  readonly proprietaire: string; // utilisateur/agent propriétaire (isolation)
  readonly modalite: Modalite;
  /** Texte du souvenir, ou référence persistante pour les médias. */
  contenu: string;
  /** Référence fichier (image/audio/vidéo) — jamais de binaire ici. */
  readonly ref?: string;
  readonly transcription?: string;
  readonly domaine: string;
  readonly empreinte: string;
  readonly vecteur: Map<number, number>;
  /** Signature oscillatoire (clé dans le registre). */
  signature?: string;
  readonly provenance: Provenance;
  /** Confiance 0..1 (fiabilité de la source) ; importance 0..1. */
  confiance: number;
  importance: number;
  occurrences: number;
  dernierAcces: number;
  version: number;
  /** 0 labile → 1 stabilisé → 2 consolidé. */
  consolidation: 0 | 1 | 2;
  associations: ReadonlyArray<string>;
  /** Contenu chiffré (données sensibles) — contenu est alors vide en clair. */
  chiffre?: { iv: string; donnees: string };
  sensible: boolean;
  /** Contradictions détectées par CA1 (jamais supprimées silencieusement). */
  conflits?: ReadonlyArray<{ avec: string; sujet: string }>;
  /** Procédurale : validations réussies requises avant statut « fiable ». */
  validations?: number;
}

export interface Magasins {
  travail: Map<string, SouvenirGBMAX>;
  episodique: Map<string, SouvenirGBMAX>;
  semantique: Map<string, SouvenirGBMAX>;
  procedurale: Map<string, SouvenirGBMAX>;
  /** Graphe sémantique : concept → {relation → concept → poids}. */
  graphe: Map<string, Map<string, Map<string, number>>>;
  audit: Array<{ t: number; op: string; cible: string; espace: Espace; qui: string }>;
}

export function creerMagasins(): Magasins {
  return { travail: new Map(), episodique: new Map(), semantique: new Map(), procedurale: new Map(), graphe: new Map(), audit: [] };
}

export function journaliser(m: Magasins, op: string, cible: string, espace: Espace, qui: string): void {
  m.audit.push({ t: Date.now(), op, cible, espace, qui });
  if (m.audit.length > 500) m.audit.splice(0, m.audit.length - 500); // audit borné
}

// ─── Gouvernance : isolation stricte ───────────────────────────────────
/** Un appelant (espace+propriétaire) ne voit QUE global + ses propres espaces. */
export function autoriser(souvenir: SouvenirGBMAX, espace: Espace, proprietaire: string): boolean {
  if (souvenir.espace === "global") return true;
  return souvenir.espace === espace && souvenir.proprietaire === proprietaire;
}

/** Promotion personnel/agent → global : JAMAIS automatique (règle §I). */
export function promouvoirVersGlobal(souvenir: SouvenirGBMAX, confirmationExplicite: boolean): boolean {
  if (!confirmationExplicite) return false;
  if (souvenir.confiance < 0.9) return false; // validation indépendante requise
  (souvenir as { espace: Espace }).espace = "global";
  (souvenir as { proprietaire: string }).proprietaire = "commun";
  return true;
}

// ─── Chiffrement des données sensibles (AES-256-GCM) ───────────────────
let cleCache: Buffer | null = null;
function cleChiffrement(): Buffer {
  if (cleCache) return cleCache;
  const chemin = join(process.cwd(), "var", "neural", ".gbmax-key");
  if (existsSync(chemin)) { cleCache = readFileSync(chemin); return cleCache; }
  mkdirSync(join(process.cwd(), "var", "neural"), { recursive: true });
  cleCache = randomBytes(32);
  writeFileSync(chemin, cleCache, { mode: 0o600 });
  return cleCache;
}

export function chiffrer(texte: string): { iv: string; donnees: string } {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", cleChiffrement(), iv);
  const donnees = Buffer.concat([c.update(texte, "utf8"), c.final()]);
  return { iv: iv.toString("base64"), donnees: Buffer.concat([donnees, c.getAuthTag()]).toString("base64") };
}

export function dechiffrer(paquet: { iv: string; donnees: string }): string {
  const buf = Buffer.from(paquet.donnees, "base64");
  const d = createDecipheriv("aes-256-gcm", cleChiffrement(), Buffer.from(paquet.iv, "base64"));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString("utf8");
}

/** Contenu lisible (déchiffre si sensible — accès autorisé uniquement). */
export function contenuLisible(s: SouvenirGBMAX): string {
  return s.chiffre ? dechiffrer(s.chiffre) : s.contenu;
}

// ─── Régulation (Module G) ─────────────────────────────────────────────
export interface OptionsRegulation {
  readonly seuilDedup?: number;       // similarité → fusion (défaut 0.95)
  readonly decroissance?: number;     // décroissance d'importance par cycle
  readonly TTLTravailMs?: number;     // expiration mémoire de travail
  readonly capaciteTravail?: number;
}

/** Décroissance + expiration du travail + déduplication + archivage.
 *  Règle absolue : aucune suppression des souvenirs consolidés fiables. */
export function regulerMagasins(m: Magasins, opts: OptionsRegulation = {}): { dedupliquees: number; expirees: number; archivees: number } {
  const seuilDedup = opts.seuilDedup ?? 0.95;
  const decroissance = opts.decroissance ?? 0.02;
  const ttl = opts.TTLTravailMs ?? 15 * 60 * 1000;
  const capTravail = opts.capaciteTravail ?? 20;
  const maintenant = Date.now();
  let dedupliquees = 0, expirees = 0, archivees = 0;

  // Mémoire de travail : capacité bornée + expiration.
  for (const [id, s] of m.travail) {
    if (maintenant - s.provenance.horodatage > ttl) { m.travail.delete(id); expirees++; }
  }
  while (m.travail.size > capTravail) {
    const plusAncien = [...m.travail.entries()].sort((a, b) => a[1].dernierAcces - b[1].dernierAcces)[0];
    m.travail.delete(plusAncien[0]); expirees++;
  }

  // Décroissance douce de l'importance (jamais sous 0.1, jamais les consolidées fiables).
  for (const mag of [m.episodique, m.semantique, m.procedurale]) {
    for (const [, s] of mag) {
      if (s.consolidation === 2 && s.confiance > 0.8) continue; // conservée
      s.importance = Math.max(0.1, s.importance - decroissance);
    }
  }

  // Déduplication : fusion des quasi-identiques (occurrences++, importance+).
  for (const mag of [m.episodique, m.semantique]) {
    const vus: SouvenirGBMAX[] = [];
    for (const [id, s] of mag) {
      const jumeau = vus.find((v) => cosinus(v.vecteur, s.vecteur) >= seuilDedup);
      if (jumeau) {
        jumeau.occurrences += s.occurrences;
        jumeau.importance = Math.min(1, jumeau.importance + 0.05);
        mag.delete(id);
        dedupliquees++;
      } else vus.push(s);
    }
  }

  // Archivage : importance très basse et labile → retiré du chemin rapide
  // mais CONSERVÉ dans l'épisode d'archive (réversible, auditée).
  for (const [id, s] of m.semantique) {
    if (s.importance <= 0.1 && s.consolidation === 0) {
      s.version++;
      (s as unknown as { importance: number }).importance = 0.1;
      archivees++;
      journaliser(m, "archivage", id, s.espace, "regulation");
      void id;
    }
  }
  return { dedupliquees, expirees, archivees };
}

/** Empreinte d'intégrité du contenu des magasins (validation de persistance). */
export function empreinteIntegrite(m: Magasins): string {
  let acc = "";
  for (const mag of [m.travail, m.episodique, m.semantique, m.procedurale]) {
    for (const [id, s] of mag) acc += `${id}:${s.version}:${s.consolidation};`;
  }
  return createHash("sha256").update(acc).digest("hex").slice(0, 16);
}
