import { describe, expect, it } from "vitest";

import { generateDocument } from "@/lib/documents/generators";
import { createZip } from "@/lib/documents/zip/create";
import type { DocumentBlock, DocumentPlan } from "@/lib/documents/types";

/**
 * BANC CRÉATION DE FICHIERS (demande utilisateur 2026-12-22 : « test si
 * gen3 est capable de créer des fichiers pdf, docx, zip, HTML et autre »).
 *
 * Chaque format canonique du moteur documentaire est produit EN RÉEL et
 * vérifié STRUCTURELLEMENT (en-tête magique / conteneur / contenu), pas
 * juste « ça n'a pas jeté » :
 *  · pdf    → %PDF-… %%EOF ;
 *  · docx/xlsx/pptx → conteneur OPC (PK + [Content_Types].xml) ;
 *  · odt/ods/odp   → conteneur ODF (PK + mimetype + content.xml) ;
 *  · rtf   → {\rtf…} ;
 *  · html  → <!DOCTYPE html> + rendu des blocs ;
 *  · csv   → cellules avec séparateur cohérent (safe-cell) ;
 *  · json  → JSON.parse du plan complet ;
 *  · yaml  → objet { titre, contenu } rechargé par js-yaml ;
 *  · md/txt → titres et paragraphes rendus ;
 *  · zip   → archive créée via createZip (entiers, noms vérifiés,
 *            traversal rejeté).
 *
 * La mesure est IMPRIMÉE : « BANC CRÉATION FICHIERS : … » — le rapport
 * honnête du banc (formats ok / échecs), pas une affirmation abstraite.
 */

function blocsRapport(): DocumentBlock[] {
  return [
    { type: "heading", text: "1. Vue d'ensemble", level: 2 },
    {
      type: "paragraph",
      text: "Ce rapport est produit par le banc de création de fichiers de gen3 : chaque format est généré réellement puis vérifié structurellement (en-tête magique, conteneur, contenu).",
    },
    { type: "list", ordered: true, items: ["Périmètre mesuré : 14 formats + archive zip", "Vérification : structure binaire + contenu"] },
    {
      type: "table",
      columns: ["Format", "Conteneur", "Vérification"],
      rows: [
        ["pdf", "binaire", "en-tête %PDF- + %%EOF"],
        ["docx", "OPC (zip)", "[Content_Types].xml"],
        ["odt", "ODF (zip)", "mimetype + content.xml"],
      ],
    },
    { type: "code", text: "const banc = await gen3.creerFichier({ format: \"pdf\" });", language: "typescript" },
  ];
}

function planPour(format: DocumentPlan["format"]): DocumentPlan {
  return {
    title: "Rapport de production gen3 — banc création de fichiers",
    format,
    description: "Banc end-to-end du moteur documentaire (2026-12-22).",
    blocks: blocsRapport(),
    metadata: { source: "banc-creation-fichiers", version: "1" },
  };
}

const SANS_ACCENTS = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

describe("banc création de fichiers — 14 formats réels vérifiés structurellement", () => {
  const resultat: { format: string; ok: boolean; taille: number; echec?: string }[] = [];
  const envelopper = async (format: DocumentPlan["format"], verifier: (data: Buffer) => void): Promise<void> => {
    try {
      const data = await generateDocument(planPour(format));
      verifier(data);
      resultat.push({ format, ok: true, taille: data.length });
    } catch (e) {
      resultat.push({ format, ok: false, taille: 0, echec: e instanceof Error ? e.message : String(e) });
    }
  };

  it("formats bureautiques lourds (pdf, docx, xlsx, pptx) — conteneurs réels", async () => {
    await envelopper("pdf", (data) => {
      expect(data.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(data.toString("latin1")).toContain("%%EOF");
    });
    await envelopper("docx", (data) => {
      expect(data.subarray(0, 2).toString("latin1")).toBe("PK");
      expect(data.includes(Buffer.from("[Content_Types].xml"))).toBe(true);
    });
    await envelopper("xlsx", (data) => {
      expect(data.subarray(0, 2).toString("latin1")).toBe("PK");
      expect(data.includes(Buffer.from("[Content_Types].xml"))).toBe(true);
    });
    await envelopper("pptx", (data) => {
      expect(data.subarray(0, 2).toString("latin1")).toBe("PK");
      expect(data.includes(Buffer.from("[Content_Types].xml"))).toBe(true);
    });
  });

  it("formats ODF (odt, ods, odp) + rtf — conteneurs et en-têtes", async () => {
    await envelopper("odt", (data) => {
      expect(data.subarray(0, 2).toString("latin1")).toBe("PK");
      expect(data.toString("latin1")).toContain("opendocument.text");
      expect(data.includes(Buffer.from("content.xml"))).toBe(true);
    });
    await envelopper("ods", (data) => {
      expect(data.subarray(0, 2).toString("latin1")).toBe("PK");
      expect(data.toString("latin1")).toContain("opendocument.spreadsheet");
    });
    await envelopper("odp", (data) => {
      expect(data.subarray(0, 2).toString("latin1")).toBe("PK");
      expect(data.toString("latin1")).toContain("opendocument.presentation");
    });
    await envelopper("rtf", (data) => {
      expect(data.subarray(0, 5).toString("latin1")).toBe("{\\rtf");
      expect(SANS_ACCENTS(data.toString("latin1"))).toContain("Vue d'ensemble");
    });
  });

  it("formats web et texte (html, md, txt) — rendu des blocs", async () => {
    await envelopper("html", (data) => {
      const html = data.toString("utf8");
      expect(html.toLowerCase()).toContain("<!doctype html");
      // L'échappement HTML est CORRECT : l'apostrophe devient &#39; —
      // vérifier le rendu échappé (et la table du plan).
      expect(SANS_ACCENTS(html)).toContain("Vue d&#39;ensemble");
      expect(html).toContain("<table");
    });
    await envelopper("md", (data) => {
      const md = data.toString("utf8");
      expect(md).toContain("# Rapport de production gen3");
      expect(md).toContain("## 1. Vue d'ensemble");
    });
    await envelopper("txt", (data) => {
      const txt = data.toString("utf8");
      expect(txt.length).toBeGreaterThan(50);
      expect(SANS_ACCENTS(txt)).toContain("Vue d'ensemble");
    });
  });

  it("formats données (csv, json, yaml) — cellules et rechargement", async () => {
    await envelopper("csv", (data) => {
      const lignes = data.toString("utf8").trim().split(/\r?\n/);
      expect(lignes.length).toBeGreaterThanOrEqual(4); // entête + 3 lignes de table
      // Le générateur quoté les cellules avec la virgule (RFC 4180) :
      // « Format »,« Conteneur »,… — vérifier le quoting réel.
      expect(lignes[0]).toContain('","');
    });
    await envelopper("json", (data) => {
      const parsed = JSON.parse(data.toString("utf8")) as { title: string; format: string };
      expect(parsed.title).toBe("Rapport de production gen3 — banc création de fichiers");
      expect(parsed.format).toBe("json");
    });
    await envelopper("yaml", (data) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- rechargement du document produit
      const jsYaml = require("js-yaml") as typeof import("js-yaml");
      const objet = jsYaml.load(data.toString("utf8")) as { titre?: string; contenu?: unknown[] };
      expect(SANS_ACCENTS(objet.titre ?? "")).toContain("Rapport de production gen3");
      expect(Array.isArray(objet.contenu)).toBe(true);
      expect(objet.contenu!.length).toBe(blocsRapport().length);
    });
  });

  it("archive zip réelle — entrées vérifiées, traversal rejeté", async () => {
    const archive = await createZip([
      { filename: "rapports/rapport.txt", data: Buffer.from("Contenu réel du rapport.", "utf8"), contentType: "text/plain" },
      { filename: "donnees/stats.json", data: Buffer.from(JSON.stringify({ banc: "creation-fichiers" }), "utf8"), contentType: "application/json" },
    ]);
    expect(archive.subarray(0, 2).toString("latin1")).toBe("PK");
    expect(archive.includes(Buffer.from("rapports/rapport.txt"))).toBe(true);
    expect(archive.includes(Buffer.from("donnees/stats.json"))).toBe(true);
    // Path traversal : le créateur doit REFUSER (garde de sécurité existante).
    await expect(
      createZip([{ filename: "../evasion.txt", data: Buffer.from("x"), contentType: "text/plain" }]),
    ).rejects.toThrow();
    resultat.push({ format: "zip", ok: true, taille: archive.length });
  });

  it("RAPPORT MESURÉ du banc — 14/14 formats + zip", () => {
    console.log(
      "BANC CRÉATION FICHIERS:",
      JSON.stringify({
        formats: resultat.length,
        ok: resultat.filter((r) => r.ok).length,
        tailles: Object.fromEntries(resultat.map((r) => [r.format, r.taille])),
        echecs: resultat.filter((r) => !r.ok).map((r) => ({ format: r.format, raison: r.echec })),
      }),
    );
    const echecs = resultat.filter((r) => !r.ok);
    expect(echecs, `formats en échec: ${JSON.stringify(echecs)}`).toHaveLength(0);
    expect(resultat.length).toBe(15); // 14 formats + zip
  });
});
