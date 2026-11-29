/**
 * BANC DE COMPRESSION (socle 5.2) — quantification réelle sur des poids
 * gaussiens déterministes (PRNG fixé), erreurs mesurées, budgets vérifiés.
 * L'intégration sur les poids RÉELS du décodeur masqué est dans
 * tests/decodeur-masque.test.ts (poids entraînés puis quantifiés).
 */
import { expect, it } from "vitest";

import { erreurQuantification, estimerMemoireOctets, quantifier, rapportCompression, verifierBudget, type SectionRapport } from "@/lib/neural/compression/quantification";

function prng(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 14), 61 | t) ^ t) >>> 0;
    return t / 4294967296;
  };
}

/** Poids gaussiens déterministes (Box-Muller). */
function poidsGaussiens(n: number, graine: number): Float32Array {
  const r = prng(graine);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const u1 = Math.max(r(), 1e-12);
    const u2 = r();
    const rac = Math.sqrt(-2 * Math.log(u1));
    out[i] = rac * Math.cos(2 * Math.PI * u2);
    if (i + 1 < n) out[i + 1] = rac * Math.sin(2 * Math.PI * u2);
  }
  return out;
}

it("quantification symétrique : erreurs croissantes INT8 < INT4 < 2-bit, mémoire exacte", () => {
  const poids = poidsGaussiens(20000, 42);
  const erreurs = [8, 4, 2].map((b) => {
    const q = quantifier(poids, b as 8 | 4 | 2);
    return { bits: b, err: erreurQuantification(poids, q.dequantiser()), octets: q.octets };
  });
  console.log("QUANTIFICATION:", JSON.stringify(erreurs.map((e) => ({
    bits: e.bits,
    rmseRelatifPourcent: +(e.err.rmseRelatif * 100).toFixed(3),
    correlation: +e.err.correlation.toFixed(5),
    octets: e.octets,
  }))));
  // Dégradation monotone avec la précision (garde-fou d'implémentation).
  expect(erreurs[0].err.rmseRelatif).toBeLessThan(erreurs[1].err.rmseRelatif);
  expect(erreurs[1].err.rmseRelatif).toBeLessThan(erreurs[2].err.rmseRelatif);
  // Qualité mesurée : INT8 quasi parfait, INT4 fin, 2-bit dégradé mais corrélé.
  expect(erreurs[0].err.rmseRelatif).toBeLessThan(0.01);
  expect(erreurs[0].err.correlation).toBeGreaterThan(0.999);
  expect(erreurs[1].err.rmseRelatif).toBeLessThan(0.04);
  expect(erreurs[1].err.correlation).toBeGreaterThan(0.98); // mesuré : 0.9836
  expect(erreurs[2].err.correlation).toBeGreaterThan(0.7);
  // Mémoire : packing exact 1 / 0.5 / 0.25 octet par paramètre.
  expect(erreurs[0].octets).toBe(20000);
  expect(erreurs[1].octets).toBe(10000);
  expect(erreurs[2].octets).toBe(5000);
  // aller-retour : déquantisation dans les bornes de la grille.
  const q4 = quantifier(poids, 4);
  const d4 = q4.dequantiser();
  for (let i = 0; i < 100; i++) expect(Math.abs(d4[i])).toBeLessThanOrEqual(q4.echelle * 7 + 1e-6);
});

it("budgets VRAM par modalité : vidéo ≤ 12 Gio, image ≤ 4 Gio (fp32 vs INT4)", () => {
  const GIO = 1 << 30;
  // Étudiant vidéo compact 1,2 Md params : fp32 dépasse 12 Gio ? non (4,6 Gio) ;
  // mais 4 Md fp32 dépasse, INT4 tient.
  const video4Md = verifierBudget(4e9, 32, 12 * GIO);
  expect(video4Md.ok).toBe(false); // fp32 ne tient pas → compression OBLIGATOIRE
  const video4MdInt4 = verifierBudget(4e9, 4, 12 * GIO);
  expect(video4MdInt4.ok).toBe(true); // INT4 tient (2 Gio)
  const image700M = verifierBudget(700e6, 4, 4 * GIO);
  expect(image700M.ok).toBe(true); // INT4 ≤ 4 Gio
  console.log("BUDGETS:", JSON.stringify({
    video4Md_fp32: { ok: video4Md.ok, Gio: +(video4Md.memoireOctets / GIO).toFixed(2) },
    video4Md_int4: { ok: video4MdInt4.ok, Gio: +(video4MdInt4.memoireOctets / GIO).toFixed(2) },
    image700M_int4: { ok: image700M.ok, Mio: Math.round(image700M.memoireOctets / (1 << 20)) },
  }));
});

it("rapport de compression : markdown complet avec réduction mesurée", () => {
  const poids = poidsGaussiens(100000, 7);
  const sections: SectionRapport[] = [8, 4].map((b) => {
    const bits = b as 8 | 4;
    const q = quantifier(poids, bits);
    const err = erreurQuantification(poids, q.dequantiser());
    const avant = estimerMemoireOctets(poids.length, 32);
    const apres = estimerMemoireOctets(poids.length, bits);
    return { nom: `tenseur-demo`, bits, nbParams: poids.length, erreur: err, memoireAvantOctets: avant, memoireApresOctets: apres, reductionPourcent: (1 - apres / avant) * 100 };
  });
  const rapport = rapportCompression(sections);
  console.log("RAPPORT COMPRESSION:\n" + rapport.split("\n").slice(0, 4).join("\n"));
  expect(rapport).toContain("| tenseur-demo | INT8 |");
  // Réductions attendues calculées (fp32→INT8 ≈ 64-75 % selon l'entête, fp32→INT4 au-delà).
  expect(rapport).toContain(`${sections[0].reductionPourcent.toFixed(1)} %`);
  expect(rapport).toContain(`${sections[1].reductionPourcent.toFixed(1)} %`);
  expect(sections[0].reductionPourcent).toBeGreaterThan(60);
  expect(sections[1].reductionPourcent).toBeGreaterThan(sections[0].reductionPourcent);
});
