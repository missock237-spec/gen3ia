/**
 * GARDE-FOUS DU PLAN GÉANTS — encodés en tests CI (l'interdiction vérifiée
 * par le build, pas par une consigne) :
 *
 *  1. AUCUN appel réseau dans les modules de production des modalités
 *     (feedback/, compression/, texte/) — OmniFlow est exclu : son fetch
 *     n'a lieu QUE vers TRAINING_WORKER_URL configuré (worker interne).
 *  2. training/ (racine) n'est JAMAIS importé par lib/ (distillation hors
 *     ligne, jamais déployée).
 *  3. Les poids distillés publiés ont un manifeste avec seed et checksum.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { expect, it } from "vitest";

const RACINE = process.cwd();

function grepSynchrone(args: string[]): string {
  try {
    return execFileSync("grep", args, { encoding: "utf-8" });
  } catch (e) {
    const err = e as { status?: number };
    if (err.status === 1) return ""; // aucune correspondance
    throw e;
  }
}

it("garde-fou 1 : aucun appel réseau dans les modules de production du plan", () => {
  const dossiers = ["lib/neural/feedback", "lib/neural/compression", "lib/neural/texte"];
  for (const d of dossiers) {
    if (!existsSync(d)) continue;
    const hits = grepSynchrone(["-rEn", "fetch\\(|axios|https?://|XMLHttpRequest|WebSocket", d, "--include=*.ts"]);
    const sansTests = hits.split("\n").filter((l) => l && !l.includes(".test.ts"));
    expect(sansTests, `réseau trouvé dans ${d}: ${sansTests.join("; ")}`).toEqual([]);
  }
});

it("garde-fou 2 : training/ (racine, scripts de distillation) jamais importé par lib/", () => {
  // Résolution RÉELLE des chemins : une import est une violation seulement si
  // le fichier résolu se trouve sous <racine>/training/ — les modules internes
  // lib/neural/training/* sont légitimes.
  const hits = grepSynchrone(["-rEn", "from [\"'][^\"']*training", "lib", "--include=*.ts"]).trim().split("\n").filter(Boolean);
  const violations: string[] = [];
  for (const ligne of hits) {
    const m = /^([^:]+):\d+:.*from ["']([^"']+)["']/.exec(ligne);
    if (!m) continue;
    const [, fichier, spec] = m;
    const resolu = spec.startsWith("@/")
      ? resolve(RACINE, spec.slice(2))
      : resolve(dirname(resolve(RACINE, fichier)), spec);
    if (resolu.startsWith(`${RACINE}/training`) || spec.startsWith("training/")) {
      violations.push(`${fichier} → ${spec}`);
    }
  }
  expect(violations, `lib importe le répertoire racine training/: ${violations.join("; ")}`).toEqual([]);
});

it("garde-fou 3 : les poids distillés publiés sont journalisés (seed + checksum)", () => {
  const manifeste = "models/distilled/texte/manifest.json";
  expect(existsSync(manifeste)).toBe(true);
  const m = JSON.parse(readFileSync(manifeste, "utf-8")) as { runs: { seed: number | null; sha256?: string; professeur: string; reproductible: boolean }[] };
  expect(m.runs.length).toBeGreaterThanOrEqual(1);
  for (const run of m.runs) {
    expect(run.seed).not.toBeNull(); // reproductibilité
    expect(run.reproductible).toBe(true);
    expect(run.sha256).toMatch(/^[0-9a-f]{64}$/); // intégrité des poids
    expect(run.professeur).not.toBe("non-declare"); // le professeur est DÉCLARÉ
  }
  // Le professeur doit être honnête : les géants ne sont pas disponibles hors ligne ici.
  const professeurs = m.runs.map((r) => r.professeur);
  for (const p of professeurs) expect(p).not.toMatch(/gpt|veo|suno|gemini/i);
});
