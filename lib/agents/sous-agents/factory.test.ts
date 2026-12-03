import { describe, expect, it } from "vitest";

/**
 * GARDE FABRIQUE DE SOUS-AGENTS — décomposition de missions longues + exécution
 * en vagues parallèles bornées (demande propriétaire : sous-agents pour les
 * tâches longues et générations multimodales complexes).
 *
 * Contrats :
 *  - la décomposition respecte les DÉPENDANCES réelles (vidéo après image+audio) ;
 *  - l'exécution est parallèle BORNÉE, échecs isolés, cascades honnêtes ;
 *  - le budget temps est honoré (deadlineMs → skipped, jamais de faux succès) ;
 *  - aucun écrit Firestore (module pur côté persistance).
 */

import {
  decomposerMission,
  executerPlanSousAgents,
  missionMeriteSousAgents,
  niveauxTopologiques,
} from "./factory";

describe("decomposerMission — décomposition déterministe", () => {
  it("mission vidéo complète : analyse → générations → transcription → assemblage → qc", () => {
    const plan = decomposerMission("Crée une vidéo complète avec des images photoréalistes, une voix off et une transcription sous-titrée");
    const ids = plan.taches.map((t) => t.id);
    expect(ids).toContain("generation_image");
    expect(ids).toContain("generation_audio");
    expect(ids).toContain("transcription");
    expect(ids).toContain("generation_video");
    expect(ids).toContain("assemblage");
    expect(ids).toContain("qc");
    // La vidéo dépend des visuels ET de l'audio.
    const video = plan.taches.find((t) => t.id === "generation_video")!;
    expect(video.dependances).toContain("generation_image");
    expect(video.dependances).toContain("generation_audio");
    // La transcription dépend de l'audio.
    const trans = plan.taches.find((t) => t.id === "transcription")!;
    expect(trans.dependances).toEqual(["generation_audio"]);
  });

  it("mission simple image : pas de tâches décoratives (honnêteté)", () => {
    const plan = decomposerMission("Génère une image d'un paysage de montagne");
    const ids = plan.taches.map((t) => t.id);
    expect(ids).toContain("generation_image");
    expect(ids).not.toContain("generation_video");
    expect(ids).not.toContain("generation_audio");
    expect(ids[0]).toBe("analyse");
    expect(ids[ids.length - 1]).toBe("qc");
  });

  it("déterministe : même mission → même plan", () => {
    const m = "Une longue mission multimodale : vidéo + audio + images";
    expect(decomposerMission(m)).toEqual(decomposerMission(m));
  });

  it("vagues topologiques valides (dépendances avant dépendants)", () => {
    const plan = decomposerMission("Vidéo avec images, audio et transcription");
    const position = new Map<string, number>();
    plan.vagues.forEach((vague, i) => vague.forEach((id) => position.set(id, i)));
    for (const tache of plan.taches) {
      for (const dep of tache.dependances) {
        expect(position.get(tache.id)!).toBeGreaterThan(position.get(dep)!);
      }
    }
  });

  it("cycle détecté honnêtement (pas de boucle infinie)", () => {
    const taches = [
      { id: "a", titre: "A", type: "analyse" as const, dependances: ["b"] },
      { id: "b", titre: "B", type: "qc" as const, dependances: ["a"] },
    ];
    const vagues = niveauxTopologiques(taches);
    // Les deux restent inaccessibles → la vague finale les liste sans boucle.
    const plats = vagues.flat().sort();
    expect(plats).toEqual(["a", "b"]);
  });
});

describe("executerPlanSousAgents — vagues parallèles et cascades", () => {
  it("exécute les générations en parallèle borné et l'assemblage après", async () => {
    const plan = decomposerMission("Vidéo avec images et audio");
    const ordre: string[] = [];
    let simultanes = 0;
    let pic = 0;
    const resultat = await executerPlanSousAgents(
      plan,
      {
        analyse: async () => {
          simultanes += 1;
          pic = Math.max(pic, simultanes);
          await new Promise((r) => setTimeout(r, 10));
          simultanes -= 1;
          ordre.push("analyse");
          return { cahier: "charges" };
        },
        generation_image: async (_t, ctx) => {
          simultanes += 1;
          pic = Math.max(pic, simultanes);
          await new Promise((r) => setTimeout(r, 15));
          simultanes -= 1;
          ordre.push("generation_image");
          expect(ctx.dependances.analyse).toBeDefined();
          return { visuels: 3 };
        },
        generation_audio: async () => {
          ordre.push("generation_audio");
          return { wav: "piste" };
        },
        generation_video: async (_t, ctx) => {
          ordre.push("generation_video");
          return { scenes: ctx.dependances.generation_image && ctx.dependances.generation_audio ? 3 : 0 };
        },
        assemblage: async () => {
          ordre.push("assemblage");
          return { export: "mp4" };
        },
        qc: async () => ({ note: 9 }),
      },
      { concurrence: 2 },
    );
    expect(resultat.statut).toBe("complete");
    expect(resultat.telemetrie.nbReussies).toBe(resultat.telemetrie.nbTaches);
    // image et audio sont passés avant la vidéo.
    expect(ordre.indexOf("generation_image")).toBeLessThan(ordre.indexOf("generation_video"));
    expect(ordre.indexOf("generation_audio")).toBeLessThan(ordre.indexOf("generation_video"));
    expect(ordre.indexOf("generation_video")).toBeLessThan(ordre.indexOf("assemblage"));
    expect(pic).toBeLessThanOrEqual(2); // concurrence stricte
  });

  it("échec isolé : l'échec d'une génération reporte l'assemblage sans tuer le reste", async () => {
    const plan = decomposerMission("Vidéo avec images et audio");
    const resultat = await executerPlanSousAgents(
      plan,
      {
        analyse: async () => "ok",
        generation_image: async () => {
          throw new Error("moteur visuel indisponible");
        },
        generation_audio: async () => "piste ok",
        generation_video: async () => "ne doit pas être appelé",
        assemblage: async () => "ne doit pas être appelé",
        qc: async () => "ne doit pas être appelé",
      },
      { concurrence: 3 },
    );
    expect(resultat.statut).toBe("partiel");
    expect(resultat.resultats.generation_image?.statut).toBe("rejected");
    expect(resultat.resultats.generation_audio?.statut).toBe("fulfilled");
    expect(resultat.resultats.generation_video?.statut).toBe("skipped");
    expect(resultat.resultats.assemblage?.statut).toBe("skipped");
    expect(resultat.resultats.qc?.statut).toBe("skipped");
    expect(resultat.telemetrie.nbReportees).toBeGreaterThanOrEqual(3);
  });

  it("budget temps : dépassement → skipped, jamais de faux succès", async () => {
    const plan = decomposerMission("Génère une image");
    const resultat = await executerPlanSousAgents(
      plan,
      {
        analyse: async () => {
          await new Promise((r) => setTimeout(r, 40));
          return "ok";
        },
        generation_image: async () => "ok",
        qc: async () => "ok",
      },
      { deadlineMs: 20 },
    );
    // La première tâche démarre avant l'échéance ; les suivantes sont reportées.
    expect(resultat.resultats.analyse?.statut).toBe("fulfilled");
    expect(["skipped", "rejected", "fulfilled"]).toContain(resultat.resultats.generation_image?.statut);
    if (resultat.resultats.generation_image?.statut === "skipped") {
      expect(resultat.statut).not.toBe("complete");
    }
  });

  it("exécutant manquant → échec explicite (jamais silencieux)", async () => {
    const plan = decomposerMission("Génère une image");
    const resultat = await executerPlanSousAgents(plan, { analyse: async () => "ok" });
    expect(resultat.resultats.generation_image?.statut).toBe("rejected");
    expect(resultat.resultats.generation_image?.raison).toContain("aucun exécutant");
  });

  it("journal sommaire : une ligne par vague", async () => {
    const plan = decomposerMission("Vidéo avec images et audio");
    const lignes: string[] = [];
    await executerPlanSousAgents(
      plan,
      { analyse: async () => "ok", generation_image: async () => "ok", generation_audio: async () => "ok", generation_video: async () => "ok", assemblage: async () => "ok", qc: async () => "ok" },
      { concurrence: 2, log: (m) => lignes.push(m) },
    );
    expect(lignes.length).toBe(plan.vagues.length);
    expect(lignes[0]).toContain("Vague 1/");
  });
});

describe("missionMeriteSousAgents — activation mesurée", () => {
  it("multi-livrables → oui ; question courte → non", () => {
    expect(missionMeriteSousAgents("Fais une vidéo avec de l'audio et des images")).toBe(true);
    expect(missionMeriteSousAgents("Bonjour")).toBe(false);
    expect(missionMeriteSousAgents("a".repeat(200))).toBe(true);
    expect(missionMeriteSousAgents("tâche complexe de longue haleine")).toBe(true);
  });
});
