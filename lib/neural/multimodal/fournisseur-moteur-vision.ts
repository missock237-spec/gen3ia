/**
 * FOURNISSEUR MOTEUR-VISION GEN3 — moteur PRINCIPAL de génération photoréaliste
 * (maillon P0 de la cascade, mandat 2026-12-14).
 *
 * Le moteur est INSTALLÉ SUR LE VPS : poids sd-turbo (base diffusion, moteur
 * enfant tsx hors pm2), Real-ESRGAN x4plus (restauration des détails +
 * upscalance), Depth-Anything V2-Small (validation structurelle) et SAM ViT-B
 * (vision avancée) — le tout piloté par gen3 de bout en bout :
 *   · gen3 fabrique le plan → prompt anglais enrichi (promptPhotorealAnglais)
 *   · le service exécute sa BOUCLE D'AJUSTEMENT CONTINUE : générer →
 *     améliorer → scorer (heuristiques + profondeur) → ré-essayer si le
 *     score est sous le seuil — le meilleur rendu traçable est renvoyé ;
 *   · en cas d'échec ou d'occupation (single-flight RAM 2 Go), l'échec est
 *     HONNÊTE et la cascade existante (HF API → HF Spaces → sd-turbo →
 *     structurel) prend le relais comme moteur de repli.
 *
 * Service : POST http://127.0.0.1:8100/generer {prompt, max_essais?} →
 * {png_base64, octets, meta{score_final, boucle{essais[], seuil_atteint}}}.
 * Gardes honnêtes : image décodable, taille > 1000 octets, jamais de sortie
 * simulée étiquetée moteur-vision. Fetch injectable pour les tests hors ligne.
 */

import { request as requeteHttp } from "node:http";

import type { PlanScene } from "./encodeur-prompt-scene";
import type { FournisseurImages } from "./generateur-images";
import { promptPhotorealAnglais } from "./enrichissement-prompt";

/** Requête HTTP injectable (tests hors ligne — même technique que P1/P1b). */
export type FetchMoteurVision = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_SANTE_MS = 2_500;
const TIMEOUT_GENERATION_MS = 1_500_000; // base UNet (1 vCPU + swap) + Real-ESRGAN + profondeur
const TAILLE_MIN = 1000;

/** URL du service moteur-vision (localhost du VPS — jamais exposé). */
export function urlMoteurVision(): string {
  return (process.env.GEN3_VISION_URL || "http://127.0.0.1:8100").replace(/\/+$/, "");
}

/** POST lourd vers le service : le fetch global (undici) abat une connexion
 *  dont les en-têtes tardent > 300 s (headersTimeout par défaut) — or la
 *  génération locale dure ~10 min SANS réponse intermédiaire. En production
 *  on passe donc par node:http (aucune limite d'en-tête, timeout maîtrisé) ;
 *  le fetch injectable reste la voie des tests hors ligne. */
export function appelMoteurVision(
  fetchImpl: FetchMoteurVision | null,
  url: string,
  corps: string,
  timeoutMs: number,
): Promise<{ status: number; corps: string }> {
  if (fetchImpl) {
    return fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: corps,
      signal: AbortSignal.timeout(timeoutMs),
    }).then(async (reponse) => ({ status: reponse.status, corps: await reponse.text() }));
  }
  const adresse = new URL(url);
  return new Promise((resoudre, rejeter) => {
    const requete = requeteHttp(
      {
        hostname: adresse.hostname,
        port: adresse.port || 80,
        path: `${adresse.pathname}${adresse.search}`,
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(corps) },
        timeout: timeoutMs,
      },
      (reponse) => {
        const morceaux: Buffer[] = [];
        reponse.on("data", (m) => morceaux.push(m as Buffer));
        reponse.on("end", () =>
          resoudre({ status: reponse.statusCode ?? 0, corps: Buffer.concat(morceaux).toString("utf8") }),
        );
      },
    );
    requete.on("timeout", () => requete.destroy(new Error(`moteur-vision : délai dépassé (${timeoutMs} ms)`)));
    requete.on("error", rejeter);
    requete.write(corps);
    requete.end();
  });
}

/** Cache de santé (30 s) : évite de sonder localhost à chaque demande. */
let cacheSante: { ok: boolean; date: number } | null = null;

/** Sonde de santé : le service répond ET son moteur enfant (base sd-turbo)
 *  est en place. Timeout court — un service mort ne ralentit jamais la cascade. */
export async function moteurVisionDisponible(fetchImpl: FetchMoteurVision = fetch): Promise<boolean> {
  const maintenant = Date.now();
  if (cacheSante && maintenant - cacheSante.date < 30_000) return cacheSante.ok;
  let ok = false;
  try {
    const reponse = await fetchImpl(`${urlMoteurVision()}/sante`, { signal: AbortSignal.timeout(TIMEOUT_SANTE_MS) });
    if (reponse.ok) {
      const sante = (await reponse.json()) as { poids?: Record<string, boolean> };
      ok = Boolean(sante?.poids?.base_tsx);
    }
  } catch {
    ok = false;
  }
  cacheSante = { ok, date: maintenant };
  return ok;
}

/** Réinitialise le cache de santé (tests). */
export function reinitialiserCacheSante(): void {
  cacheSante = null;
}

/** Fournisseur P0 : implémente le contrat FournisseurImages. */
export class FournisseurMoteurVision implements FournisseurImages {
  readonly nom = "gen3-moteur-vision (sd-turbo local + Real-ESRGAN + Depth-Anything)";
  readonly niveauRealisme = "photoréaliste-local" as const;
  /** Traçabilité du dernier rendu (boucle d'ajustement, scores, essais). */
  derniereMeta: Record<string, unknown> = {};

  constructor(private readonly fetchImpl: FetchMoteurVision | null = null) {}

  async generer(plan: PlanScene): Promise<Buffer> {
    const prompt = promptPhotorealAnglais(plan); // pilotage gen3 complet (EN enrichi)
    const { status, corps } = await appelMoteurVision(
      this.fetchImpl,
      `${urlMoteurVision()}/generer`,
      JSON.stringify({ prompt }),
      TIMEOUT_GENERATION_MS,
    );
    if (status === 503) {
      throw new Error("moteur-vision déjà occupé (single-flight RAM 2 Go) — cascade repli");
    }
    if (status < 200 || status >= 300) {
      throw new Error(`moteur-vision échec HTTP ${status} : ${corps.slice(0, 200)}`);
    }
    const resultat = JSON.parse(corps) as {
      png_base64?: string;
      octets?: number;
      meta?: { score_final?: number; boucle?: { seuil_atteint?: boolean; essais?: unknown[] } };
    };
    if (!resultat.png_base64) throw new Error("moteur-vision : réponse sans image");
    const png = Buffer.from(resultat.png_base64, "base64");
    // Gardes honnêtes : PNG décodable (signature), taille minimale.
    if (png.length < TAILLE_MIN || png[0] !== 0x89 || png.subarray(1, 4).toString("ascii") !== "PNG") {
      throw new Error("moteur-vision : image invalide ou vide (garde PNG)");
    }
    const meta = resultat.meta ?? {};
    this.derniereMeta = {
      score_final: meta.score_final ?? null,
      seuil_atteint: meta.boucle?.seuil_atteint ?? null,
      essais: meta.boucle?.essais ?? null,
    };
    console.log(
      `[media-neural] moteur-vision PRINCIPAL OK — score ${meta.score_final ?? "?"}, ` +
        `seuil_atteint ${meta.boucle?.seuil_atteint ?? "?"}, ${png.length} octets`,
    );
    return png;
  }
}
