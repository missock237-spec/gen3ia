import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * BANC CORPUS-COLLECTE — le corpus collecté à grande échelle est réellement
 * appris par le cerveau et rappelé en conversation.
 *
 * Mission 2026-12-22 : « récolte constante → entraîner gen3 » : ce banc
 * mesure le bout de la chaîne : documents (Wikipedia FR/EN, CC BY-SA)
 * → paires (convertisseur) → chargement gated (it.158) → cortex →
 * rappel réel par le moteur de langage.
 *
 * MESURES :
 *   · volume : paires chargées, caractères de connaissance, thèmes ;
 *   · rappel : 12 sondes tirées des paires — la réponse du moteur partage
 *     le contenu de la connaissance collectée (recouvrement lexical ≥ 3
 *     tokens informatifs = rappel réussi, honnête et non binaire).
 *
 * GATED : skip honnête si aucune paire collectée (CI sans données).
 * ISOLATION : le cerveau persistant est mis de côté puis restauré — le
 * banc ne contamine ni ne ralentit les autres bancs (le boot canonique
 * des tests reste sans collecte).
 */

import { existsSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";

import { chargerPairesCollecte } from "@/lib/neural/generation/chargeur-corpus-collecte";

const DOSSIER = path.join(process.cwd(), "var", "corpus", "collecte");
const CERVEAU = path.join(process.cwd(), "var", "neural", "brain-v1.json");
const CERVEAU_BAK = CERVEAU + ".banc-collecte";

const paires = existsSync(DOSSIER)
  ? chargerPairesCollecte(DOSSIER, 20_000)
  : [];

const conditionnelle = paires.length > 0 ? it : it.skip;

beforeAll(() => {
  rmSync(CERVEAU_BAK, { force: true });
  if (existsSync(CERVEAU) && statSync(CERVEAU).isFile()) renameSync(CERVEAU, CERVEAU_BAK);
});

afterAll(() => {
  rmSync(CERVEAU, { force: true });
  if (existsSync(CERVEAU_BAK)) renameSync(CERVEAU_BAK, CERVEAU);
});

const SANS_ACCENTS = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const STOP = new Set(["que", "sais", "tu", "sur", "qu", "est", "ce", "le", "la", "les", "de", "des", "du", "un", "une", "et", "a", "au", "aux", "dans", "pour", "qui", "what", "is", "the", "tell", "me", "about"]);
const tokens = (s: string): string[] =>
  [...new Set(SANS_ACCENTS(s).match(/[\p{L}]{4,}/gu) ?? [])].filter((t) => !STOP.has(t));

describe("banc corpus-collecte — grande échelle réellement apprise et rappelée", () => {
  it("volume mesuré : le corpus collecté est lisible et substantiel", () => {
    console.log("COLLECTE-VOLUME:", JSON.stringify({
      paires: paires.length,
      caracteres_connaissance: paires.reduce((n, p) => n + p.reponse.length, 0),
      themes: [...new Set(paires.map((p) => p.theme))].length,
    }));
    expect(paires.length).toBeGreaterThan(500);
    expect([...new Set(paires.map((p) => p.theme))].length).toBeGreaterThan(3);
  });

  conditionnelle(
    `rappel réel : 12 sondes sur ${paires.length} paire(s) apprise(s) au boot gated`,
    async () => {
      // Chaîne de production complète : le boot chargé avec la collecte
      // (env GEN3IA_CORPUS_COLLECTE=1, limite bornée pour le banc).
      process.env.GEN3IA_CORPUS_COLLECTE = "1";
      process.env.GEN3IA_CORPUS_COLLECTE_LIMITE = "2500";
      const { getNeuralRuntime } = await import("@/lib/neural/runtime");
      getNeuralRuntime();

      // sondes : 12 paires échantillonnées déterministement
      const pas = Math.max(1, Math.floor(paires.length / 12));
      const sondes = paires.filter((_, i) => i % pas === 0).slice(0, 12);
      expect(sondes.length).toBeGreaterThan(5);

      const { getNeuralRuntime: boot } = await import("@/lib/neural/runtime");
      const reponse = await boot().engine.generate({
        task: "chat",
        messages: [{ role: "user", content: sondes[0].motif }],
      });
      expect(reponse?.text?.length ?? 0).toBeGreaterThan(5);

      let rappels = 0;
      const details: { motif: string; rappel: boolean }[] = [];
      for (const sonde of sondes) {
        const r = await boot().engine.generate({
          task: "chat",
          messages: [{ role: "user", content: sonde.motif }],
        });
        const attendus = new Set(tokens(sonde.reponse));
        const obtenus = tokens(r?.text ?? "");
        const communs = [...attendus].filter((t) => obtenus.includes(t));
        const ok = communs.length >= 3;
        if (ok) rappels++;
        details.push({ motif: sonde.motif.slice(0, 40), rappel: ok });
      }
      const taux = rappels / sondes.length;
      console.log("COLLECTE-RAPPEL:", JSON.stringify({ sondes: sondes.length, rappels, taux, details }));
      // Garde honnête : le cerveau a APPRIS ces paires au boot — la majorité
      // doit être rappelée avec son contenu réel.
      expect(taux).toBeGreaterThanOrEqual(0.5);
    },
    600_000,
  );
});
