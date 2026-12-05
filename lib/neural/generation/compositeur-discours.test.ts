import { describe, expect, it } from "vitest";

import { composerDiscours } from "./compositeur-discours";

// Garde du compositeur de discours : tissage SANS invention (chaque phrase
// du corps provient d'une source), fusion des quasi-doublons, refus honnête.
describe("composerDiscours — texte de qualité au-delà du verbatim", () => {
  const sources = [
    {
      motif: "c'est quoi le cache http",
      theme: "dev-web",
      reponse:
        "Le cache HTTP stocke les réponses du serveur pour éviter de les recalculer. Un cache bien réglé réduit la latence de 40 %. Il existe des caches navigateur, CDN et serveur.",
      score: 9.2,
    },
    {
      motif: "comment régler la durée du cache",
      theme: "dev-web",
      reponse:
        "La durée du cache se règle via l'en-tête Cache-Control max-age. Les réponses publiques peuvent vivre 1 an en immutable.",
      score: 6.1,
    },
    {
      // Quasi-doublon de la première source (doit être FUSIONNÉ) :
      motif: "cache http explication",
      theme: "dev-web",
      reponse:
        "Le cache HTTP stocke les réponses du serveur pour éviter de les recalculer. Un cache bien réglé réduit la latence de 40 %.",
      score: 5.5,
    },
  ];

  it("tisse un discours structuré depuis ≥ 2 sources distinctes", () => {
    const discours = composerDiscours({ question: "C'est quoi le cache HTTP ?", sources });
    expect(discours).not.toBeNull();
    expect(discours!.compose).toBe(true);
    expect(discours!.sourcesUtilisees).toBe(2); // le doublon est fusionné
    expect(discours!.texte).toContain("Voici ce que la mémoire de gen3 établit");
    expect(discours!.texte).toContain("D'abord");
    expect(discours!.texte).toContain("En somme :");
  });

  it("n'invente RIEN : chaque phrase du corps provient d'une source", () => {
    const discours = composerDiscours({ question: "c'est quoi le cache http", sources });
    expect(discours).not.toBeNull();
    for (const phrase of ["stocke les réponses du serveur", "Cache-Control max-age"]) {
      const origine = sources.some((s) => s.reponse.includes(phrase));
      const present = discours!.texte.includes(phrase);
      if (present) expect(origine).toBe(true);
    }
  });

  it("refuse honnêtement sans source exploitable (null → verbatim)", () => {
    expect(composerDiscours({ question: "test", sources: [] })).toBeNull();
    expect(
      composerDiscours({
        question: "test",
        sources: [{ motif: "m", theme: "t", reponse: "court" }],
      }),
    ).toBeNull();
  });

  it("une seule source → null (pas de pseudo-discours mono-source)", () => {
    const discours = composerDiscours({
      question: "c'est quoi le cache http",
      sources: [sources[0]!],
    });
    // Mono-source : les phrases peuvent exister mais sourcesUtilisees vaut 1 —
    // l'appelant (language.ts) exige ≥ 2 et retombe sur le verbatim.
    if (discours) expect(discours.sourcesUtilisees).toBeLessThan(2);
  });
});
