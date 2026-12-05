import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GARDE-FOU « 100 % LOCAL » (audit 2026-12-05) — verrouille le retrait
 * DÉFINITIF du moteur média externe « professeur » :
 *  (a) professeur-media.ts ne contient AUCUN appel réseau ni URL externe
 *      (vérification sur le CODE — commentaires d'audit historiques retirés) ;
 *  (b) professeurImage/professeurVoix/professeurVideo (et voixEspace)
 *      JETTENT MoteurExterneRetire ;
 *  (c) media-service.ts est câblé sur les moteurs LOCAUX
 *      (rendrePhotoreal, genererParoleLocale, genererFilmCinematographique) ;
 *  (d) les poids TTS VENDUS existent (public/models/kokoro) ;
 *  (e) tts-local.ts ne contient aucun appel réseau ;
 *  (f) durcirPromptImage reste PUR et garde le sujet intact.
 *
 * Technique : readFileSync + import.meta.dirname (aucun import du module à
 * l'exception du test fonctionnel (f), qui passe par l'alias @/).
 */

const RACINE = import.meta.dirname; // lib/neural

/** Lit un fichier du module neural. */
function lire(cheminRelatif: string): string {
  return readFileSync(join(RACINE, cheminRelatif), "utf8");
}

/** Retire les commentaires (blocs + lignes) : on ne juge que le CODE. */
function codeSansCommentaires(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

describe("GARDE 100 % local — stub professeur-media", () => {
  const brut = lire("professeur-media.ts");
  const code = codeSansCommentaires(brut);

  it("(a) le stub ne contient AUCUN appel réseau ni URL externe", () => {
    for (const motif of ["fetch(", "hf.space", "huggingface", "api.", "http"]) {
      expect(code.includes(motif), `motif interdit dans le code : ${motif}`).toBe(false);
    }
  });

  it("(b) professeurImage/Voix/Video/VoixEspace jettent MoteurExterneRetire", () => {
    for (const fonction of ["professeurImage", "professeurVideo", "professeurVoix", "professeurVoixEspace"]) {
      const motif = new RegExp(
        `export async function ${fonction}\(\): Promise<ŒuvreProfesseur> \{\s*throw new MoteurExterneRetire\("${fonction}"\)`,
      );
      expect(brut, `${fonction} doit jeter MoteurExterneRetire`).toMatch(motif);
    }
  });
});

describe("GARDE 100 % local — media-service câblé sur les moteurs locaux", () => {
  const service = lire("media-service.ts");

  it("(c) contient les trois moteurs LOCAUX", () => {
    expect(service).toContain("rendrePhotoreal");
    expect(service).toContain("genererParoleLocale");
    expect(service).toContain("genererFilmCinematographique");
  });

  it("(c-bis) ne construit aucune URL de service externe", () => {
    const codeService = codeSansCommentaires(service);
    for (const motif of ["hf.space", "huggingface", "api.openai", "elevenlabs"]) {
      expect(codeService.includes(motif), `motif interdit : ${motif}`).toBe(false);
    }
  });
});

describe("GARDE 100 % local — poids TTS vendus", () => {
  it("(d) Kokoro (modèle + voix ff_siwis) est présent dans public/models/kokoro", () => {
    const racinePublic = join(RACINE, "..", "..", "public", "models", "kokoro");
    expect(existsSync(join(racinePublic, "onnx", "model_quantized.onnx"))).toBe(true);
    expect(existsSync(join(racinePublic, "voices", "ff_siwis.bin"))).toBe(true);
  });
});

describe("GARDE 100 % local — tts-local sans réseau", () => {
  it("(e) tts-local.ts ne contient aucun fetch(", () => {
    const codeTts = codeSansCommentaires(lire("tts-local.ts"));
    expect(codeTts.includes("fetch(")).toBe(false);
  });
});

describe("GARDE 100 % local — durcirPromptImage (pur, sujet intact)", () => {
  it("(f) enrichit le prompt SANS altérer le sujet demandé", async () => {
    const { durcirPromptImage } = await import("@/lib/neural/professeur-media");
    const sujet = "une femme au marché de Provence";
    const durci = durcirPromptImage(sujet);
    expect(durci).toContain(sujet);
    expect(durci).toContain("photographier");
    // Idempotent : le noyau déjà présent n'est PAS dupliqué.
    const reDurci = durcirPromptImage(durci);
    expect(reDurci).toContain(sujet);
    expect(reDurci.match(/photographier/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});
