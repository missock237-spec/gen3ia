import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  PERSONNALITE_GEN3_DEFAUT,
  PersonnaliteOverrideSchema,
  extrairePersonnaliteDonnees,
  fusionnerPersonnalite,
  lirePersonnaliteUtilisateur,
  sectionPersonnalite,
} from "./personnalite";

/**
 * PERSONNALITÉ DE GEN3 — défaut + personnalisation par utilisateur.
 * La personnalité par défaut est un caractère COMPLET (honnêteté, pragmatisme,
 * clarté, énergie calme) ; l'override utilisateur est PARTIEL (fusion) et le
 * rendu DÉTERMINISTE (même personnalité → même directive). La lecture
 * Firestore est fail-soft : une panne ou des données corrompues ne cassent
 * JAMAIS la conversation — retour au défaut.
 */

const docGet = vi.fn();
const docSet = vi.fn();

vi.mock("@/lib/firebase/admin", () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({
        get: docGet,
        set: docSet,
      })),
    })),
  },
}));

describe("fusionnerPersonnalite — défaut + override partiel", () => {
  it("renvoie la personnalité par défaut complète sans override", () => {
    const p = fusionnerPersonnalite(null);
    expect(p).toEqual(PERSONNALITE_GEN3_DEFAUT);
    expect(p.nomAssistant).toBe("Gen3");
    expect(p.ton).toBe("equilibre");
    expect(p.emoji).toBe(true);
  });

  it("ne remplace que les champs choisis — le défaut comble le reste", () => {
    const p = fusionnerPersonnalite({ ton: "concis", nomAssistant: "Aria" });
    expect(p.nomAssistant).toBe("Aria");
    expect(p.ton).toBe("concis");
    expect(p.longueur).toBe("equilibre"); // inchangé
    expect(p.emoji).toBe(true); // inchangé
  });

  it("ignore un surnom trop court et borne les instructions à 2000 caractères", () => {
    const tropCourt = fusionnerPersonnalite({ surnomUtilisateur: "  a " });
    expect(tropCourt.surnomUtilisateur).toBeUndefined();
    const longues = fusionnerPersonnalite({ instructionsPersonnalisees: "x".repeat(2500) });
    expect(longues.instructionsPersonnalisees).toHaveLength(2000);
  });
});

describe("PersonnaliteOverrideSchema — validation stricte", () => {
  it("accepte un override partiel valide", () => {
    const parse = PersonnaliteOverrideSchema.safeParse({ ton: "chaleureux", emoji: false });
    expect(parse.success).toBe(true);
  });

  it("rejette une clé inconnue (schéma strict)", () => {
    const parse = PersonnaliteOverrideSchema.safeParse({ ton: "concis", capacitesIllimitees: true });
    expect(parse.success).toBe(false);
  });

  it("rejette un ton hors catalogue et un nom trop long", () => {
    expect(PersonnaliteOverrideSchema.safeParse({ ton: "dictatorial" }).success).toBe(false);
    expect(PersonnaliteOverrideSchema.safeParse({ nomAssistant: "n".repeat(41) }).success).toBe(false);
  });
});

describe("extrairePersonnaliteDonnées — mapping Firestore sûr", () => {
  it("donne le défaut sur un document sans champ personnalite", () => {
    expect(extrairePersonnaliteDonnees(undefined)).toEqual(PERSONNALITE_GEN3_DEFAUT);
    expect(extrairePersonnaliteDonnees({ adsEnabled: false })).toEqual(PERSONNALITE_GEN3_DEFAUT);
  });

  it("fusionne un override partiel valide avec le défaut", () => {
    const p = extrairePersonnaliteDonnees({ personnalite: { ton: "professionnel", surnomUtilisateur: "Capitaine" } });
    expect(p.ton).toBe("professionnel");
    expect(p.surnomUtilisateur).toBe("Capitaine");
    expect(p.nomAssistant).toBe("Gen3");
  });

  it("restitue le défaut sur des données corrompues (jamais d'erreur)", () => {
    expect(extrairePersonnaliteDonnees({ personnalite: "j'étais une chaîne" })).toEqual(PERSONNALITE_GEN3_DEFAUT);
    expect(extrairePersonnaliteDonnees({ personnalite: { ton: "valeur-inventée" } })).toEqual(PERSONNALITE_GEN3_DEFAUT);
  });
});

describe("lirePersonnaliteUtilisateur — lecture réelle fail-soft", () => {
  beforeEach(() => {
    docGet.mockReset();
    docSet.mockReset();
  });

  it("lit le document utilisateur et fusionne son override", async () => {
    docGet.mockResolvedValueOnce({ data: () => ({ personnalite: { nomAssistant: "Nova", longueur: "tres-concis" } }) });
    const p = await lirePersonnaliteUtilisateur("user-1");
    expect(p.nomAssistant).toBe("Nova");
    expect(p.longueur).toBe("tres-concis");
    expect(p.ton).toBe("equilibre");
  });

  it("restitue la personnalité par défaut si Firestore échoue (conversation jamais cassée)", async () => {
    docGet.mockRejectedValueOnce(new Error("Firestore indisponible"));
    const p = await lirePersonnaliteUtilisateur("user-2");
    expect(p).toEqual(PERSONNALITE_GEN3_DEFAUT);
  });
});

describe("sectionPersonnalite — rendu déterministe en directive système", () => {
  it("incarne le caractère par défaut avec le contrat d'identité préservé", () => {
    const s = sectionPersonnalite(PERSONNALITE_GEN3_DEFAUT);
    expect(s).toContain("Tu es « Gen3 »");
    expect(s).toContain("assistant de conversation Gen3ia");
    expect(s).toContain("moteur neuronal Gen3");
    expect(s).toContain("HONNÊTETÉ ABSOLUE");
    expect(s).toContain("tu ne prétends jamais tenir des capacités que tu n'as pas");
    expect(s).toContain("TON « équilibré »");
    expect(s).toContain("émojis");
  });

  it("rend l'override utilisateur : nom, ton, longueur, surnom, émojis désactivés", () => {
    const s = sectionPersonnalite(fusionnerPersonnalite({ nomAssistant: "Aria", ton: "humoristique", longueur: "tres-concis", emoji: false, surnomUtilisateur: "Capitaine" }));
    expect(s).toContain("Tu es « Aria »");
    expect(s).toContain("TON « humoristique »");
    expect(s).toContain("l'exactitude");
    expect(s).toContain("LONGUEUR « très concis »");
    expect(s).toContain("« Capitaine »");
    expect(s).toContain("JAMAIS d'émojis");
    expect(s).not.toContain("TON « équilibré »");
  });

  it("réinjecte les instructions personnelles avec leur garde-fou", () => {
    const s = sectionPersonnalite(fusionnerPersonnalite({ instructionsPersonnalisees: "Commence toujours par un résumé en une phrase." }));
    expect(s).toContain("INSTRUCTIONS PERSONNELLES");
    expect(s).toContain("Commence toujours par un résumé en une phrase.");
    expect(s).toContain("ni annuler l'honnêteté");
  });

  it("déterministe : deux rendus de la même personnalité sont identiques", () => {
    const p = fusionnerPersonnalite({ ton: "enthousiaste" });
    expect(sectionPersonnalite(p)).toBe(sectionPersonnalite(p));
  });

  it("avec un agent dédié : charte primaire annoncée + identité de service sans nom personnalisé", () => {
    const s = sectionPersonnalite(fusionnerPersonnalite({ nomAssistant: "Aria", ton: "concis" }), { agentActif: true });
    expect(s).toContain("charte prime sur le ton");
    expect(s).toContain("assistant de conversation Gen3ia");
    expect(s).not.toContain("Tu es « Aria »"); // l'agent porte l'identité visible
    expect(s).toContain("TON « concis »"); // mais la personnalisation de ton reste annoncée
  });
});
