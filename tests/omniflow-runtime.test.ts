/**
 * BANC OMNIFLOWRUNTIME — intégration RÉELLE sur le moteur Gen3.
 *
 *  1. Flags par modalité (GEN3_OMNIFLOW_*) indépendants, défaut = legacy.
 *  2. Pré-cortex SNN : plan latent < 5 ms mesuré, intention, confiance SNN
 *     réelle (couverture d'encodage), contexte hippocampe.
 *  3. Texte omniflow : décodeur masqué distillé + auto-critique → artefact ;
 *     abstention/absence de poids → fallback propre vers le moteur complet.
 *  4. Médias omniflow : worker HTTP local (faux serveur) score 0.9 →
 *     artefact accepté ; score 0.5 → relance unique → fallback legacy ;
 *     worker injoignable → fallback legacy.
 *  5. Latences mesurées vs budgets cibles du plan (pré-cortex < 5 ms).
 */
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, rmSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { DOMAINES } from "@/scripts/corpus-supervise";
import { chargerDecodeurDistille, OmniFlowRuntime, readOmniFlowFlags, SEUIL_CRITIQUE_DEFAUT } from "@/lib/neural/omniflow/runtime";
import { planifier } from "@/lib/neural/omniflow/precortex";

const rt = getNeuralRuntime();
const ARCHIVES = "models/omniflow/archives-banc.jsonl";

function avecFlags(modalites: Partial<Record<"text" | "image" | "audio" | "video", "1">>): () => void {
  const avant = { text: process.env.GEN3_OMNIFLOW_TEXT, image: process.env.GEN3_OMNIFLOW_IMAGE, audio: process.env.GEN3_OMNIFLOW_AUDIO, video: process.env.GEN3_OMNIFLOW_VIDEO };
  process.env.GEN3_OMNIFLOW_TEXT = modalites.text ?? "0";
  process.env.GEN3_OMNIFLOW_IMAGE = modalites.image ?? "0";
  process.env.GEN3_OMNIFLOW_AUDIO = modalites.audio ?? "0";
  process.env.GEN3_OMNIFLOW_VIDEO = modalites.video ?? "0";
  return () => {
    process.env.GEN3_OMNIFLOW_TEXT = avant.text;
    process.env.GEN3_OMNIFLOW_IMAGE = avant.image;
    process.env.GEN3_OMNIFLOW_AUDIO = avant.audio;
    process.env.GEN3_OMNIFLOW_VIDEO = avant.video;
  };
}

/** Faux worker GPU local : image score 0.9, audio score 0.5 (échec critique). */
let fauxWorker: Server | null = null;
let urlFauxWorker = "";

beforeAll(async () => {
  await new Promise<void>((ok) => {
    fauxWorker = createServer((req, res) => {
      if (req.method !== "POST" || !req.url?.startsWith("/v1/infer/")) {
        res.writeHead(404).end();
        return;
      }
      req.resume(); // consomme le corps POST — sans lecteur, le flux reste en pause et « end » n'arrive jamais
      req.on("end", () => {
        const modalite = req.url!.split("/").pop();
        const score = modalite === "image" ? 0.9 : 0.5;
        const mime = modalite === "image" ? "image/png" : "audio/wav";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          mime,
          contenu: modalite === "image" ? "data:image/png;base64,iVBORw0KGgo=" : "data:audio/wav;base64,UklGRg==",
          critique: { score },
        }));
      });
    });
    fauxWorker.listen(0, "127.0.0.1", () => {
      const adresse = fauxWorker!.address();
      urlFauxWorker = `http://127.0.0.1:${typeof adresse === "object" && adresse ? adresse.port : 0}`;
      ok();
    });
  });
  rmSync(ARCHIVES, { force: true });
});

afterAll(() => { fauxWorker?.close(); });

describe("OmniFlowRuntime", () => {
  it("flags : défaut legacy, bascule indépendante par modalité", () => {
    const restaure = avecFlags({ image: "1" });
    try {
      const flags = readOmniFlowFlags();
      expect(flags).toEqual({ text: "legacy", image: "omniflow", audio: "legacy" }); // modalité vidéo retirée (it.153)
      expect(SEUIL_CRITIQUE_DEFAUT).toBe(0.72); // seuil du plan
    } finally { restaure(); }
  });

  it("pré-cortex SNN : plan latent < 5 ms mesuré, confiance réelle, RAG hippocampe", () => {
    rt.hippocampe.remember("Bonjour Gen3ia", "Bonjour ! Comment puis-je vous aider ?");
    const plans = ["bonjour", "dessine-moi une image", "génère un audio doux", "quel est ton modèle ?"].map((p) => planifier(p, { reseau: rt.reseau, hippocampe: rt.hippocampe, graine: 42 }));
    const latences = plans.map((p) => +p.latencePrecortexMs.toFixed(2));
    console.log("PRECORTEX:", JSON.stringify({ latences, max: Math.max(...latences), confiances: plans.map((p) => +p.snnConfidence.toFixed(2)), intents: plans.map((p) => p.intent) }));
    expect(Math.max(...latences)).toBeLessThan(5); // budget du plan : < 5 ms
    for (const p of plans) {
      expect(p.snnConfidence).toBeGreaterThanOrEqual(0);
      expect(p.snnConfidence).toBeLessThanOrEqual(1);
      expect(p.requestId).toMatch(/^omni-[0-9a-f]{8}$/);
    }
    expect(plans[1].intent).toBe("image");
    expect(plans[2].intent).toBe("audio"); // vidéo retirée (it.153) → intention audio
    expect(plans[0].intent).toBe("text"); // salutation sans mot média
  });

  it("texte legacy (défaut) : moteur complet inchangé, latence mesurée", async () => {
    const restaure = avecFlags({});
    try {
      const omni = new OmniFlowRuntime({ reseau: rt.reseau, hippocampe: rt.hippocampe, engineLegacy: rt.engine });
      const debut = performance.now();
      const r = await omni.generer("text", "bonjour");
      const latence = performance.now() - debut;
      console.log("TEXTE LEGACY:", JSON.stringify({ mode: r.mode, latenceMs: +latence.toFixed(1), texte: r.texte?.slice(0, 60) }));
      expect(r.mode).toBe("legacy");
      expect(r.raisonBascule).toBe("flag-legacy");
      expect(r.texte?.length ?? 0).toBeGreaterThan(0); // vraie réponse du moteur
    } finally { restaure(); }
  });

  it("texte omniflow : décodeur distillé + auto-critique, ou fallback honnête si poids absents", { timeout: 120_000 }, async () => {
    const restaure = avecFlags({ text: "1" });
    try {
      const decodeur = chargerDecodeurDistille();
      const omni = new OmniFlowRuntime({
        reseau: rt.reseau, hippocampe: rt.hippocampe, engineLegacy: rt.engine,
        decodeur, fichierArchives: ARCHIVES, graine: 42,
      });
      // Balayage RÉEL du corpus : quels prompts passent la porte d'ancrage,
      // lesquels retombent honnêtement sur le moteur complet ?
      const domaines = DOMAINES.flatMap((d) => d.entrees.map((e) => e.motif)).slice(0, 40);
      let omniflow = 0;
      let fallback = 0;
      let dernierOmni: Awaited<ReturnType<omni.generer>> | null = null;
      for (const motif of domaines) {
        const r = await omni.generer("text", motif);
        if (r.mode === "omniflow") {
          omniflow++;
          dernierOmni = r;
        } else fallback++;
      }
      const taux = omniflow / domaines.length;
      console.log("TEXTE OMNIFLOW:", JSON.stringify({
        omniflow, fallback, tauxOmniflow: +taux.toFixed(3),
        dernierOmni: dernierOmni ? { critique: dernierOmni.artefact?.critique, traceId: dernierOmni.artefact?.traceId, latenceMs: +(dernierOmni.artefact?.latencyMs ?? 0).toFixed(1), texte: (dernierOmni.texte ?? "").slice(0, 60) } : null,
        poidsPresents: decodeur !== null,
      }));
      if (decodeur === null) {
        // Poids distillés absents → fallback HONNÊTE vers le moteur complet.
        expect(fallback).toBe(domaines.length);
        expect(omniflow).toBe(0);
      } else {
        // La voie omniflow EXISTE réellement (au moins un passage)…
        expect(omniflow).toBeGreaterThan(0);
        expect(dernierOmni?.artefact?.critique.passed).toBe(true);
        expect(dernierOmni?.artefact?.traceId).toBeTruthy();
        // … et le routage honnête renvoie le reste au moteur complet.
        expect(fallback).toBeGreaterThan(0);
        // Traçabilité archivée (JSONL local).
        expect(existsSync(ARCHIVES)).toBe(true);
        const lignes = readFileSync(ARCHIVES, "utf-8").trim().split("\n");
        const derniere = JSON.parse(lignes[lignes.length - 1] ?? "{}") as { modality?: string; traceId?: string };
        expect(derniere.modality).toBe("text");
        expect(derniere.traceId).toBe(dernierOmni?.artefact?.traceId);
      }
    } finally { restaure(); }
  });

  it("médias omniflow : worker HTTP score 0.9 → artefact accepté et archivé", async () => {
    const restaure = avecFlags({ image: "1" });
    try {
      const omni = new OmniFlowRuntime({
        reseau: rt.reseau, hippocampe: rt.hippocampe, engineLegacy: rt.engine,
        moteursMediaLegacy: { image: () => ({ mime: "image/svg+xml", data_uri: "data:image/svg+xml;base64,TEVHRUNZ" }) },
        workerUrl: urlFauxWorker, fichierArchives: ARCHIVES, graine: 42,
      });
      const r = await omni.generer("image", "dessine une fractale neuronale");
      console.log("IMAGE OMNIFLOW:", JSON.stringify({ mode: r.mode, mime: r.artefact?.mimeType, critique: r.artefact?.critique, latenceMs: +(r.artefact?.latencyMs ?? 0).toFixed(1) }));
      expect(r.mode).toBe("omniflow");
      expect(r.artefact?.mimeType).toBe("image/png");
      expect(r.artefact?.critique.score).toBeGreaterThanOrEqual(0.72);
      expect(r.artefact?.contenu.startsWith("data:image/png")).toBe(true);
    } finally { restaure(); }
  });

  it("médias omniflow : score 0.5 → relance unique puis fallback legacy propre", async () => {
    const restaure = avecFlags({ audio: "1" });
    try {
      const omni = new OmniFlowRuntime({
        reseau: rt.reseau, hippocampe: rt.hippocampe, engineLegacy: rt.engine,
        moteursMediaLegacy: { audio: () => ({ mime: "audio/wav", data_uri: "data:audio/wav;base64,TEVHRUNZ" }) },
        workerUrl: urlFauxWorker, graine: 42,
      });
      const r = await omni.generer("audio", "génère un son doux");
      console.log("AUDIO FALLBACK:", JSON.stringify({ mode: r.mode, raison: r.raisonBascule }));
      expect(r.mode).toBe("legacy"); // le worker échoue au seuil → moteur local
      expect(r.raisonBascule).toContain("worker-critique-insuffisante");
      expect(r.artefact?.mimeType).toBe("audio/wav"); // le fallback a produit
    } finally { restaure(); }
  });

  it("worker injoignable : fallback legacy immédiat (jamais d'échec utilisateur)", async () => {
    const restaure = avecFlags({ audio: "1" });
    try {
      const omni = new OmniFlowRuntime({
        reseau: rt.reseau, hippocampe: rt.hippocampe, engineLegacy: rt.engine,
        moteursMediaLegacy: { audio: () => ({ mime: "audio/wav", data_uri: "data:audio/wav;base64,AAAA" }) },
        workerUrl: "http://127.0.0.1:9", // port fermé — connexion refusée
        graine: 42,
      });
      const r = await omni.generer("audio", "génère un son de 4 secondes");
      console.log("AUDIO WORKER-KO:", JSON.stringify({ mode: r.mode, raison: r.raisonBascule }));
      expect(r.mode).toBe("legacy");
      expect(r.raisonBascule).toContain("worker-critique-insuffisante");
    } finally { restaure(); }
  });

  it("budgets de latence mesurés vs cibles du plan", async () => {
    const restaure = avecFlags({ text: "1" });
    try {
      const omni = new OmniFlowRuntime({ reseau: rt.reseau, hippocampe: rt.hippocampe, engineLegacy: rt.engine, decodeur: chargerDecodeurDistille(), graine: 42 });
      const r = await omni.generer("text", "bonjour");
      const plan = omni.planifier("bonjour");
      const budget = {
        precortexMs: +plan.latencePrecortexMs.toFixed(2),
        texteOmniflowTotalMs: +(r.artefact?.latencyMs ?? 0).toFixed(1),
        ciblePrecortexPlan: "< 5 ms",
        cibleTextePlan: "0.35 s (1er token)",
      };
      console.log("BUDGETS MESURES:", JSON.stringify(budget));
      expect(budget.precortexMs).toBeLessThan(5);
    } finally { restaure(); }
  });
});
