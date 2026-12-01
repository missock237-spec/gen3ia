import "server-only";

/**
 * GEN3 TRAINING — CORPUS MULTIMODAUX GOUVERNÉS (plan §6.2).
 *
 * Chaque échantillon porte : provenance, licence, description, modalité,
 * qualité estimée, métadonnées, empreinte cryptographique SHA-256,
 * identifiant de version. Le pipeline REFUSE : doublons (dédup par
 * empreinte), licences incompatibles, qualité sous le seuil, contenus
 * malveillants (motifs interdits) — plan : « ne pas entraîner sur toutes
 * les données récupérées automatiquement ».
 */

import { createHash } from "node:crypto";

export type ModaliteCorpus = "texte" | "image" | "audio" | "video" | "multimodal";

export const LICENCES_AUTORISEES = new Set(["cc0", "cc-by", "cc-by-sa", "propriete-gen3ia", "domaine-public", "synthetique"]);

export interface EchantillonCorpus {
  readonly id: string;
  readonly modalite: ModaliteCorpus;
  readonly description: string;
  readonly provenance: string;
  readonly licence: string;
  /** Qualité estimée [0,1] (mesurée en amont, jamais inventée). */
  readonly qualite: number;
  readonly metadonnees: Record<string, unknown>;
  /** Données brutes sérialisables (texte, pixels, mel, latents…). */
  readonly donnees: unknown;
}

export interface EchantillonValide extends EchantillonCorpus {
  readonly empreinte: string;
  readonly versionCorpus: string;
}

export const MOTIFS_INTERDITS = [/<script/i, /javascript:/i, /\{\{.*\}\}/, /eval\(/i];

export class CorpusMultimodal {
  private readonly empreintes = new Set<string>();
  readonly valides: EchantillonValide[] = [];
  readonly rejets: Array<{ id: string; raison: string }> = [];
  readonly version: string;

  constructor(version = `corpus-${new Date().toISOString().slice(0, 10)}`) {
    this.version = version;
  }

  /** Ingestion avec DE DUP, licence, qualité, motifs malveillants. */
  ingerer(echantillon: EchantillonCorpus): boolean {
    const raison = (m: string): boolean => {
      this.rejets.push({ id: echantillon.id, raison: m });
      return false;
    };
    if (!LICENCES_AUTORISEES.has(echantillon.licence)) return raison(`licence refusée : ${echantillon.licence}`);
    if (echantillon.qualite < 0.3) return raison(`qualité insuffisante : ${echantillon.qualite}`);
    const descriptionString = typeof echantillon.description === "string" ? echantillon.description : JSON.stringify(echantillon.description);
    if (MOTIFS_INTERDITS.some((m) => m.test(descriptionString))) return raison("contenu potentiellement malveillant");
    const empreinte = this.empreinte(echantillon);
    if (this.empreintes.has(empreinte)) return raison("doublon (déduplication par empreinte)");
    this.empreintes.add(empreinte);
    this.valides.push({ ...echantillon, empreinte, versionCorpus: this.version });
    return true;
  }

  empreinte(e: EchantillonCorpus): string {
    return createHash("sha256").update(JSON.stringify([e.modalite, e.donnees, e.provenance])).digest("hex");
  }

  /** Répartition par modalité (audit du corpus). */
  statistiques(): Record<string, number> {
    return this.valides.reduce((acc, e) => ({ ...acc, [e.modalite]: (acc[e.modalite] ?? 0) + 1 }), {} as Record<string, number>);
  }

  /** Paires/triplets multimodaux synchronisés (corpus transversal §6.2). */
  pairesMultimodales(): Array<{ texte: EchantillonValide; cible: EchantillonValide }> {
    const textes = this.valides.filter((e) => e.modalite === "texte");
    return this.valides
      .filter((e) => e.modalite !== "texte" && e.modalite !== "multimodal")
      .flatMap((cible) => {
        const texte = textes.find((t) => t.metadonnees.concept === cible.metadonnees.concept);
        return texte ? [{ texte, cible }] : [];
      });
  }
}

/** Persiste le corpus validé (versionné). */
export async function sauvegarderCorpus(corpus: CorpusMultimodal, chemin: string): Promise<void> {
  const { mkdir, writeFile, rename } = await import("node:fs/promises");
  await mkdir(corpus.rejets.length >= 0 ? chemin.replace(/\/[^/]+$/, "") : ".", { recursive: true });
  const tmp = `${chemin}.tmp`;
  await writeFile(tmp, JSON.stringify({ version: corpus.version, statistiques: corpus.statistiques(), valides: corpus.valides, rejets: corpus.rejets }, null, 2));
  const { rename: renommer } = await import("node:fs/promises");
  await renommer(tmp, chemin);
}
