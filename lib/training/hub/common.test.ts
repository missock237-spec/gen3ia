import { describe, expect, it } from "vitest";

import { parseCsvLine, parseCsvPreview, csvPreviewToRows, selectFilesForImport, HUB_DATASET_FILE_RE, hubFileSchema, assertHubFileName, hubErrorStatus, HubError, HUB_PROVIDERS } from "./common";

/**
 * COLLECTE LOCALE — les utils de fichiers locaux (le réseau a été retiré
 * du projet) : parsers CSV, sélection plafonnée, validation, erreurs.
 */
describe("collecte locale — utils de fichiers locaux", () => {
  it("providers : la collecte locale est la seule source", () => {
    expect(HUB_PROVIDERS).toEqual(["local"]);
  });

  it("parseCsvLine : guillemets et délimiteurs gérés", () => {
    expect(parseCsvLine("a,b,c", ",")).toEqual(["a", "b", "c"]);
    expect(parseCsvLine('"a,x",b', ",")).toEqual(["a,x", "b"]);
    expect(parseCsvLine('"l""effet",z', ",")).toEqual(['l"effet', "z"]);
  });

  it("parseCsvPreview + csvPreviewToRows : en-têtes → objets", () => {
    const preview = parseCsvPreview("prompt,reponse\n\"bonjour\",\"salut\"\n\"mars\",\"planète\"", 10);
    expect(preview.headers).toEqual(["prompt", "reponse"]);
    const lignes = csvPreviewToRows(preview);
    expect(lignes).toHaveLength(2);
    expect(lignes[0].prompt).toBe("bonjour");
  });

  it("sélection plafonnée : formats filtrés, plafonds appliqués, raisons nommées", () => {
    const fichiers = [
      { name: "a.csv", sizeBytes: 100, downloadable: true },
      { name: "b.png", sizeBytes: 100, downloadable: true },
      { name: "c.jsonl", sizeBytes: 10_000, downloadable: true },
      { name: "d.csv", sizeBytes: 100, downloadable: true },
    ];
    const selection = selectFilesForImport(fichiers, { perFileBytes: 5_000, totalBytes: 10_200, maxFiles: 10 });
    expect(selection.selected.map((f) => f.name)).toEqual(["a.csv", "d.csv"]);
    expect(selection.skipped[0].reason).toContain("trop volumineux"); // c.jsonl dépasse perFileBytes
    const avecFiltre = selectFilesForImport(fichiers, { maxFileBytes: 5_000, maxTotalBytes: 20_000, maxFiles: 5 }, ["a.csv"]);
    expect(avecFiltre.selected.map((f) => f.name)).toEqual(["a.csv"]);
  });

  it("regex + schéma + erreurs : formats ingérables, nom sûr, statut réseau 410", () => {
    expect(HUB_DATASET_FILE_RE.test("corpus.csv.gz")).toBe(true);
    expect(HUB_DATASET_FILE_RE.test("image.png")).toBe(false);
    expect(hubFileSchema.safeParse({ name: "a.csv", sizeBytes: 5, downloadable: true }).success).toBe(true);
    expect(() => assertHubFileName("../traversal")).toThrow("invalide");
    expect(hubErrorStatus(new HubError("reseau_refuse", "hub retiré"))).toBe(410);
  });
});
