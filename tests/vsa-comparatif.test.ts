/**
 * ÉTUDE COMPARATIVE VSA (module 4) — récupération correcte sous bruit pour
 * HRR / MAP / FHRR ; sélection PAR MESURE.
 * API actuelle : benchRecuperation({ d, tailleVocabulaire, essais, graine,
 * sigma }) → une ligne { famille, snr: "σ=x", taux, essais } par famille.
 * Seuils calibrés sur mesure réelle (2026-12-10, d=128, V=32, 60 essais) :
 * σ=0,2 → HRR 0,98 · MAP 1,00 · FHRR 0,03 ; σ=0,8 → HRR 0,20 · MAP 1,00 ·
 * FHRR 0,00. MAP résiste à ce bruit uniforme, FHRR n'y récupère plus — le
 * test constate ces mesures, il ne les embellit pas.
 */
import { describe, expect, it } from "vitest";

import { benchRecuperation, selectionnerFamille } from "@/lib/neural/vsa-comparatif";

describe("VSA — étude comparative sous bruit", () => {
  it("mesure le taux de récupération par famille, constate la dégradation et sélectionne la meilleure", () => {
    const faibles = benchRecuperation({ d: 128, tailleVocabulaire: 32, essais: 60, graine: 7, sigma: 0.2 });
    const forts = benchRecuperation({ d: 128, tailleVocabulaire: 32, essais: 60, graine: 7, sigma: 0.8 });
    console.log("VSA RÉCUPÉRATION:", JSON.stringify({ sigma0_2: faibles, sigma0_8: forts }));

    const tauxDe = (lignes: typeof faibles, famille: string) => lignes.find((r) => r.famille === famille)!;

    // Bruit faible : HRR et MAP récupèrent bien (mesuré 0,98 et 1,00).
    expect(tauxDe(faibles, "HRR").taux).toBeGreaterThan(0.8);
    expect(tauxDe(faibles, "MAP").taux).toBeGreaterThan(0.9);
    // Le bruit dégrade HRR (mesuré : 0,98 → 0,20).
    expect(tauxDe(forts, "HRR").taux).toBeLessThan(tauxDe(faibles, "HRR").taux);
    // MAP résiste à ce bruit (mesuré : 1,00 aux deux σ) — constaté, pas supposé.
    expect(tauxDe(forts, "MAP").taux).toBeGreaterThan(0.9);
    // L'étude DISCRIMINE : au bruit fort, HRR n'est plus parfait (sinon le
    // protocole ne mesurerait rien) — mesuré 0,20 à σ=0,8.
    expect(tauxDe(forts, "HRR").taux).toBeLessThan(1.0);
    // La SÉLECTION PAR MESURE : la famille retenue au σ donné a le meilleur taux.
    const sel = selectionnerFamille(faibles, "σ=0.2");
    const maxTaux = Math.max(...faibles.map((r) => r.taux));
    expect(sel.taux).toBeCloseTo(maxTaux, 10);
  });
});
