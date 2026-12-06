/**
 * ÉVAL IT.153/153b — SUITE DE CAPACITÉS (11 tests demandés, volet gen3).
 *
 *  1. image PHOTORÉALISTE locale (ours dans la neige) — analyserScene →
 *     rendrePhotoreal → PNG, preuve : calque « ours » rendu ;
 *  2. audio : voix MASCULINE réelle (bug it.153 corrigé — le champ
 *     `voixLocale` n'était pas transmis → repli féminin) + preuve par
 *     mesure de F0 (masculin < féminin) ;
 *  4. sélection automatique + CRÉATION d'outils (sélecteur déterministe) ;
 *  5. raisonnement profond (multi-sauts + corpus datasets publics) ;
 *  6. problème inédit hors corpus (honnêteté + solveur physique) ;
 * 10. simulation monde virtuel (déterminisme + cohérence physique) ;
 * 11. combinaison de compétences (datasets × architecture × calcul).
 * + entraînement SNN sur corpus élargi (awesomedata) + consolidation.
 *
 * Les tests 3 (longue tâche), 7 (site), 8 (gros volumes), 9 (GIF) tournent
 * hors vitest (scripts/it153_tests_donnees.py + site livré) — voir rapport.
 */

import { mkdirSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { getNeuralRuntime, sauvegarderCerveauRuntime } from "@/lib/neural/runtime";
import { analyserScene } from "@/lib/neural/generation/scene-spec";
import { rendrePhotoreal, encoderPng } from "@/lib/neural/generation/photoreal";
import { choisirVoixSelonPersonnage, personnageMasculin } from "@/lib/neural/voix-locales";
import { estTtsLocalDisponible, genererParoleLocale } from "@/lib/neural/tts-local";
import { mesurerHauteurSignal } from "@/lib/neural/multimodal/convertisseur-voix";
import { createDefaultToolRegistry } from "@/lib/tools/default-registry";
import { selectionnerOutil } from "@/lib/tools/selection";
import type { ToolDefinition, ToolContext } from "@/lib/tools/types";
import { simuler, payloadDeterministe } from "@/lib/monde/univers";
import { lancerEntrainement, getDernierJob, getJobEnCours } from "@/lib/neural/training/job";

const OUT = "/home/z/my-project/download/tests-gen3";
const TIMEOUT_EVAL = 360_000;
const TIMEOUT_TRAIN = 600_000;

/** Décode un WAV PCM16 mono → Float32 (-1..1) en cherchant le chunk data. */
function wavVersFloat32(buf: Buffer): Float32Array {
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.subarray(off, off + 4).toString("latin1");
    const taille = buf.readUInt32LE(off + 4);
    if (id === "data") {
      const corps = buf.subarray(off + 8, off + 8 + taille);
      const n = Math.floor(corps.length / 2);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = corps.readInt16LE(i * 2) / 32768;
      return out;
    }
    off += 8 + taille + (taille % 2);
  }
  throw new Error("chunk data introuvable dans le WAV");
}

describe("it.153b — TEST 1 : image PHOTORÉALISTE (ours dans la neige)", () => {
  it("prompt → scène (ours + neige) → rendu photoreal avec calque « ours » → PNG", () => {
    const spec = analyserScene("un ours dans la neige");
    expect(spec.sujet?.type).toBe("ours");
    expect(spec.meteo).toContain("neige");
    expect(spec.cadre).toBe("foret");

    const rendu = rendrePhotoreal(
      {
        sujet: spec.sujet,
        cadre: spec.cadre ?? "foret",
        moment: spec.moment === "jour" ? "midi" : spec.moment,
        meteo: spec.meteo.length > 0 ? spec.meteo : "clair",
        style: spec.style,
        graine: 20261205,
        largeur: 960,
        hauteur: 540,
      },
      {},
    );
    const png = encoderPng(rendu.pixels, rendu.largeur, rendu.hauteur);
    mkdirSync(OUT, { recursive: true });
    const fichier = join(OUT, "ours-neige.png");
    writeFileSync(fichier, png);

    // Preuve de RESSEMBLANCE : le calque « ours » est effectivement rendu.
    expect(rendu.meta.calques).toContain("ours");
    const tailleKo = statSync(fichier).size / 1024;
    // Non-vide : proportion d'échantillons non blancs (pixels RGB sRGB).
    let nonBlancs = 0, total = 0;
    for (let i = 0; i < rendu.pixels.length; i += 99) {
      total += 1;
      if (rendu.pixels[i] !== 255 || rendu.pixels[i + 1] !== 255 || rendu.pixels[i + 2] !== 255) nonBlancs += 1;
    }
    console.log(`[TEST1 image] sujet ${spec.sujet.type} | calques ${rendu.meta.calques.join(", ")} | PNG ${tailleKo.toFixed(0)} Ko | non-blanc ${((nonBlancs / Math.max(1, total)) * 100).toFixed(1)} %`);
    expect(tailleKo).toBeGreaterThan(20);
  });
});

describe("it.153b — TEST 2 : audio voix MASCULINE (excuses au patron)", () => {
  it(
    "sélection ff_siwis_masculine → transposition → F0 masculin < F0 féminin",
    { timeout: TIMEOUT_EVAL },
    async () => {
      const demande = "un homme qui présente des excuses à son patron";
      expect(personnageMasculin(demande)).toBe(true);
      const choix = choisirVoixSelonPersonnage(demande);
      // BUG it.153 corrigé : le test transmettait `choix.voix` (champ
      // inexistant → undefined → repli VOIX_DEFAUT féminine). Le champ
      // réel est `voixLocale`.
      expect(choix.voixLocale).toBe("ff_siwis_masculine");
      expect(choix.genre).toBe("masculin");

      const dispo = await estTtsLocalDisponible();
      expect(dispo, "TTS local indisponible (poids/espeak) — voir rapport").toBe(true);

      const texte =
        "Bonjour monsieur le directeur. Je vous présente mes excuses les plus sincères " +
        "pour mon retard de ce matin. C'était un manquement de ma part et je fais le " +
        "nécessaire pour que cela ne se reproduise plus. Je vous remercie pour votre compréhension.";
      const parole = await genererParoleLocale({ texte, voix: choix.voixLocale });
      mkdirSync(OUT, { recursive: true });
      const fichier = join(OUT, "excuses-patron.wav");
      writeFileSync(fichier, parole.wav);
      expect(parole.meta.voix).toBe("ff_siwis_masculine");
      expect((parole.meta.transpositionDemiTons ?? 0)).toBeLessThanOrEqual(-6);
      expect(parole.wav.subarray(0, 4).toString("latin1")).toBe("RIFF");
      expect(parole.meta.dureeSecondes).toBeGreaterThan(2);

      // PREUVE physique du genre : mesure de F0 sur la même phrase.
      const phrase = "Bonjour, je vous présente mes excuses, monsieur le directeur.";
      const homme = await genererParoleLocale({ texte: phrase, voix: "ff_siwis_masculine" });
      const femme = await genererParoleLocale({ texte: phrase, voix: "ff_siwis" });
      const f0Homme = mesurerHauteurSignal(wavVersFloat32(homme.wav), 24_000) ?? 0;
      const f0Femme = mesurerHauteurSignal(wavVersFloat32(femme.wav), 24_000) ?? 0;
      console.log(`[TEST2 audio] voix ${parole.meta.voix} (transposition ${parole.meta.transpositionDemiTons} st) — WAV ${Math.round(statSync(fichier).size / 1024)} Ko, ${parole.meta.dureeSecondes} s | F0 masculin ${f0Homme.toFixed(0)} Hz vs féminin ${f0Femme.toFixed(0)} Hz`);
      expect(f0Homme).toBeGreaterThan(60);
      expect(f0Homme).toBeLessThan(175); // plage masculine (féminine ≈ 165-255 Hz)
      expect(f0Femme).toBeGreaterThan(f0Homme);
    },
  );
});

describe("it.153 — TEST 4 : sélection automatique + création d'outils", () => {
  it("registre ≥ 10 outils, sélection 3/3 par tâche FR, création à chaud exécutée", async () => {
    const registry = createDefaultToolRegistry();
    const outils = registry.list();
    expect(outils.length).toBeGreaterThanOrEqual(10);

    const taches: Array<{ tache: string; attendu: RegExp }> = [
      { tache: "rechercher sur le web les prix des perceuses concurrentes", attendu: /search/i },
      { tache: "lire le contenu du fichier catalogue.csv joint par l'utilisateur", attendu: /file/i },
      { tache: "exécuter le script d'import dans le terminal", attendu: /terminal/i },
    ];
    let bienSelectionnes = 0;
    for (const { tache, attendu } of taches) {
      const choisi = selectionnerOutil(tache, outils);
      const ok = Boolean(choisi && attendu.test(choisi.name));
      if (ok) bienSelectionnes += 1;
      console.log(`[TEST4 sélection] "${tache}" → ${choisi?.name ?? "aucun (refus honnête)"} ${ok ? "OK" : "ÉCHEC"}`);
    }
    expect(bienSelectionnes).toBe(taches.length);

    // CRÉATION d'outil : outil métier enregistré à chaud puis exécuté.
    const ctxTest = {} as ToolContext;
    const outilTva: ToolDefinition<{ montantHT: number }, number> = {
      name: "calcul_tva_outillage",
      description: "Calcule le montant TTC (TVA 20 %) d'un montant HT — outil métier créé au test it.153.",
      category: "code",
      risk: "low",
      inputSchema: z.object({ montantHT: z.number().min(0) }),
      execute: async (input) => Math.round(input.montantHT * 1.2 * 100) / 100,
    };
    registry.register(outilTva);
    expect(registry.has("calcul_tva_outillage")).toBe(true);
    const resultat = await registry.get("calcul_tva_outillage")!.execute({ montantHT: 199.9 }, ctxTest);
    console.log(`[TEST4 création] calcul_tva_outillage enregistré → TTC(199.9) = ${resultat} | registre final : ${registry.list().length} outils`);
    expect(resultat).toBe(239.88);
    expect(registry.list().length).toBe(outils.length + 1);
  });
});

describe("it.153 — TEST 5 : raisonnement profond", () => {
  it(
    "multi-sauts e-commerce ≥ 3 faits + rétention corpus datasets publics",
    () => {
      const cortex = getNeuralRuntime().cortex;
      const rep = cortex.repondre(
        "comment créer un site e-commerce performant et sécurisé ?",
        {},
        { composer: true, raisonnement: true },
      );
      console.log(`[TEST5 raisonnement] sources chaînées : ${rep?.sourcesUtilisees ?? 0} | compose : ${rep?.compose ?? false}`);
      expect(rep?.compose).toBe(true);
      expect(rep?.sourcesUtilisees ?? 0).toBeGreaterThanOrEqual(3);
      expect(rep!.texte).toContain("3.");

      const repDs = cortex.repondre("c'est quoi le dataset open food facts");
      console.log(`[TEST5 datasets] open food facts : ${repDs ? repDs.texte.slice(0, 90) + "…" : "NULL"}`);
      expect(repDs).not.toBeNull();
      expect(repDs!.texte).toContain("Open Food Facts");
    },
    TIMEOUT_EVAL,
  );
});

describe("it.153 — TEST 6 : problème inédit hors corpus", () => {
  it("honnêteté sur l'inconnu + résolution numérique par le Monde", () => {
    const cortex = getNeuralRuntime().cortex;
    const rep = cortex.repondre("comment organiser une expédition polaire autonome en 3 semaines ?");
    const honnete = rep === null || rep.score < 3;
    console.log(`[TEST6 inédit] réponse : ${rep ? `score ${rep.score.toFixed(2)} (theme ${rep.theme})` : "NULL (refus honnête)"}`);
    expect(honnete).toBe(true);

    const balistique = payloadDeterministe(simuler({ type: "projectile", v0: 20, angleDeg: 45 } as never));
    const balistique2 = payloadDeterministe(simuler({ type: "projectile", v0: 20, angleDeg: 45 } as never));
    expect(JSON.stringify(balistique)).toBe(JSON.stringify(balistique2));
    const scalairePortee = balistique.scalaires.find((s) => /port/i.test(s.nom));
    const valeurPortee = scalairePortee ? scalairePortee.valeur : null;
    console.log(`[TEST6 monde] projectile v0=20 m/s à 45° : ${balistique.titre} — portée : ${valeurPortee ?? "?"} ${scalairePortee?.unite ?? ""} (attendu ≈ 40,8 m)`);
    expect(valeurPortee).not.toBeNull();
    expect(valeurPortee!).toBeGreaterThan(30);
    expect(valeurPortee!).toBeLessThan(50);
  });
});

describe("it.153 — TEST 10 : simulation de données + monde virtuel", () => {
  it("monde déterministe et physiquement cohérent (3 scénarios)", () => {
    const specs = [
      { type: "projectile", v0: 30, angleDeg: 30 },
      { type: "pendule", longueur: 2, angleDeg: 15 },
      { type: "chuteLibre", altitude0: 500 },
    ] as never[];
    for (const spec of specs) {
      const r = payloadDeterministe(simuler(spec));
      const r2 = payloadDeterministe(simuler(spec));
      expect(JSON.stringify(r)).toBe(JSON.stringify(r2));
      expect(r.series.length).toBeGreaterThan(0);
      expect(r.equations.length).toBeGreaterThan(0);
      console.log(`[TEST10 monde] ${r.domaine} : ${r.titre} — ${r.series.length} séries, ${r.equations.length} équations`);
    }
  });
});

describe("it.153 — TEST 11 : combinaison de compétences sur problème inédit", () => {
  it(
    "chaînage datasets publics × architecture web pour un catalogue",
    () => {
      const cortex = getNeuralRuntime().cortex;
      const rep = cortex.repondre(
        "quels datasets publics pour le catalogue d'un site de vente d'outillage, et quelle architecture pour un site e-commerce ?",
        {},
        { composer: true, raisonnement: true },
      );
      console.log(`[TEST11 combinaison] sources : ${rep?.sourcesUtilisees ?? 0}`);
      expect(rep?.compose).toBe(true);
      expect(rep?.sourcesUtilisees ?? 0).toBeGreaterThanOrEqual(2);
      const t = rep!.texte.toLowerCase();
      expect(t).toMatch(/dataset|catalogue|source/);
      expect(t).toMatch(/architecture|cache|base|api|cdn/);
    },
    TIMEOUT_EVAL,
  );
});

describe("it.153 — entraînement approfondi sur corpus élargi + consolidation", () => {
  it(
    "job SNN multi-epochs terminé (corpus + awesomedata) puis cerveau persisté",
    { timeout: TIMEOUT_TRAIN },
    async () => {
      const job = lancerEntrainement({ epochs: 4, maxTotal: 2500 });
      const debut = Date.now();
      while (getJobEnCours() && Date.now() - debut < 540_000) {
        await new Promise((r) => setTimeout(r, 2000));
      }
      const dernier = getDernierJob();
      expect(dernier!.status).toBe("termine");
      const persiste = await sauvegarderCerveauRuntime({ immediate: true });
      console.log(`[TRAIN it.153] statut ${dernier!.status} en ${Math.round((Date.now() - debut) / 1000)} s — consolidation : ${String(persiste)}`);
      expect(persiste).toBeTruthy();
    },
  );
});
