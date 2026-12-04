import { describe, expect, it } from "vitest";
import { composerDepuisVocation } from "@/lib/neural/vocation-pont";
import { genererVisuelNeuralBrut } from "@/lib/neural/media-service";
import { MoteurDeduction } from "@/lib/cognitif/raisonnement/deduction";
import { resoudreAvecOutilGenere } from "@/lib/outils/atelier";

/**
 * SUITE DE VÉRIFICATION « TÂCHES DE GÉNÉRATION POUSSÉES À GEN3 »
 * (demande propriétaire 2026-12-04 : « pousse plusieurs tâches de génération
 * à gen3 puis vérifie si il travaille comme prévu »). Chaque tâche est une
 * GÉNÉRATION RÉELLE par les moteurs du dépôt, avec vérification de la sortie.
 */
describe("tâches de génération poussées à gen3 — sortie vérifiée", () => {
  it("TÂCHE 1 — génération TEXTE : question dans le cadre vocation → réponse ancrée", () => {
    const composition = composerDepuisVocation("que sais-tu faire en cybersécurité ?");
    expect(composition, "gen3 doit répondre dans son cadre").toBeTruthy();
    expect(composition!.texte.length).toBeGreaterThan(40);
    expect(composition!.source).toBe("vocation");
  });

  it("TÂCHE 2 — HONNÊTETÉ : hors cadre → refusal explicite, jamais d'invention", () => {
    // contrat du PONT : null = hors cadre (la route API le traduit en connu:false)
    expect(composerDepuisVocation("compose-moi une symphonie baroque")).toBeNull();
  });

  it("TÂCHE 3 — génération IMAGE : signature binaire réelle + dimensions", async () => {
    const visuel = await genererVisuelNeuralBrut({ prompt: "un phare au bord de l'océan tempêteux", ratio: "16:9" });
    const tete = [...visuel.image.subarray(0, 3)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(["ffd8ff", "89504e"]).toContain(tete.slice(0, 6)); // JPEG ou PNG réels
    expect(visuel.image.length).toBeGreaterThan(10_000);
    expect(visuel.width).toBeGreaterThan(200);
    expect(visuel.height).toBeGreaterThan(100);
  });

  it("TÂCHE 4 — génération de DÉDUCTION : syllogisme dérivé et EXPLIQUÉ", () => {
    const m = new MoteurDeduction();
    m.ajouterFait({ sujet: "module-facturation", predicat: "a", objet: "tests verts", confiance: 0.95, source: "CI #991" });
    m.ajouterRegle({ nom: "vert→déployable", si: [{ sujet: "?", predicat: "a", objet: "tests verts" }], alors: { predicat: "peut être", objet: "déployé" }, confiance: 0.9 });
    const { conclusions } = m.deriver();
    const c = conclusions.find((x) => x.fait.objet === "déployé");
    expect(c, "gen3 doit dériver « peut être déployé »").toBeTruthy();
    expect(c!.fait.confiance).toBeCloseTo(0.855, 2);
    expect(c!.derivation[0]).toContain("module-facturation · a · tests verts");
  });

  it("TÂCHE 5 — AUTO-OUTILLAGE : gen3 se crée un outil et résout un problème spécialisé", () => {
    const normales = [21.2, 20.8, 21.5, 21.0, 22.1, 20.9, 21.7];
    const donnees = [...normales, 45, ...normales.map((v) => v + 0.1), 5, ...normales.map((v) => v - 0.1), 60];
    const reponse = resoudreAvecOutilGenere({
      probleme: "Détecter les valeurs aberrantes du capteur de la serre (hors norme).",
      donnees,
      exemples: [
        { entree: [10, 10, 10, 10, 50], attendu: { indices: [4], valeurs: [50], moyenne: 18, ecartType: 16 } },
        { entree: [20, 20, 20, 20, 2], attendu: { indices: [4], valeurs: [2], moyenne: 16.4, ecartType: 7.2 } },
      ],
      parametres: { seuil: 1.5 },
      nom: "tache-generation-serre",
    });
    expect("refus" in reponse && reponse.refus).toBeFalsy();
    if ("outil" in reponse) {
      const r = reponse.resultat as { indices: number[]; valeurs: number[] };
      expect(r.indices).toEqual([7, 15, 23]);
      expect(r.valeurs).toEqual([45, 5, 60]);
    }
  });
});
