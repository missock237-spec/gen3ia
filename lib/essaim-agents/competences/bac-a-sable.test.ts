/* ------------------------------------------------------------------ */
/* TESTS BAC À SABLE ESSAIM (session 13 — remédiation H1) : le bypass    */
/* de l'audit (notation crochet → Function → process) doit être refusé   */
/* AVANT toute compilation.                                              */
/* ------------------------------------------------------------------ */
import { describe, expect, it } from "vitest";

import { validerCode } from "./bac-a-sable";

describe("bac-à-sable essaim — denylist durcie (H1)", () => {
  it("LE BYPASS DE L'AUDIT est refusé : [\"constructor\"][\"constructor\"]", () => {
    const bypass = `({})["constructor"]["constructor"]("return process")().env`;
    const verdict = validerCode(bypass);
    expect(verdict.ok).toBe(false);
    expect(verdict.motifs).toContain("échappement de portée (crochet)");
  });

  it("chaîne complète d'échappement (crochet + process) : refusée", () => {
    const bypassComplet = `const F = ({})["constructor"]["constructor"]; F("return process.env")()`;
    const verdict = validerCode(bypassComplet);
    expect(verdict.ok).toBe(false);
    expect(verdict.motifs).toContain("échappement de portée (crochet)");
    expect(verdict.motifs).toContain("processus");
  });

  it("Function( direct et Reflect sont refusés", () => {
    expect(validerCode('Function("return process")()').ok).toBe(false);
    expect(validerCode('Reflect.get({}, "constructor")').ok).toBe(false);
  });

  it("__proto__ et prototype en notation crochet sont refusés", () => {
    expect(validerCode('const o = {}; o["__proto__"];').ok).toBe(false);
    expect(validerCode('class A {} ; A["prototype"].x = 1;').ok).toBe(false);
  });

  it("le code de compétence LÉGITIME reste accepté (rétrocompatibilité)", () => {
    const legitime = `
      function transformer(entree) {
        const liste = Array.isArray(entree.items) ? entree.items : [];
        const somme = liste.reduce((acc, item) => acc + Number(item.valeur || 0), 0);
        return { somme, compteur: liste.length };
      }
      emettre(transformer(donnees));
    `;
    // NB : `donnees`/`emettre` sont injectés par le bac à sable — le filtre
    // statique ne juge que les motifs d'escalade.
    const verdict = validerCode(legitime);
    expect(verdict.ok).toBe(true);
    expect(verdict.motifs).toEqual([]);
  });
});
