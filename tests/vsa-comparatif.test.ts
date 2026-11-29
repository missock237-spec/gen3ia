/**
 * ÉTUDE COMPARATIVE VSA (module 4) — récupération correcte vs SNR pour
 * HRR / MAP / FHRR, avec et sans redondance ; sélection PAR MESURE.
 * Protocole équitable : bruit gaussien, σ = rms(signal)/snr (chaque famille
 * est testée à SNR égal, pas à σ égal — leurs amplitudes diffèrent).
 */
import { describe, expect, it } from "vitest";

import { benchRecuperation, selectionnerFamille } from "@/lib/neural/vsa-comparatif";

describe("VSA — étude comparative sous bruit", () => {
  it("mesure le taux de récupération par famille et par SNR, sélectionne le meilleur", () => {
    const resultats = benchRecuperation({ dimension: 128, nVocab: 32, nEssais: 40, snrs: [4, 1, 0.5, 0.25], graine: 7 });
    console.log("VSA RÉCUPÉRATION (SNR 8→1):", JSON.stringify(resultats, null, 0));
    // Sanity à SNR élevé : toutes les familles récupèrent bien.
    for (const r of resultats) expect(r.parSnr["4"]).toBeGreaterThan(0.8);
    // Le bruit dégrade : le taux au SNR le plus bas est inférieur.
    for (const r of resultats) expect(r.parSnr["0.25"]).toBeLessThan(r.parSnr["4"]);
    // L'étude DISCRIMINE : au SNR le plus difficile, au moins une famille
    // n'est plus parfaite (sinon le protocole ne mesure rien).
    const durees = resultats.map((r) => Math.min(r.parSnr["0.25"], r.parSnrRedondant["0.25"]));
    expect(Math.max(...durees)).toBeLessThan(1.0);
    // La SÉLECTION PAR MESURE : la famille retenue au SNR difficile a le
    // meilleur taux (simple OU redondant).
    const sel = selectionnerFamille(resultats, "0.25");
    const maxTaux = Math.max(...resultats.flatMap((r) => [r.parSnr["0.25"], r.parSnrRedondant["0.25"]]));
    console.log("SÉLECTION SNR=0.25:", JSON.stringify({ sel, parFamille: resultats.map((r) => ({ f: r.famille, s: r.parSnr["0.25"], r: r.parSnrRedondant["0.25"] })) }));
    expect(sel.taux).toBeCloseTo(maxTaux, 10);
  });
});
