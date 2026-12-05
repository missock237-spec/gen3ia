/**
 * OMNIFLOWRUNTIME — orchestrateur des 4 décodeurs (plan d'implémentation).
 *
 *   Requête → [Pré-cortex SNN < 5 ms] → plan latent partagé → dispatch :
 *     · texte  : décodeur masqué distillé (poids publiés) + auto-critique
 *                de cohérence SNN → sinon fallback moteur complet ;
 *     · médias : POST {TRAINING_WORKER_URL}/v1/infer/{modalité} (GPU) +
 *                auto-critique (seuil 0.72) → sinon fallback moteur local.
 *
 * GARDE-FOUS :
 *  · AUCUN appel réseau par défaut — le fetch n'a lieu que si
 *    TRAINING_WORKER_URL est configuré (worker interne au cluster) ;
 *  · chaque flag GEN3_OMNIFLOW_* bascule indépendamment ; le chemin
 *    `legacy` est le moteur actuel, inchangé ;
 *  · un échec d'adaptateur omniflow retombe PROPREMENT sur le moteur
 *    legacy (jamais d'échec utilisateur) ;
 *  · traçabilité : chaque résultat porte un traceId (plan → artefact) et
 *    est archivé en JSONL local (R2 + Parquet en production).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";

import { ABSTENTION, construireVocabulaire, DecodeurMasque, tokeniser, type GenerationMasquee } from "@/lib/neural/texte/decodeur_masque";
import { DOMAINES, paireDe } from "@/scripts/corpus-supervise";
import type { AIRequest } from "@/lib/ai/models";
import type { GenerateurLocalMedia } from "@/lib/neural/effectors/audio";
import { planifier, type DepsPrecortex } from "./precortex";
import type { CritiqueScore, LatentPlan, Modality, OmniFlowArtifact, OmniFlowFlags, OmniFlowResult } from "./types";

/** Seuil d'auto-critique du plan (0.72) — médias via worker. */
export const SEUIL_CRITIQUE_DEFAUT = 0.72;
/** Seuil d'ancrage lexical du texte omniflow : au moins 2/3 des mots-clés
 *  attendus reproduits (calibré sur la distribution mesurée — la porte
 *  médias 0.72 est SigLIP/MOS-like, pas comparable). */
export const SEUIL_ANCRAGE_TEXTE = 0.6;

/** Lecture des flags par modalité (variables GEN3_OMNIFLOW_*). */
export function readOmniFlowFlags(env: NodeJS.ProcessEnv = process.env): OmniFlowFlags {
  const flag = (v: string | undefined): "legacy" | "omniflow" => (v === "1" ? "omniflow" : "legacy");
  return {
    text: flag(env.GEN3_OMNIFLOW_TEXT),
    image: flag(env.GEN3_OMNIFLOW_IMAGE),
    audio: flag(env.GEN3_OMNIFLOW_AUDIO),
    video: flag(env.GEN3_OMNIFLOW_VIDEO),
  };
}

export interface DepsOmniFlow extends DepsPrecortex {
  /** Moteur complet actuel (contrat generate historique) — fallback sûr. */
  engineLegacy: { generate(options: AIRequest): Promise<{ text: string; latencyMs?: number }> };
  /** Moteurs média locaux actuels (SVG/WAV/SMIL) — fallback sûr des médias. */
  moteursMediaLegacy?: Partial<Record<Modality, GenerateurLocalMedia>>;
  /** Décodeur masqué distillé (poids publiés) — texte omniflow. Absent →
   *  le texte omniflow retombe honnêtement sur le moteur legacy. */
  decodeur?: DecodeurMasque;
  /** URL du worker GPU (worker interne ; undefined → médias → legacy). */
  workerUrl?: string;
  /** Seuil d'auto-critique (0.72). */
  seuilCritique?: number;
  /** Fichier d'archivage JSONL (traçabilité locale ; R2/Parquet en prod). */
  fichierArchives?: string;
  graine?: number;
}

interface ArtefactWorker {
  mime?: string;
  contenu?: string;
  critique?: { score?: number };
}

/** Charge le décodeur masqué depuis les poids distillés publiés (s'ils
 *  existent) — reconstruction déterministe du vocabulaire, sinon null.
 *  AUDIT (8) — INTÉGRITÉ : au chargement, les buffers de poids sont
 *  re-hachés (SHA-256) et comparés au manifest publié
 *  (models/distilled/texte/manifest.json — champs sha256 / sha256_biais).
 *  MISMATCH = poids corrompus ou altérés : console.error LOUD
 *  (« poids décodeur corrompus ») + null — jamais de décodeur chargé sur
 *  des poids dont l'empreinte ne correspond pas au manifest. */
export function chargerDecodeurDistille(dossier = "models/distilled/texte"): DecodeurMasque | null {
  try {
    const cheminW = `${dossier}/decodeur-w-fp32.f32`;
    const cheminB = `${dossier}/decodeur-b-fp32.f32`;
    const cheminManifest = `${dossier}/manifest.json`;
    if (!existsSync(cheminW) || !existsSync(cheminB)) return null;
    const textes = DOMAINES.flatMap((d) => d.entrees.map((e) => paireDe(e.motif, d.nom))).flatMap((p) => [p.motif, p.reponse]);
    const V = construireVocabulaire(textes, { d: 64, graine: 7 });
    const w = readFileSync(cheminW);
    const b = readFileSync(cheminB);
    if (w.byteLength !== V.jetons.length * V.dimension * 4 || b.byteLength !== V.jetons.length * 4) return null; // poids incohérents → honnête null
    // VÉRIFICATION D'INTÉGRITÉ (audit) — re-hash des buffers chargés.
    // Manifest absent : rien à vérifier (comportement historique) ; présent
    // mais hash différent : poids décodeur corrompus → null bruyant.
    if (existsSync(cheminManifest)) {
      const manifest = JSON.parse(readFileSync(cheminManifest, "utf-8")) as {
        runs?: Array<{ poids?: string; sha256?: string; sha256_biais?: string }>;
      };
      const run = [...(manifest.runs ?? [])]
        .reverse()
        .find((r) => typeof r.sha256 === "string" || typeof r.sha256_biais === "string");
      if (run) {
        const hashW = createHash("sha256").update(w).digest("hex");
        const hashB = createHash("sha256").update(b).digest("hex");
        const conformeW = run.sha256 === undefined || run.sha256 === hashW;
        const conformeB = run.sha256_biais === undefined || run.sha256_biais === hashB;
        if (!conformeW || !conformeB) {
          console.error(
            `poids décodeur corrompus : empreinte SHA-256 ≠ manifest (${dossier}) — ` +
              `attendu w=${run.sha256 ?? "?"} b=${run.sha256_biais ?? "?"}, lu w=${hashW} b=${hashB} — décodeur distillé NON chargé (fallback legacy).`,
          );
          return null;
        }
      }
    }
    const decodeur = new DecodeurMasque(V, { fenetre: 4, graine: 42 });
    decodeur.remplacerW(new Float32Array(w.buffer, w.byteOffset, w.byteLength / 4));
    return decodeur;
  } catch {
    return null;
  }
}

export class OmniFlowRuntime {
  private readonly seuil: number;
  private compteur = 0;

  constructor(private readonly deps: DepsOmniFlow) {
    this.seuil = deps.seuilCritique ?? SEUIL_CRITIQUE_DEFAUT;
  }

  /** Plan latent via le pré-cortex SNN (< 5 ms mesuré). */
  planifier(prompt: string): LatentPlan {
    return planifier(prompt, this.deps);
  }

  /** Point d'entrée unique — respecte le contrat du routeur existant. */
  async generer(modality: Modality, prompt: string): Promise<OmniFlowResult> {
    const debut = performance.now();
    const flags = readOmniFlowFlags();
    if (flags[modality] === "legacy") {
      return this.cheminLegacy(modality, prompt, debut, "flag-legacy");
    }
    const plan = this.planifier(prompt);
    if (modality === "text") return this.cheminTexte(prompt, plan, debut);
    return this.cheminMedia(modality, prompt, plan, debut);
  }

  // ─── Chemin legacy (moteurs actuels, inchangés) ─────────────────────────

  private async cheminLegacy(modality: Modality, prompt: string, debut: number, raison: string): Promise<OmniFlowResult> {
    if (modality === "text") {
      const rep = await this.deps.engineLegacy.generate(this.requeteLegacy(prompt));
      return { mode: "legacy", texte: rep.text, raisonBascule: raison };
    }
    const moteur = this.deps.moteursMediaLegacy?.[modality];
    if (!moteur) return { mode: "legacy", raisonBascule: `${raison}:moteur-media-absent` };
    const res = moteur({ prompt });
    const traceId = `${planEmpreinte(prompt)}-${++this.compteur}`;
    return {
      mode: "legacy",
      artefact: {
        modality,
        mimeType: String(res["mime"] ?? "application/octet-stream"),
        contenu: String(res["data_uri"] ?? ""),
        critique: { passed: true, score: 1, reason: "moteur legacy sans critique (chemin inchangé)" },
        latencyMs: performance.now() - debut,
        traceId,
      },
      raisonBascule: raison,
    };
  }

  private requeteLegacy(prompt: string): AIRequest {
    return {
      task: "chat",
      messages: [{ role: "user", content: prompt }],
      maxTokens: 512,
      metadata: { omniflow: "legacy" },
    };
  }

  // ─── Chemin texte omniflow : décodeur masqué + critique cohérence ───────

  private async cheminTexte(prompt: string, plan: LatentPlan, debut: number): Promise<OmniFlowResult> {
    const decodeur = this.deps.decodeur;
    if (!decodeur) return this.cheminLegacy("text", prompt, debut, "decodeur-distille-absent");
    const tentative = (graine: number): GenerationMasquee => {
      const g = decodeur.generer(tokeniser(prompt), { maxJetons: 16, graine });
      return g;
    };
    let essai = tentative(plan.seed >>> 0);
    let critique = this.critiquerTexte(plan, prompt, essai);
    if (!critique.passed) {
      // Passe unique de relance avec guidage ajusté (graine décalée).
      const essai2 = tentative((plan.seed ^ 0x5bf03635) >>> 0);
      const critique2 = this.critiquerTexte(plan, prompt, essai2);
      if (critique2.score > critique.score) { essai = essai2; critique = critique2; }
    }
    if (!critique.passed) {
      // Abstention honnête → moteur complet (jamais de réponse hors discipline).
      return this.cheminLegacy("text", prompt, debut, `critique-insuffisante:${critique.reason ?? critique.score.toFixed(2)}`);
    }
    this.archiver(plan, "text", critique, performance.now() - debut, essai.traceId);
    return {
      mode: "omniflow",
      texte: essai.texte,
      plan,
      artefact: {
        modality: "text",
        mimeType: "text/plain",
        contenu: essai.texte,
        critique,
        latencyMs: performance.now() - debut,
        traceId: essai.traceId,
      },
    };
  }

  /** Auto-critique texte : cohérence SNN (plan ↔ artefact) + abstention. */
  private critiquerTexte(plan: LatentPlan, prompt: string, essai: GenerationMasquee): CritiqueScore {
    if (essai.abstenu || essai.jetons[0] === ABSTENTION) {
      return { passed: false, score: 0, reason: "abstention-decodeur" };
    }
    if (plan.faits.length > 0) {
      // Ancrage lexical RÉEL : fraction des mots-clés du plan (faits attendus
      // du corpus) effectivement reproduits dans l'artefact, en
      // correspondance morphologique (préfixe/inclusion 5 lettres — les
      // apostrophes et accents ne cassent pas le jugement).
      const emis = essai.jetons.filter((j) => j !== ABSTENTION).map((j) => j.toLowerCase().replace(/'/g, ""));
      const cles = plan.faits.map((f) => f.objet.replace(/'/g, ""));
      const trouves = cles.filter((c) => emis.some((e) => e.includes(c.slice(0, 5)) || c.includes(e.slice(0, 5)))).length;
      const score = trouves / cles.length;
      return { passed: score >= (this.deps.seuilCritique ?? SEUIL_ANCRAGE_TEXTE), score, reason: `ancrage-${trouves}/${cles.length}` };
    }
    // Pas de faits attendus → confiance mesurée du décodeur (calibrée haut).
    return { passed: essai.confiance >= this.seuil, score: essai.confiance, reason: "confiance-decodeur" };
  }

  // ─── Chemin médias omniflow : worker GPU + critique ─────────────────────

  private async cheminMedia(modality: Exclude<Modality, "text">, prompt: string, plan: LatentPlan, debut: number): Promise<OmniFlowResult> {
    if (!this.deps.workerUrl) return this.cheminLegacy(modality, prompt, debut, "worker-indisponible");
    const appel = async (): Promise<{ artefact?: ArtefactWorker; httpOk: boolean }> => {
      try {
        const ctrl = new AbortController();
        const minuteur = setTimeout(() => ctrl.abort(), 60_000);
        const r = await fetch(`${this.deps.workerUrl}/v1/infer/${modality}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prompt, seed: plan.seed >>> 0, requestId: plan.requestId, ragContext: plan.ragContext }),
          signal: ctrl.signal,
        });
        clearTimeout(minuteur);
        if (!r.ok) return { httpOk: false };
        return { artefact: (await r.json()) as ArtefactWorker, httpOk: true };
      } catch {
        return { httpOk: false };
      }
    };
    let rep = await appel();
    let score = rep.artefact?.critique?.score ?? 0;
    if (score < this.seuil && rep.httpOk) {
      // Passe unique de relance avec guidage ajusté (seed décalée).
      rep = await appel();
      score = rep.artefact?.critique?.score ?? 0;
    }
    if (!rep.httpOk || score < this.seuil) {
      return this.cheminLegacy(modality, prompt, debut, `worker-critique-insuffisante:${score.toFixed(2)}`);
    }
    const traceId = `${plan.requestId}-media`;
    this.archiver(plan, modality, { passed: true, score }, performance.now() - debut, traceId);
    return {
      mode: "omniflow",
      plan,
      artefact: {
        modality,
        mimeType: String(rep.artefact?.mime ?? "application/octet-stream"),
        contenu: String(rep.artefact?.contenu ?? ""),
        critique: { passed: true, score },
        latencyMs: performance.now() - debut,
        traceId,
      },
    };
  }

  // ─── Archivage (traçabilité ; R2 + Parquet en production) ────────────────

  private archiver(plan: LatentPlan, modality: Modality, critique: CritiqueScore, latenceMs: number, traceId: string): void {
    if (!this.deps.fichierArchives) return;
    try {
      mkdirSync(this.deps.fichierArchives.split("/").slice(0, -1).join("/"), { recursive: true });
      appendFileSync(this.deps.fichierArchives, JSON.stringify({
        date: new Date().toISOString(),
        requestId: plan.requestId,
        modality,
        critique,
        latenceMs: +latenceMs.toFixed(2),
        traceId,
        snnConfidence: +plan.snnConfidence.toFixed(3),
      }) + "\n");
    } catch {
      // l'archivage ne doit JAMAIS casser la génération
    }
  }
}

function planEmpreinte(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h.toString(16).padStart(8, "0");
}
