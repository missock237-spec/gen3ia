/**
 * VISION AVANCÉE GEN3 — client du moteur de vision installé sur le VPS
 * (maillon P0 vision, mandat 2026-12-14).
 *
 * Le service `gen3-vision` (127.0.0.1:8100) expose :
 *   · Depth-Anything V2-Small : carte de profondeur + dimensions ;
 *   · SAM ViT-B (facebook/sam-vit-base) : segmentation en segments
 *     (aire, boîte englobante, score IoU) via une grille 3×3 de points.
 *
 * gen3 utilise ce client pour ANALYSER des images (les siennes et celles
 * des utilisateurs) : structure spatiale, objets présents, cohérence 3D.
 * Modèles chargés À LA DEMANDE côté service et déchargés après usage
 * (RAM 2 Go) ; un seul traitement lourd à la fois (single-flight).
 * Échec honnête : jamais de résultat simulé — le client lève ou renvoie
 * l'erreur traçable du service. Fetch injectable pour les tests hors ligne.
 */

export type FetchVision = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_SANTE_MS = 2_500;
const TIMEOUT_VISION_MS = 600_000; // SAM + profondeur sur 1 vCPU
const TAILLE_MAX_BASE64 = 64 * 1024 * 1024;

export interface SegmentObjet {
  aire: number;
  boite: [number, number, number, number];
  score_iou: number;
}

export interface AnalyseVision {
  profondeur?: {
    carte_base64?: string;
    taille?: number[];
    duree_s?: number;
    modele?: string;
    erreur?: string;
  };
  segments?: {
    segments?: SegmentObjet[];
    nombre_segments?: number;
    duree_s?: number;
    modele?: string;
    erreur?: string;
  };
}

export interface SourceVision {
  /** URL publique (R2 ou web) de l'image à analyser. */
  url?: string;
  /** Buffer PNG/JPEG déjà en mémoire. */
  buffer?: Buffer;
  /** Analyse de profondeur (défaut true). */
  profondeur?: boolean;
  /** Segmentation SAM (défaut true). */
  segments?: boolean;
}

/** URL du service moteur-vision (localhost du VPS — jamais exposé). */
export function urlMoteurVision(): string {
  return (process.env.GEN3_VISION_URL || "http://127.0.0.1:8100").replace(/\/+$/, "");
}

/** Analyse avancée d'une image : profondeur (Depth-Anything) + segments (SAM).
 *  POST via node:http en production (SAM + profondeur peuvent durer > 300 s —
 *  le headersTimeout par défaut de fetch/undici couperait la connexion) ;
 *  le fetch injectable reste la voie des tests hors ligne. */
export async function analyserImageAvancee(
  source: SourceVision,
  fetchImpl: FetchVision | null = null,
): Promise<AnalyseVision> {
  const telecharge = fetchImpl ?? fetch;
  let brut: Buffer | null = null;
  if (source.buffer) {
    brut = source.buffer;
  } else if (source.url) {
    const telechargement = await telecharge(source.url, { signal: AbortSignal.timeout(60_000) });
    if (!telechargement.ok) throw new Error(`vision avancée : image téléchargée en échec HTTP ${telechargement.status}`);
    brut = Buffer.from(await telechargement.arrayBuffer());
  }
  if (!brut || brut.length < 1000) throw new Error("vision avancée : image source absente ou trop petite");

  const { appelMoteurVision } = await import("./fournisseur-moteur-vision");
  const { status, corps } = await appelMoteurVision(
    fetchImpl,
    `${urlMoteurVision()}/vision`,
    JSON.stringify({
      image_base64: brut.toString("base64"),
      profondeur: source.profondeur ?? true,
      segments: source.segments ?? true,
    }),
    TIMEOUT_VISION_MS,
  );
  if (status === 503) throw new Error("moteur-vision déjà occupé (single-flight) — réessayez plus tard");
  if (status < 200 || status >= 300) throw new Error(`moteur-vision échec HTTP ${status} : ${corps.slice(0, 200)}`);
  const resultat = JSON.parse(corps) as AnalyseVision & { ok?: boolean };
  if (!resultat.profondeur && !resultat.segments) throw new Error("vision avancée : réponse sans analyse");
  return resultat;
}

/** Résumé compact pour l'orchestration gen3 (JSON court, sans cartes brutes). */
export function resumeVision(analyse: AnalyseVision): Record<string, unknown> {
  const prof = analyse.profondeur ?? {};
  const seg = analyse.segments ?? {};
  return {
    profondeur: prof.erreur
      ? { erreur: prof.erreur }
      : { modele: prof.modele, duree_s: prof.duree_s, taille: prof.taille },
    segments: seg.erreur
      ? { erreur: seg.erreur }
      : { nombre: seg.nombre_segments ?? 0, modele: seg.modele, duree_s: seg.duree_s,
          boites: (seg.segments ?? []).slice(0, 6).map((s) => s.boite) },
  };
}
