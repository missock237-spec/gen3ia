/**
 * ÉVAL RAISONNEMENT + DÉV-WEB — it.152 (audit 2026-12-05, suite de
 * eval-savoir-monde.test.ts).
 *
 * Trois blocs :
 *  1. RAISONNEMENT MULTI-SAUTS — questions de synthèse INÉDITES :
 *     le cortex doit CHAÎNER ≥ 2 faits appris distincts en un déroulé
 *     étape par étape avec traçabilité (source par étape).
 *  2. RÉTENTION DEV-WEB ARCHITECTURE — questions directes sur le corpus
 *     rédigé it.152b (archi, API, sécurité, données, procédures).
 *  3. ENTRAÎNEMENT APPROFONDI (deep learning du SNN) — lancerEntrainement
 *     sur plusieurs epochs, puis CONSOLIDATION PERSISTÉE du cerveau.
 */

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { getNeuralRuntime, sauvegarderCerveauRuntime } from "@/lib/neural/runtime";
import { getDernierJob, getJobEnCours, lancerEntrainement } from "@/lib/neural/training/job";
import { CORPUS_DEV_WEB_ARCHI_IT152 } from "@/lib/neural/generation/corpus-dev-web-archi-it152";

const TIMEOUT_EVAL = 240_000;
const TIMEOUT_TRAIN = 600_000;

/** Question de synthèse → mots-clés attendus dans le déroulé. */
interface QSynthese {
  question: string;
  motCle: string;
}

const QUESTIONS_SYNTHESE: QSynthese[] = [
  { question: "comment créer une application web temps réel évolutive ?", motCle: "WebSocket" },
  { question: "comment sécuriser un site e-commerce ?", motCle: "paramétrées" },
  { question: "comment améliorer les performances d'un site ?", motCle: "LCP" },
  { question: "pourquoi séparer frontend et backend ?", motCle: "API" },
  { question: "quelle base de données choisir pour un SaaS ?", motCle: "relationnel" },
];

const QUESTIONS_RETENTION: QSynthese[] = [
  { question: "c'est quoi une architecture microservices", motCle: "microservices" },
  { question: "comment concevoir une API REST", motCle: "RESSOURCES" },
  { question: "comment stocker des mots de passe", motCle: "Argon2" },
  { question: "c'est quoi le problème N+1", motCle: "N+1" },
  { question: "comment sécuriser une API REST", motCle: "HTTPS" },
];

describe("éval it.152 — OBJ raisonnement multi-sauts", () => {
  it(
    "questions de synthèse inédites : ≥ 60 % chaînées avec ≥ 2 faits distincts tracés",
    () => {
      const cortex = getNeuralRuntime().cortex;
      let reussies = 0;
      const detail: string[] = [];
      for (const q of QUESTIONS_SYNTHESE) {
        const rep = cortex.repondre(q.question, {}, { composer: true, raisonnement: true });
        const ok =
          Boolean(
            rep?.compose &&
              (rep.sourcesUtilisees ?? 0) >= 2 &&
              rep.texte.includes("source :") &&
              rep.texte.includes("1."),
          ) && rep.texte.toLowerCase().includes(q.motCle.toLowerCase());
        if (ok) reussies += 1;
        detail.push(
          `"${q.question}" → ${rep?.compose ? `${rep.sourcesUtilisees} faits chaînés` : "verbatim/null"}`,
        );
      }
      console.log(
        `[ÉVAL it.152 raisonnement] ${reussies}/${QUESTIONS_SYNTHESE.length} synthèses multi-sauts — ${detail.join(" ; ")}`,
      );
      expect(reussies / QUESTIONS_SYNTHESE.length).toBeGreaterThanOrEqual(0.6);
    },
    TIMEOUT_EVAL,
  );

  it(
    "rétention dev-web architecture : ≥ 80 % des questions directes correctes",
    () => {
      const cortex = getNeuralRuntime().cortex;
      let reussies = 0;
      const echecs: string[] = [];
      for (const q of QUESTIONS_RETENTION) {
        const rep = cortex.repondre(q.question);
        const ok = Boolean(
          rep && rep.texte.toLowerCase().includes(q.motCle.toLowerCase()),
        );
        if (ok) reussies += 1;
        else echecs.push(q.question);
      }
      console.log(
        `[ÉVAL it.152 rétention dev-web] ${reussies}/${QUESTIONS_RETENTION.length} — échecs : ${echecs.join(" | ") || "aucun"}`,
      );
      expect(reussies / QUESTIONS_RETENTION.length).toBeGreaterThanOrEqual(0.8);
    },
    TIMEOUT_EVAL,
  );

  it("le corpus it.152b est substantiel (≥ 60 paires d'architecture)", () => {
    expect(CORPUS_DEV_WEB_ARCHI_IT152.length).toBeGreaterThanOrEqual(60);
    expect(CORPUS_DEV_WEB_ARCHI_IT152.every((p) => p.theme === "developpement-web:architecture")).toBe(true);
    expect(CORPUS_DEV_WEB_ARCHI_IT152.every((p) => p.reponse.length >= 120)).toBe(true);
  });
});

describe("éval it.152 — entraînement approfondi (deep learning SNN)", () => {
  it(
    "job multi-epochs terminé puis cerveau consolidé et persisté",
    { timeout: TIMEOUT_TRAIN },
    async () => {
      const job = lancerEntrainement({ epochs: 4, maxTotal: 2000 });
      console.log(`[TRAIN it.152] job ${job.id} lancé (epochs=4, maxTotal=2000)`);
      const debut = Date.now();
      while (getJobEnCours() && Date.now() - debut < 540_000) {
        await new Promise((r) => setTimeout(r, 2000));
      }
      const dernier = getDernierJob();
      expect(dernier).not.toBeNull();
      console.log(`[TRAIN it.152] statut final : ${dernier!.status} (${Math.round((Date.now() - debut) / 1000)} s)`);
      expect(dernier!.status).toBe("termine");

      // CONSOLIDATION : le cerveau entraîné est écrit sur disque.
      const persiste = await sauvegarderCerveauRuntime({ immediate: true });
      const artefact = "var/neural/brain-v1.json";
      expect(existsSync(join(process.cwd(), artefact))).toBe(true);
      const taille = statSync(join(process.cwd(), artefact)).size;
      console.log(
        `[TRAIN it.152] consolidation persistée : ${String(persiste)} — ${artefact} (${Math.round(taille / 1024)} Ko)`,
      );
      expect(taille).toBeGreaterThan(40_000);
    },
  );
});
