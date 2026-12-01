import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GenerationRuntime } from "../runtime/generation-runtime";
import type { GenerationRequest, GenerateurMultimodal } from "../runtime/generation-contracts";
import { capacitesParDefaut, deciderCalcul, escalader, choisirProfil } from "../runtime/compute-scheduler";
import { RegistreModeles, type PoidsModele } from "../runtime/model-registry";

function requete(modality: GenerationRequest["modality"], compute: GenerationRequest["compute"] = "auto", quality: GenerationRequest["quality"] = "standard"): GenerationRequest {
  return { modality, prompt: "astronaute sur Mars", quality, compute };
}

const CAPACITES_COMPLETES = { coeursCpu: 8, memoireMo: 8192, webgpuDisponible: true, gpuCloudDisponible: true };
const CAPACITES_LEGERES = { coeursCpu: 2, memoireMo: 1024, webgpuDisponible: false, gpuCloudDisponible: false };
const CAPACITES_SANS_CLOUD = { coeursCpu: 8, memoireMo: 8192, webgpuDisponible: true, gpuCloudDisponible: false };

/* --------------------------- Scheduler (plan §5) --------------------------- */
describe("compute-scheduler — répartition CPU/WebGPU/GPU cloud", () => {
  it("profil LIGHT sur appareil modeste, DEEP avec cloud + qualité max", () => {
    expect(choisirProfil(CAPACITES_LEGERES, "standard")).toBe("LIGHT");
    expect(choisirProfil(CAPACITES_COMPLETES, "maximum")).toBe("DEEP");
    expect(choisirProfil(CAPACITES_SANS_CLOUD, "maximum")).toBe("STANDARD"); // dégradé honnête
  });

  it("auto : coût minimal pour une tâche légère, cloud pour la vidéo en DEEP", () => {
    const legere = deciderCalcul({ tache: "tokenisation", qualite: "standard", demande: "auto", capacites: CAPACITES_COMPLETES });
    expect(legere.ressource).toBe("cpu"); // coût 1 < webgpu 4 < cloud 9
    const lourde = deciderCalcul({ tache: "video", qualite: "maximum", demande: "auto", capacites: CAPACITES_COMPLETES });
    expect(lourde.ressource).toBe("cloud_gpu"); // coût 1 < cpu 40
    expect(lourde.profil).toBe("DEEP");
  });

  it("demande explicite honoree ; demande indisponible → repli CPU nommé", () => {
    const ok = deciderCalcul({ tache: "image", qualite: "high", demande: "webgpu", capacites: CAPACITES_COMPLETES });
    expect(ok.ressource).toBe("webgpu");
    const repli = deciderCalcul({ tache: "image", qualite: "high", demande: "cloud_gpu", capacites: CAPACITES_LEGERES });
    expect(repli.ressource).toBe("cpu");
    expect(repli.raison).toContain("indisponible");
  });

  it("escalade : webgpu échoué → cloud_gpu si disponible, null sinon", () => {
    expect(escalader("webgpu", CAPACITES_COMPLETES)?.ressource).toBe("cloud_gpu");
    expect(escalader("webgpu", CAPACITES_SANS_CLOUD)).toBeNull();
  });
});

/* --------------------------- Registre (plan §10 : poids versionnés) --------------------------- */
describe("registre des modèles — poids persistants, versionnés, empreinte vérifiée", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "gen3-reg-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  function poidsTest(): PoidsModele {
    return { format: "gen3-weights-1", tenseurs: { w: { shape: [2, 2], data: [0.1, 0.2, 0.3, 0.4] } } };
  }

  it("enregistrer → lister → dernier ; empreinte SHA-256 stable", async () => {
    const registre = new RegistreModeles(join(dir, "registre.json"), dir);
    const entree = await registre.enregistrer({ id: "gen3-language", modality: "text", version: "0.1.0", poids: poidsTest(), provenance: "gen3-entraine", metriques: { perplexite: 3.2 } });
    expect(entree.nombreParametres).toBe(4);
    expect(entree.empreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(RegistreModeles.empreintePoids(poidsTest())).toBe(entree.empreinte);
    const relu = await registre.dernier("gen3-language");
    expect(relu?.version).toBe("0.1.0");
    expect(relu?.metriques?.perplexite).toBe(3.2);
  });

  it("chargement : poids corrompus → refus (intégrité §8)", async () => {
    const registre = new RegistreModeles(join(dir, "registre.json"), dir);
    const entree = await registre.enregistrer({ id: "gen3-vision", modality: "image", version: "0.1.0", poids: poidsTest(), provenance: "gen3-entraine" });
    const charges = await registre.charger(entree);
    expect(charges.tenseurs.w.data).toEqual([0.1, 0.2, 0.3, 0.4]);
    // Altération du fichier :
    const fs = await import("node:fs/promises");
    const chemin = join(dir, `${entree.fichier}`);
    const brut = JSON.parse(await fs.readFile(chemin, "utf8")) as PoidsModele;
    brut.tenseurs.w.data[0] = 0.99;
    await fs.writeFile(chemin, JSON.stringify(brut));
    await expect(registre.charger(entree)).rejects.toThrow("empreinte");
  });

  it("versions multiples : le dernier gagne, l'ancien reste chargeable", async () => {
    const registre = new RegistreModeles(join(dir, "registre.json"), dir);
    await registre.enregistrer({ id: "m", modality: "latent", version: "0.1.0", poids: poidsTest(), provenance: "gen3-initialise" });
    const v2 = { format: "gen3-weights-1" as const, tenseurs: { w: { shape: [1, 1], data: [1] } } };
    await registre.enregistrer({ id: "m", modality: "latent", version: "0.2.0", poids: v2, provenance: "gen3-entraine" });
    expect((await registre.dernier("m"))?.version).toBe("0.2.0");
    expect((await registre.lister()).filter((m) => m.id === "m")).toHaveLength(2);
  });
});

/* --------------------------- Runtime (plan §2.2) --------------------------- */
describe("GenerationRuntime — natif prioritaire, escalade, repli structurel", () => {
  function generateurFaux(modality: "text", pret: boolean, echoue = false, provenance = "gen3-native"): GenerateurMultimodal {
    return {
      modality,
      nom: "GEN3-LANGUAGE",
      version: "0.1.0",
      pret,
      generer: async () => {
        if (echoue) throw new Error("simulateur de panne");
        return { modality, artifactId: "art-1", modelVersion: "0.1.0", qualityMetrics: { coherence: 0.8 }, durationMs: 5, provenance };
      },
    };
  }

  it("générateur natif prêt → résultat gen3-native avec décision de calcul", async () => {
    const runtime = new GenerationRuntime({ generateurs: [generateurFaux("text", true)], replis: {} });
    const res = await runtime.executer(requete("text"));
    expect(res.provenance).toBe("gen3-native");
    expect(res.qualityMetrics.coherence).toBe(0.8);
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("natif non prêt → repli structurel avec provenance « secours-structurel »", async () => {
    const runtime = new GenerationRuntime({
      generateurs: [generateurFaux("text", false)],
      replis: { text: async () => ({ modality: "text", artifactId: "art-legacy", modelVersion: "legacy", qualityMetrics: {}, durationMs: 1, provenance: "" }) },
    });
    const res = await runtime.executer(requete("text"));
    expect(res.provenance).toBe("secours-structurel");
    expect(res.artifactId).toBe("art-legacy");
  });

  it("aucun natif ni repli → erreur honnête", async () => {
    const runtime = new GenerationRuntime({ generateurs: [], replis: {} });
    await expect(runtime.executer(requete("image"))).rejects.toThrow("aucun chemin");
  });

  it("capacités injectées : decision DEEP honnête sans cloud (pas de promesse artificielle)", () => {
    const d = deciderCalcul({ tache: "entrainement", qualite: "maximum", demande: "auto", capacites: CAPACITES_LEGERES });
    expect(d.ressource).toBe("cpu");
    expect(d.raison).toContain("coût minimal");
    void capacitesParDefaut; // détection réelle uniquement hors tests
  });
});
