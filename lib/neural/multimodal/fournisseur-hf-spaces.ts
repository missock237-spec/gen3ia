/**
 * FOURNISSEUR HF SPACES GRATUIT — maillon P1b de la cascade photoréaliste.
 *
 * Gen3 (le moteur interne) garde la maîtrise de bout en bout : prompt anglais
 * enrichi (promptPhotorealAnglais), graine déterministe, taille selon le
 * cadrage, pas dérivés du modèle — l'espace officiel FLUX.1-schnell
 * (ZeroGPU, gratuit, SANS token) n'est qu'un exécutant.
 *
 * Protocole Gradio API d'un Space :
 *   POST /gradio_api/call/infer  {"data":[prompt, seed, randomize_seed,
 *                                 width, height, steps]} → {event_id}
 *   GET  /gradio_api/call/infer/<event_id>  (flux SSE) →
 *         « event: complete » + data: [FileData{url}, seed] (ou event: error)
 *   GET  url → image WebP → conversion PNG (contrat de la cascade).
 *
 * Honnêteté : aucune image simulée — échec réel si l'espace refuse (quota
 * ZeroGPU anonyme, file pleine) → ErreurQuotaSpaces pour laisser la cascade
 * passer au maillon suivant. Quota local par utilisateur (fenêtre glissante)
 * pour rester sous la limite anonyme ZeroGPU.
 */

import sharp from "sharp";
import type { PlanScene } from "./encodeur-prompt-scene";
import type { FournisseurImages } from "./generateur-images";
import { graineDeterministe, parametresPhotoreal, promptPhotorealAnglais } from "./enrichissement-prompt";

/** Requête HTTP injectable (tests hors ligne — même technique que P1). */
export type FetchSpace = (url: string, init?: RequestInit) => Promise<Response>;

/** Erreur de quota/refus ZeroGPU anonyme — la cascade bascule sans bruit. */
export class ErreurQuotaSpaces extends Error {
  constructor(message = "quota ZeroGPU de l'espace HF atteint (gratuit, anonyme)") {
    super(message);
    this.name = "ErreurQuotaSpaces";
  }
}

const TIMEOUT_RESOLUTION_MS = 30_000;
const TIMEOUT_SSE_MS = 150_000;
const TIMEOUT_FICHIER_MS = 60_000;
const TAILLE_MIN = 1000;
const COTE_MAX_ANONYME = 1024; // ZeroGPU anonyme : rester sobre en mémoire GPU

/** Espace exécutant par défaut (modèle officiel, gratuit). */
export function espaceFluxDefaut(): string {
  return (process.env.GEN3_HF_SPACE_URL || "https://black-forest-labs-flux-1-schnell.hf.space").replace(/\/+$/, "");
}

/* ══════════════ Quota local par utilisateur (fenêtre glissante 1 h) ════════ */

const FENETRE_MS = 3_600_000;
const appelsParUtilisateur = new Map<string, number[]>();

/** Quota local par défaut : l'anonyme ZeroGPU est serré (~quelques images/h). */
function quotaParHeure(): number {
  const n = parseInt(process.env.GEN3_HF_SPACES_QUOTA_PAR_HEURE ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 8;
}

export function quotaSpacesDisponible(utilisateur: string, horloge: () => number = Date.now): boolean {
  const maintenant = horloge();
  const historique = (appelsParUtilisateur.get(utilisateur) ?? []).filter((t) => maintenant - t < FENETRE_MS);
  return historique.length < quotaParHeure();
}

export function noterAppelSpaces(utilisateur: string, horloge: () => number = Date.now): void {
  const maintenant = horloge();
  const historique = (appelsParUtilisateur.get(utilisateur) ?? []).filter((t) => maintenant - t < FENETRE_MS);
  historique.push(maintenant);
  appelsParUtilisateur.set(utilisateur, historique);
}

/* ═══════════════════════ Taille bornée selon le cadrage ════════════════════ */

/** Réduit la taille du cadrage pour l'anonyme ZeroGPU (côté max ≤ 1024,
 *  multiples de 16 — contrainte des pipelines FLUX/gradio). */
export function tailleBorneeSpaces(largeur: number, hauteur: number): { largeur: number; hauteur: number } {
  const facteur = Math.min(1, COTE_MAX_ANONYME / Math.max(largeur, hauteur));
  const arrondi = (v: number): number => Math.max(256, Math.round((v * facteur) / 16) * 16);
  return { largeur: arrondi(largeur), hauteur: arrondi(hauteur) };
}

/* ═══════════════════════════════ Fournisseur ═══════════════════════════════ */

export class FournisseurHfSpacesGratuit implements FournisseurImages {
  readonly nom: string;
  private readonly espace: string;

  constructor(
    private readonly fetchImpl: FetchSpace = fetch,
    espace: string = espaceFluxDefaut(),
  ) {
    this.espace = espace.replace(/\/+$/, "");
    this.nom = "gen3-hf-spaces-gratuit (FLUX.1-schnell ZeroGPU)";
  }

  async generer(plan: PlanScene): Promise<Buffer> {
    const { largeur, hauteur, pas } = parametresPhotoreal(plan, "flux-schnell");
    const taille = tailleBorneeSpaces(largeur, hauteur);
    const graine = graineDeterministe(plan.prompt); // même prompt → même graine
    const prompt = promptPhotorealAnglais(plan); // pilotage gen3 complet

    // 1) Réservation (event_id)
    const reservation = await this.fetchImpl(`${this.espace}/gradio_api/call/infer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [prompt, graine, false, taille.largeur, taille.hauteur, pas] }),
      signal: AbortSignal.timeout(TIMEOUT_RESOLUTION_MS),
    });
    if (reservation.status === 429) throw new ErreurQuotaSpaces();
    if (!reservation.ok) {
      throw new Error(`réservation espace HF refusée (HTTP ${reservation.status})`);
    }
    const evenement = (await reservation.json()) as { event_id?: string };
    if (!evenement?.event_id) {
      throw new Error("réservation espace HF sans event_id (réponse inattendue)");
    }

    // 2) Résultat — flux SSE lu jusqu'à la fermeture (gradio ferme après complete)
    const flux = await this.fetchImpl(`${this.espace}/gradio_api/call/infer/${evenement.event_id}`, {
      headers: { Accept: "text/event-stream" },
      signal: AbortSignal.timeout(TIMEOUT_SSE_MS),
    });
    if (!flux.ok || !flux.body) {
      throw new Error(`flux résultat espace HF en échec (HTTP ${flux.status})`);
    }
    const texte = await new Response(flux.body).text();
    const erreurSse = /event: error\ndata: (.+)/.exec(texte)?.[1]?.trim() ?? "";
    if (erreurSse) {
      if (/quota|exceeded|limit|too many/i.test(erreurSse)) throw new ErreurQuotaSpaces();
      throw new Error(`espace HF en échec : ${erreurSse.slice(0, 160)}`);
    }
    const ligneComplete = /event: complete\ndata: (.*)(?:\r?\n|$)/.exec(texte)?.[1]?.trim();
    if (!ligneComplete) {
      throw new Error("espace HF : flux terminé sans résultat complet (file ZeroGPU saturée ?)");
    }
    const donnees = JSON.parse(ligneComplete) as [{ url?: string; path?: string }, number];
    const fichierUrl = donnees?.[0]?.url;
    if (!fichierUrl) {
      throw new Error("résultat espace HF sans URL de fichier");
    }

    // 3) Téléchargement du fichier puis conversion WebP → PNG (contrat cascade)
    const fichier = await this.fetchImpl(fichierUrl, { signal: AbortSignal.timeout(TIMEOUT_FICHIER_MS) });
    if (!fichier.ok) {
      throw new Error(`fichier espace HF illisible (HTTP ${fichier.status})`);
    }
    const brut = Buffer.from(await fichier.arrayBuffer());
    const png = await sharp(brut).png().toBuffer();
    if (png.length < TAILLE_MIN) {
      throw new Error(`sortie espace HF anormalement petite (${png.length} octets — échec réel)`);
    }
    const estPng = png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
    if (!estPng) {
      throw new Error("sortie espace HF sans signature PNG après conversion");
    }
    return png;
  }
}
