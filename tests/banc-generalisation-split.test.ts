/**
 * BANC GÉNÉRALISATION SPLIT v2 SANS FUITE (P0-1) — tourne sous vitest
 * (le moteur exige l'alias server-only) : 3 graines × 2 répétitions,
 * constructeur nourri UNIQUEMENT des paires réellement apprises, jeu TEST
 * jamais transmis avant sa phase d'enseignement. Les seuils sont fixés
 * AVANT l'observation (commentaire du protocole) — jamais ajustés après.
 */
import { expect, it } from "vitest";
import { writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";

import { protocoleGeneralisation } from "../experiences/banc-generalisation-split";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

it(
  "BANC GÉNÉRALISATION v2 — sans fuite, 5 mesures, 6 runs",
  { timeout: 900000 },
  async () => {
    const sortie = await protocoleGeneralisation();
    const r = sortie.resultats as Record<string, string>;
    console.log("M1:", r.M1_exactitudeSemantique_validation);
    console.log("M2:", r.M2_generalisationReformulations_test);
    console.log("M3:", r.M3_transfertInterDomaines);
    console.log("M4a:", r.M4a_problemeIneditMultiSaut, "| M4b:", r.M4b_nonInventionCibleInconnue);
    console.log("M5:", r.M5_refusInconnues_avantExposition);
    console.log("VERDICT:", sortie.verdict);

    // ARCHIVAGE de la preuve :
    const dossier = join(process.cwd(), "var", "banc-generalisation-split");
    mkdirSync(dossier, { recursive: true });
    const fichier = join(dossier, `banc-${Date.now()}.json`);
    writeFileSync(fichier, JSON.stringify(sortie, null, 2));
    copyFileSync(fichier, `${destinationPreuves()}/banc-generalisation-split.json`);

    // Les seuils viennent du protocole (fixés avant observation) :
    expect(sortie.verdict).toContain("VALIDÉE");
  },
);
