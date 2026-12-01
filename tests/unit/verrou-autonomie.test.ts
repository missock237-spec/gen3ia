import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * VERROU STRUCTUREL — GEN3IA FONCTIONNE SANS AUCUN SERVICE EXTERNE.
 *
 * La couche Hugging Face / Kaggle (génération d'images de repli + collecte
 * de données d'entraînement) a été SUPPRIMÉE du projet. Ce test balaie le
 * code source et INTERDIT toute réintroduction d'URL ou de client réseau
 * vers un service d'IA externe dans le chemin de génération/entraînement.
 *
 * Ports : dépendances npm autorisées (frameworks) — ce verrou cible les
 * SERVICES DISTANTS, pas les bibliothèques installées localement.
 */

const RACINES = ["lib", "app", "components", "scripts"];
const EXTENSIONS = new Set([".ts", ".tsx"]);
/** Fichiers de test du verrou lui-même et fixtures documentées. */
const EXCLUSIONS = [/\.test\.tsx?$/, /verrou-autonomie/];

/** Motifs interdits : tout appel réseau vers un service d'IA externe. */
const MOTIFS_INTERDITS: Array<{ motif: RegExp; raison: string }> = [
  { motif: /huggingface\.co/i, raison: "URL Hugging Face" },
  { motif: /api-inference\.huggingface/i, raison: "API inference Hugging Face" },
  { motif: /@huggingface\/transformers/i, raison: "client transformers HF (téléchargement de poids distants)" },
  { motif: /KAGGLE_API_TOKEN|kaggle\.com/i, raison: "client Kaggle" },
  { motif: /REPO_MEDIA_GEN3IA/i, raison: "dépôt de poids distant historique" },
  { motif: /from_pretrained\(\s*[`'"]https?:/i, raison: "chargement de modèle depuis URL distante" },
  { motif: /https?:\/\/api\.openai\.com/i, raison: "API OpenAI" },
  { motif: /https?:\/\/api\.anthropic\.com/i, raison: "API Anthropic" },
  { motif: /https?:\/\/generativelanguage\.googleapis\.com/i, raison: "API Gemini" },
];

function* fichiersTs(dir: string): Generator<string> {
  for (const entree of readdirSync(dir)) {
    const chemin = join(dir, entree);
    const stat = statSync(chemin);
    if (stat.isDirectory()) {
      if (entree === "node_modules" || entree === ".next" || entree === "__tests__") continue;
      yield* fichiersTs(chemin);
    } else if (EXTENSIONS.has(entree.slice(entree.lastIndexOf(".")))) {
      if (EXCLUSIONS.some((exclusion) => exclusion.test(entree))) continue;
      yield chemin;
    }
  }
}

describe("VERROU AUTONOMIE — gen3ia sans aucun service externe", () => {
  it("aucune URL ni client réseau vers un service d'IA externe dans le code", () => {
    const violations: string[] = [];
    for (const racine of RACINES) {
      let racineExiste = true;
      try { statSync(racine); } catch { racineExiste = false; }
      if (!racineExiste) continue;
      for (const chemin of fichiersTs(racine)) {
        const contenu = readFileSync(chemin, "utf8");
        for (const { motif, raison } of MOTIFS_INTERDITS) {
          if (motif.test(contenu)) {
            // Les mentions DOCUMENTAIRES du retrait sont tolérées (lignes
            // qui expliquent la suppression) — seuls les usages actifs
            // (URLs construites, clients importés, fetch) sont interdits.
            const lignesActives = contenu
              .split("\n")
              .map((ligne, index) => ({ ligne, index }))
              .filter(({ ligne }) => motif.test(ligne))
              .filter(({ ligne }) => !/retir[ée]|supprim[ée]|removed|interdit|plus jamais|sans aucun service|passive|historique/i.test(ligne));
            if (lignesActives.length > 0) {
              violations.push(`${chemin} : ${raison} (ligne(s) ${lignesActives.map((l) => l.index + 1).join(", ")})`);
            }
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("les routes hub réseau ont été retirées (plus de search/inspect distants)", () => {
    let routeRechercheExiste = false;
    try {
      statSync(join("app", "api", "training", "hub", "search"));
      routeRechercheExiste = true;
    } catch { /* retirée */ }
    expect(routeRechercheExiste).toBe(false);
  });

  it("la source de collecte unique est « local » (types + client)", () => {
    const types = readFileSync(join("lib", "entrainement-auto", "types.ts"), "utf8");
    expect(types).toContain('export type HubSource = "local"');
    const collecte = readFileSync(join("lib", "entrainement-auto", "collecte-locale.ts"), "utf8");
    expect(collecte).toContain("clientCollecteLocale");
    expect(collecte).not.toMatch(/fetch\(/);
  });
});
