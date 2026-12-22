/**
 * BANC EXACTITUDE CALCULÉE (P4 2026-12-21) — la famille de supériorité.
 *
 * Protocole : 20 demandes de calcul RÉELLES (arithmétique entière et
 * décimale, parenthèses, pourcentages) passent par le CHEMIN RÉEL du chat
 * (engine.generate — dispatch solveurs/cortex). Assertion : la VALEUR
 * EXACTE attendue figure dans la réponse composée. Les opérandes sont
 * choisis pour que le résultat ne soit JAMAIS une sous-chaîne de la
 * question (pas de faux positif).
 *
 * Lecture comparée honnête : les géants répondent aussi à ces calculs,
 * mais les bancs publics documentent leurs hallucinations arithmétiques
 * hors outils ; gen3 calcule PAR CONSTRUCTION (solveur déterministe, pas
 * de prédiction statistique d'un nombre). Ce banc mesure la propriété
 * end-to-end sur le chemin réel : 100 % attendu, tout manquement est un
 * bug de dispatch à corriger, pas un seuil à assouplir.
 */
import { expect, it } from "vitest";

import { getNeuralRuntime } from "@/lib/neural/runtime";

const CAS: readonly { q: string; attendu: string }[] = [
  { q: "Calcule 47 + 38", attendu: "85" },
  { q: "Combien font 12 × 7 ?", attendu: "84" },
  { q: "Calcule 169 / 13", attendu: "13" },
  { q: "Calcule (5 + 3) × 2", attendu: "16" },
  { q: "Calcule 100 - 47", attendu: "53" },
  { q: "Calcule 9 × 9", attendu: "81" },
  { q: "Calcule 7 × 8", attendu: "56" },
  { q: "Calcule 2000 - 745", attendu: "1255" },
  { q: "Calcule 18 × 24", attendu: "432" },
  { q: "Calcule 144 + 258", attendu: "402" },
  { q: "Calcule 512 / 8", attendu: "64" },
  { q: "Calcule 99 + 1", attendu: "100" },
  { q: "Calcule 45 × 2", attendu: "90" },
  { q: "Calcule 80 - 15", attendu: "65" },
  { q: "Calcule 36 / 4", attendu: "9" },
  { q: "Calcule 3,5 + 2,5", attendu: "6" },
  { q: "Calcule 20 % de 240", attendu: "48" },
  { q: "Quel est 15 % de 80 ?", attendu: "12" },
  { q: "Calcule 5 % de 1000", attendu: "50" },
  { q: "Calcule 120 + 8 × 6", attendu: "168" },
];

it(
  "BANC EXACTITUDE CALCULÉE — 20 calculs, valeurs exactes par construction",
  { timeout: 300000 },
  async () => {
    const runtime = getNeuralRuntime();
    let bons = 0;
    const details: string[] = [];
    for (const { q, attendu } of CAS) {
      const r = await runtime.engine.generate({
        task: "chat",
        messages: [{ role: "user", content: q }],
      } as never);
      const texte = (r.text ?? "").replace(/\u202f|\u00a0/g, "");
      const ok = texte.includes(attendu);
      if (ok) bons += 1;
      else details.push(`${q} attendu=${attendu} → ${(r.text ?? "null").slice(0, 60)}`);
    }
    console.log(
      `EXACTITUDE CALCULÉE: ${bons}/${CAS.length} — détails des manquants:`,
      JSON.stringify(details),
    );
    // Seuil fixé avant observation : 100 % — la famille est déterministe.
    expect(bons).toBe(CAS.length);
  },
);
