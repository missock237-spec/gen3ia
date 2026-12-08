/**
 * DISTILLATION À L'ÉCHELLE — enseignant RÉEL via recherche web publique.
 *
 * Le circuit complet (entraînement seulement, jamais en production) :
 *  1. l'enseignant interroge le web public (z-ai web_search) — connaissance
 *     externe réelle, pas un corpus interne ;
 *  2. la gate anti-hallucination valide chaque réponse (fait extractable,
 *     répond à la question, confiance) — les rejets sont audités ;
 *  3. les paires validées sont INGÉRÉES dans le cortex (apprentissage) ;
 *  4. la ré-interrogation mesure l'effet : des questions que gen3 refusait
 *     (abstention honnête) deviennent répondables — amélioration réelle,
 *     mesurée, traçable.
 */
import { spawnSync } from "node:child_process";

import { expect, it } from "vitest";

import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { distiller, type Enseignant } from "@/lib/neural/cognition-etendue";
import { DOMAINES, paireDe } from "@/scripts/corpus-supervise";

const QUESTIONS = [
  "Qu'est-ce que la mécanique quantique ?",
  "Qu'est-ce que le Colisée ?",
  "Qu'est-ce que la photosynthèse ?",
  "Qu'est-ce que l'Everest ?",
  "Qu'est-ce que le Nil ?",
  "Qu'est-ce que la symphonie ?",
  "Qu'est-ce que la plaque tectonique ?",
  "Qu'est-ce que le Sahara ?",
  "Qu'est-ce que la vaccination ?",
  "Qu'est-ce que la gravité ?",
];

/** L'enseignant web : recherche publique, premier snippet informatif. */
const enseignantWeb: Enseignant = {
  nom: "web-public-recherche",
  repondre: async (question: string) => {
    const r = spawnSync("z-ai", ["function", "-n", "web_search", "-a", JSON.stringify({ query: question, num: 3 })], { encoding: "utf-8", timeout: 90000 });
    const m = r.stdout.match(/\[\s*\{[\s\S]*?\}\s*\]/);
    if (!m) throw new Error("recherche-indisponible");
    let snippets: string[] = [];
    try {
      const arr = JSON.parse(m[0]) as { snippet?: string }[];
      snippets = arr.map((x) => x.snippet ?? "").filter(Boolean);
    } catch {
      throw new Error("reponse-inparseable");
    }
    const utile = snippets.find((s) => /\best\b|est (?:le|la|l'|un|une)\b/i.test(s)) ?? snippets[0];
    if (!utile) throw new Error("aucun-snippet");
    return { texte: utile.replace(/\s*\.\.\..*$/, ".").trim(), confiance: 0.75 };
  },
};

it("DISTILLATION WEB À L'ÉCHELLE — 10 questions externes, gate, ingestion, effet mesuré", { timeout: 600000 }, async () => {
  const runtime = getNeuralRuntime();
  for (const d of DOMAINES) runtime.cortex.apprendre(d.entrees.map((e) => paireDe(e.motif, d.nom)), { personnalisees: false });

  // AVANT : gen3 refuse (hors corpus) — abstention honnête.
  const pairesAvant = () => runtime.cortex.pairesPourConstruction() as never;
  let avantRepondables = 0;
  for (const q of QUESTIONS) {
    const mot = /(?:la |le |l')([\wéèêàçûôî ]+)\s*\?/i.exec(q)?.[1]?.trim().toLowerCase() ?? "";
    const r = composerDepuisConstruction({ message: q, paires: pairesAvant() });
    if (r && r.texte.toLowerCase().includes(mot.split(" ")[0])) avantRepondables++;
  }

  // La distillation : enseignant web → gate → paires validées + rejets audités.
  const result = await distiller(enseignantWeb, QUESTIONS);
  console.log("DISTILLATION WEB:", JSON.stringify({ valides: result.valides.length, rejets: result.rejets }, null, 0));
  expect(result.valides.length).toBeGreaterThanOrEqual(6);

  // INGESTION : les paires distillées deviennent du savoir gen3 (traçable).
  runtime.cortex.apprendre(
    result.valides.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: "distille-web-public" })),
    { personnalisees: true },
  );

  // APRÈS : les mêmes questions sont répondables avec le fait distillé.
  let apresRepondables = 0;
  const details: string[] = [];
  for (const q of QUESTIONS) {
    const mot = /(?:la |le |l')([\wéèêàçûôî ]+)\s*\?/i.exec(q)?.[1]?.trim().toLowerCase() ?? "";
    const cle = mot.split(" ")[0];
    const r = composerDepuisConstruction({ message: q, paires: pairesAvant() });
    const ok = !!r && r.texte.toLowerCase().includes(cle);
    if (ok) apresRepondables++;
    details.push(`${ok ? "OK " : "KO "} ${cle}: "${r?.texte.slice(0, 40) ?? "null"}"`);
  }
  console.log("EFFET DISTILLATION:", JSON.stringify({ avantRepondables, apresRepondables, details }, null, 0));
  expect(apresRepondables).toBeGreaterThan(avantRepondables);
  expect(apresRepondables).toBeGreaterThanOrEqual(5);
});
