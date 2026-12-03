import { describe, expect, it } from "vitest";

/**
 * GARDE VOIX ADAPTATIVE — registre contextuel + transcription segmentée.
 *
 * Contrats :
 *  - détection FR/EN pondérée (mieux que la détection naïve mots-cluses) ;
 *  - un personnage garde la MÊME voix sur toute la vidéo (stabilité hash) ;
 *  - la voix s'adapte au thème sans configuration utilisateur ;
 *  - la transcription segmentée couvre toute la durée (estimation honnête).
 */

import {
  detecterLangueAvance,
  personnageVersVoix,
  REGISTRE_VOIX,
  segmentsTranscription,
  selectionnerVoixAdaptative,
  transcriptionVersTexte,
} from "./voix-adaptative";

describe("detecterLangueAvance", () => {
  it("reconnaît le français (mots + diacritiques)", () => {
    const d = detecterLangueAvance("Bonjour, je suis votre assistante. Générez une vidéo très détaillée pour mon projet.");
    expect(d.langue).toBe("fr");
    expect(d.confiance).toBeGreaterThanOrEqual(0.7);
    expect(d.scoreFr).toBeGreaterThan(d.scoreEn);
  });

  it("reconnaît l'anglais", () => {
    const d = detecterLangueAvance("Hello world, please generate a very detailed video for my project with your voice.");
    expect(d.langue).toBe("en");
    expect(d.scoreEn).toBeGreaterThan(d.scoreFr);
  });

  it("reste honnête en cas d'ambiguïté (confiance basse)", () => {
    const d = detecterLangueAvance("1234");
    expect(d.confiance).toBeLessThanOrEqual(0.5);
  });
});

describe("personnageVersVoix — stabilité par personnage", () => {
  it("le même personnage → toujours la même voix (cohérence inter-scènes)", () => {
    const a = personnageVersVoix("Dr. Camara", "fr");
    const b = personnageVersVoix("dr. camara", "fr");
    expect(a.voixEdge).toBe(b.voixEdge);
    expect(a.hauteur).toBe(b.hauteur);
    expect(a.vitesse).toBe(b.vitesse);
  });

  it("des personnages différents peuvent différer (rotation stable)", () => {
    const voix = new Set<string>();
    for (let i = 0; i < 12; i++) voix.add(personnageVersVoix(`personnage-${i}`, "fr").voixEdge);
    // Pas une exigence stricte de diversité totale, mais au moins 2 voix distinctes.
    expect(voix.size).toBeGreaterThanOrEqual(2);
  });

  it("le ton biaisé reste déterministe (mentor → grave)", () => {
    const a = personnageVersVoix("Professeur Diallo", "fr", "sérieux");
    const b = personnageVersVoix("Professeur Diallo", "fr", "sérieux");
    expect(a.voixEdge).toBe(b.voixEdge);
    expect(a.voixEdge).toBe(REGISTRE_VOIX.fr.documentaire_grave.voixEdge);
  });
});

describe("selectionnerVoixAdaptative — adaptation au contexte", () => {
  it("thème technique → voix énergique, sans configuration", () => {
    const s = selectionnerVoixAdaptative({ texte: "Voici comment fonctionne l'API du logiciel, étape par étape", theme: "développement" });
    expect(s.style).toBe("technique_energetique");
    expect(s.demandeVoix.langue).toBe("fr");
    expect(s.meta.raison.length).toBeGreaterThan(5);
  });

  it("personnage prioritaire sur le thème (voix par rôle)", () => {
    const s = selectionnerVoixAdaptative({
      texte: "Bienvenue dans cette présentation d'entreprise",
      theme: "entreprise",
      personnage: "Narratrice Awa",
    });
    expect(s.meta.personnage).toBe("Narratrice Awa");
    expect(s.demandeVoix.voixEdge).toBe(personnageVersVoix("Narratrice Awa", "fr").voixEdge);
  });

  it("la demande produite est compatible genererVoix (voix-kokoro)", () => {
    const s = selectionnerVoixAdaptative({ texte: "This is an English narration about science" });
    expect(Object.keys(s.demandeVoix).sort()).toEqual(["langue", "texte", "voixEdge", "voixKokoro"]);
    expect(REGISTRE_VOIX.en[s.style]).toBeDefined();
  });
});

describe("segmentsTranscription — transcription datée honnête", () => {
  it("couvre toute la durée par phrases", () => {
    const texte = "Première phrase du documentaire. Voici une deuxième phrase plus longue, avec des détails. Fin.";
    const segs = segmentsTranscription(texte, 12);
    expect(segs.length).toBe(3);
    expect(segs[0]!.debut).toBe(0);
    expect(segs[segs.length - 1]!.fin).toBe(12);
    // Segments contigus et ordonnés.
    for (let i = 1; i < segs.length; i++) {
      expect(segs[i]!.debut).toBeCloseTo(segs[i - 1]!.fin, 2);
    }
    expect(segs.map((s) => s.texte).join(" ")).toContain("Fin.");
  });

  it("texte vide → un segment unique honnête", () => {
    const segs = segmentsTranscription("", 5);
    expect(segs.length).toBe(1);
    expect(segs[0]!.fin).toBe(5);
  });

  it("format transcription exportable avec étiquette d'estimation", () => {
    const t = transcriptionVersTexte(segmentsTranscription("Une phrase ici. Une autre là.", 6));
    expect(t).toContain("estimation");
    expect(t).toContain("[0.00s → ");
  });
});
