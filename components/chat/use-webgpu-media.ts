"use client";

/**
 * HOOK MÉDIA WEBGPU — le GPU de l'utilisateur génère, gen3ia coordonne.
 *
 * V2 — ESSAIM : la requête photoréaliste/voix est d'abord SOUMISE À
 * L'IA CENTRALE (/api/essaim/job) qui la décompose et distribue les parts
 * aux 5 meilleurs GPU du maillage (l'appareil local participe via l'agent
 * gen3). L'IA centrale associe les signaux, persiste l'œuvre et livre le
 * message + artefact — le hook les affiche. Repli HONNÊTE en cascade :
 *  essaim indisponible → génération LOCALE (votre GPU seul) → repli serveur
 *  (moteur neuronal abstrait). Jamais de faux succès, jamais de blocage.
 */

import { useCallback, useRef, useState } from "react";
import { détecterWebGpu } from "@/lib/neural/webgpu/detect";
import {
  soumettreJobEssaim,
  sonderJobEssaim,
} from "@/lib/essaim-media/agent-client";

export interface JobWebGpu {
  jobId: string;
  conversationId: string;
  kind: "image" | "voice";
  prompt: string;
  ratio?: string;
  durationSeconds?: number;
  /** Voix neuronale choisie par le serveur (Edge-TTS, genre du personnage)
   *  — relayée au repli serveur et mappée sur le roster local Kokoro. */
  voix?: string;
  engine: { repo: string; manifest: string };
}

export interface ProgressionWebGpu {
  jobId: string;
  étape: string;
  pourcent: number;
}

interface RéponseComplète {
  ok?: boolean;
  message?: { id: string; content: string; imageUrl?: string | null; audioUrl?: string | null };
  artifact?: { id: string; url?: string; type?: string };
  error?: string;
}

/** Déclenche la lecture d'un blob audio (helper partagé voix). */
function jouerBlobAudio(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.onended = () => URL.revokeObjectURL(url);
  void audio.play().catch(() => URL.revokeObjectURL(url));
}

export function useWebGpuMedia(options: {
  onMessage?: (message: NonNullable<RéponseComplète["message"]>, artifact?: RéponseComplète["artifact"]) => void;
  onProgress?: (p: ProgressionWebGpu) => void;
  onStatut?: (statut: string | null) => void;
  /** Lecture audio automatique pour la voix (mode chat vocal). */
  lectureAutomatique?: boolean;
}) {
  const { onMessage, onProgress, onStatut, lectureAutomatique } = options;
  const [capacité, setCapacité] = useState<{ disponible: boolean; raison?: string } | null>(null);
  const verrou = useRef<Set<string>>(new Set());

  const sonder = useCallback(async () => {
    const c = await détecterWebGpu();
    setCapacité({ disponible: c.disponible, raison: c.raison });
    return c;
  }, []);

  const repli = useCallback(
    async (job: JobWebGpu, raison: string) => {
      try {
        const r = await fetch("/api/media/webgpu-fallback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jobId: job.jobId,
            conversationId: job.conversationId,
            kind: job.kind,
            prompt: job.prompt,
            ratio: job.ratio,
            durationSeconds: job.durationSeconds,
            ...(job.voix ? { voix: job.voix } : {}),
            raison,
          }),
        });
        const data = (await r.json()) as RéponseComplète;
        if (data.message) onMessage?.(data.message, data.artifact);
        onStatut?.(null);
      } catch {
        onStatut?.("Repli serveur indisponible — réessayez.");
      }
    },
    [onMessage, onStatut],
  );

  const compléter = useCallback(
    async (job: JobWebGpu, blob: Blob, méta: Record<string, unknown>) => {
      const form = new FormData();
      form.set("jobId", job.jobId);
      form.set("conversationId", job.conversationId);
      form.set("kind", job.kind);
      form.set("prompt", job.prompt);
      if (job.ratio) form.set("ratio", job.ratio);
      form.set("meta", JSON.stringify(méta));
      const ext = blob.type === "audio/wav" ? "wav" : "png";
      form.set("file", blob, `gen3-webgpu-${job.jobId.slice(0, 8)}.${ext}`);
      const r = await fetch("/api/media/webgpu-complete", { method: "POST", body: form });
      const data = (await r.json()) as RéponseComplète;
      if (!r.ok || !data.message) throw new Error(data.error ?? "Persistance du média échouée");
      onMessage?.(data.message, data.artifact);
    },
    [onMessage],
  );

  /** Suit un job d'essaim : sondage régulier, progression réelle par parts,
   *  livraison finale. Retourne false si l'essaim a échoué/écoule le temps
   *  (l'appelant bascule alors en génération locale). */
  const suivreEssaim = useCallback(
    async (job: JobWebGpu, jobId: string): Promise<boolean> => {
      const début = Date.now();
      const DURÉE_MAX = 8 * 60_000;
      while (Date.now() - début < DURÉE_MAX) {
        await new Promise((r) => setTimeout(r, 2_500));
        const s = await sonderJobEssaim(jobId);
        if (!s.ok) continue; // sonde ratée (réseau) : on persiste
        if (s.état === "termine" && s.livraison) {
          onMessage?.(
            s.livraison.message as unknown as NonNullable<RéponseComplète["message"]>,
            s.livraison.artifact as unknown as RéponseComplète["artifact"],
          );
          onProgress?.({ jobId: job.jobId, étape: "Œuvre d'essaim livrée.", pourcent: 100 });
          onStatut?.(null);
          return true;
        }
        if (s.état === "echoue") {
          onStatut?.(`Essaim gen3 : ${s.erreur ?? "échec de fusion"}`);
          return false;
        }
        const détail = `Essaim gen3 — ${s.terminés ?? 0}/${s.fragments ?? "?"} part(s) calculée(s)${(s.relances ?? 0) > 0 ? ` · ${s.relances} relance(s)` : ""}`;
        onProgress?.({ jobId: job.jobId, étape: détail, pourcent: Math.max(3, s.pourcent ?? 0) });
        onStatut?.(`${détail}…`);
      }
      return false; // délai épuisé : la voie locale prend la main
    },
    [onMessage, onProgress, onStatut],
  );

  /** Point d'entrée : traiter un événement webgpu_media du flux. */
  const traiter = useCallback(
    async (job: JobWebGpu) => {
      if (verrou.current.has(job.jobId)) return; // idempotence stricte
      verrou.current.add(job.jobId);
      // RETRAIT HUGGINGFACE (2026-12-11) : les moteurs sont SERVEUR — plus
      // de prérequis GPU navigateur ; la sonde n'est qu'informatif.
      const cap = await sonder();
      setCapacité({ disponible: cap.disponible, raison: cap.raison });
      try {
        // 1. ESSAIM GEN3 : décomposition + distribution aux 5 meilleurs GPU.
        onStatut?.("L'IA centrale répartit votre requête dans l'essaim gen3…");
        const soumission = await soumettreJobEssaim({
          jobId: job.jobId,
          conversationId: job.conversationId,
          kind: job.kind,
          prompt: job.prompt,
          ratio: job.ratio,
          durationSeconds: job.durationSeconds,
        });
        if (soumission.ok && soumission.jobId) {
          const livré = await suivreEssaim(job, soumission.jobId);
          if (livré) {
            verrou.current.delete(job.jobId);
            return;
          }
          // Essaim échoué (fusion, plafond…) : le GPU LOCAL prend le relais.
          onStatut?.("Essaim indisponible — votre GPU prend le relais…");
        }
        // 2. GÉNÉRATION LOCALE (voie autonome, qualité haute).
        if (job.kind === "image") {
          // RETRAIT HUGGINGFACE (2026-12-11) : plus de diffusion ONNX
          // téléchargée du hub HF — l'image vient du MOTEUR INTERNE gen3
          // (serveur, encodeur de scène → PNG réel).
          onStatut?.("Le moteur interne gen3 compose votre image…");
          const r = await fetch("/api/neural/media", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: "visuel", prompt: job.prompt, ratio: job.ratio ?? "1:1" }),
          });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "moteur interne refusé");
          const { media } = (await r.json()) as { media: { url?: string } };
          if (!media?.url) throw new Error("moteur interne : URL absente");
          const r2 = await fetch(media.url);
          if (!r2.ok) throw new Error(`image interne indisponible (${r2.status})`);
          const debut = Date.now();
          await compléter(job, await r2.blob(), {
            moteur: "gen3-interne-structurel",
            duréeMs: Date.now() - debut,
          });
        } else if (job.kind === "voice") {
          // RETRAIT HUGGINGFACE (2026-12-11) : synthèse vocale directe du
          // serveur (sans espace HF ni kokoro-js). La distinction de voix
          // n'est pas supportée par ce canal — dit dans les métadonnées.
          onStatut?.("Synthèse vocale interne gen3…");
          const r = await fetch("/api/media/voix", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ texte: job.prompt }),
          });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "voix interne refusée");
          const blobVoix = await r.blob();
          if (lectureAutomatique) jouerBlobAudio(blobVoix);
          await compléter(job, blobVoix, {
            moteur: "gen3-synthese-directe",
            note: "voix unique (fr) — distinction homme/femme non supportée",
          });
        }
        onStatut?.(null);
      } catch (e) {
        await repli(job, e instanceof Error ? e.message : "Génération WebGPU échouée");
      } finally {
        verrou.current.delete(job.jobId);
      }
    },
    [compléter, lectureAutomatique, onProgress, onStatut, repli, sonder, suivreEssaim],
  );

  /** Lecture vocale HUMAINE d'un texte (mode chat voix — remplace speakFr). */
  const lireVoixHumaine = useCallback(async (texte: string): Promise<boolean> => {
    try {
      const r = await fetch("/api/media/voix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texte }),
    });
    if (!r.ok) return false; // l'appelant retombe sur Web Speech puis texte
    jouerBlobAudio(await r.blob());
    return true;
    } catch {
      return false; // l'appelant retombe sur Web Speech puis texte
    }
  }, []);

  return { traiter, sonder, capacité, lireVoixHumaine };
}
