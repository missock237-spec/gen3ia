/* ------------------------------------------------------------------ */
/* TESTS EXÉCUTEUR SANDBOX — session 13, remédiation C1 (audit du       */
/* 20/12/2026) : le script enfant N'EST PAS l'environnement du serveur. */
/* Chaque exécution doit prouver l'ABSENCE des secrets du père.         */
/* ------------------------------------------------------------------ */
import { describe, expect, it } from "vitest";

import { ExecuteurSandbox } from "./executeur-sandbox";

/** Variable hostile posée dans le process de TEST : si l'enfant la voit,
 *  c'est que {...process.env} fuite encore (le bug C1). */
const SECRET_HOSTILE = "GEN3IA_AUDIT_SECRET_C1_FAUX_TOKEN";
const SECRET_BENIGNE = "GEN3IA_AUDIT_SECRET_C1_BENIGNE";

describe("executeur-sandbox — isolement d'environnement (C1)", () => {
  it("l'enfant ne voit AUCUN secret du process père (allow-list stricte)", async () => {
    process.env[SECRET_HOSTILE] = "fuite-interdite";
    process.env[SECRET_BENIGNE] = "aussi-interdite";
    try {
      const sandbox = new ExecuteurSandbox({ timeoutMs: 20_000 });
      const resultat = await sandbox.executer(`
        emettre({
          hostileVu: process.env[${JSON.stringify(SECRET_HOSTILE)}] !== undefined,
          benigneVu: process.env[${JSON.stringify(SECRET_BENIGNE)}] !== undefined,
          nbVariables: Object.keys(process.env).length,
        });
      `);
      expect(resultat.ok).toBe(true);
      const observation = resultat.resultat as { hostileVu: boolean; benigneVu: boolean; nbVariables: number };
      expect(observation.hostileVu).toBe(false);
      expect(observation.benigneVu).toBe(false);
      // Allow-list bornée : l'environnement de l'enfant est PETIT (< 40 vars),
      // alors que {...process.env} d'un serveur en porterait des dizaines de secrets.
      expect(observation.nbVariables).toBeLessThan(40);
    } finally {
      delete process.env[SECRET_HOSTILE];
      delete process.env[SECRET_BENIGNE];
    }
  });

  it("l'exécution reste fonctionnelle après durcissement (rétrocompatibilité)", async () => {
    const sandbox = new ExecuteurSandbox({ timeoutMs: 20_000 });
    const resultat = await sandbox.executer("emettre({ somme: 2 + 3 });");
    expect(resultat.ok).toBe(true);
    expect(resultat.resultat).toEqual({ somme: 5 });
  });
});
