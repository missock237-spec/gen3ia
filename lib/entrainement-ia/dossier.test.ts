import { beforeEach, describe, expect, it, vi } from "vitest";

/* STORE MÉMOIRE (mock honnête : lecture après écriture réelle). */
const stock = new Map<string, unknown>();

vi.mock("@/lib/storage/user-data-store", () => ({
  writeJson: async (key: string, value: unknown) => {
    stock.set(key, JSON.parse(JSON.stringify(value)));
  },
  readJsonIfExists: async <T>(key: string) => (stock.has(key) ? (stock.get(key) as T) : null),
  readJson: async <T>(key: string) => {
    if (!stock.has(key)) throw new Error(`absent : ${key}`);
    return stock.get(key) as T;
  },
  listJson: async <T>(prefix: string) =>
    [...stock.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v as T),
  userKey: (uid: string, ...segments: string[]) => `users/${uid}/${segments.join("/")}`,
  userDir: (uid: string, ...segments: string[]) => `users/${uid}/${segments.join("/")}`,
  newUlid: () => `ULID${(stock.size + 1).toString().padStart(6, "0")}`,
}));

import {
  enregistrerMesure,
  fusionMesure,
  fusionVerdict,
  listDossiersIA,
  lireDossier,
  ouvrirDossier,
  trouverParEmpreinte,
} from "./dossier";
import { empreinteIA } from "./moteur-ia";

const CODE_A = `function repondre(q){ return "A"; } function apprendre(p){ return p.length; }`;
const CODE_B = CODE_A.replace('"A"', '"B"');

beforeEach(() => {
  stock.clear();
});

describe("ouvrirDossier — historique durable par empreinte", () => {
  it("crée un dossier NEUF (palier 0) pour une IA inconnue", async () => {
    const { dossier, reprise } = await ouvrirDossier("u1", {
      nom: "Mon IA",
      codeSource: CODE_A,
      mode: "code-source",
      entrainementExterne: false,
      palierMesureInitial: 0,
    });
    expect(reprise).toBe(false);
    expect(dossier.empreinte).toBe(empreinteIA(CODE_A));
    expect(dossier.palierDepart).toBe(0);
    expect(dossier.statut).toBe("nouveau");
    expect(dossier.etapeActuelle).toBe("injection");
    expect(dossier.mesures).toEqual([]);
  });

  it("REPREND le dossier existant pour la même IA (jamais de zéro)", async () => {
    const premier = await ouvrirDossier("u1", { nom: "Mon IA", codeSource: CODE_A, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    // La première IA a progressé : palier 4, supervision en cours.
    const entraine = await enregistrerMesure("u1", premier.dossier.id, (d) => ({
      ...d,
      palierCourant: 4 as typeof d.palierCourant,
      statut: "en-cours" as const,
      etapeActuelle: "examen" as const,
    }));
    expect(entraine.palierCourant).toBe(4);

    // La MÊME IA (même code) revient — gen3 la reconnaît.
    const deuxieme = await ouvrirDossier("u1", { nom: "Mon IA (renvoyée)", codeSource: CODE_A, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    expect(deuxieme.reprise).toBe(true);
    expect(deuxieme.dossier.id).toBe(premier.dossier.id);
    expect(deuxieme.dossier.palierCourant).toBe(4); // repris au palier archivé
    expect(deuxieme.dossier.palierDepart).toBe(0);
    expect(deuxieme.dossier.nom).toBe("Mon IA (renvoyée)");
  });

  it("une IA DIFFÉRENTE (code différent) obtient son propre dossier", async () => {
    await ouvrirDossier("u1", { nom: "IA A", codeSource: CODE_A, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    const autre = await ouvrirDossier("u1", { nom: "IA B", codeSource: CODE_B, mode: "code-source", entrainementExterne: false, palierMesureInitial: 2 });
    expect(autre.reprise).toBe(false);
    expect(autre.dossier.palierDepart).toBe(2); // niveau initial mesuré (entraînée ailleurs)
    expect((await listDossiersIA("u1")).length).toBe(2);
  });

  it("isole les utilisateurs (u2 ne voit pas les dossiers de u1)", async () => {
    await ouvrirDossier("u1", { nom: "Mon IA", codeSource: CODE_A, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    expect((await listDossiersIA("u2")).length).toBe(0);
    expect(await trouverParEmpreinte("u2", empreinteIA(CODE_A))).toBeNull();
    expect(await trouverParEmpreinte("u1", empreinteIA(CODE_A))).not.toBeNull();
  });
});

describe("mesures et verdict — l'historique s'accumule honnêtement", () => {
  it("cumule les paires injectées et supervisées (mesures réelles)", async () => {
    const { dossier } = await ouvrirDossier("u1", { nom: "IA", codeSource: CODE_A, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    await enregistrerMesure("u1", dossier.id, (d) => fusionMesure(d, { etape: "injection", date: "t1", pairesInjectees: 100, sources: ["socle"] }, "en-cours", "supervision"));
    const maj = await enregistrerMesure("u1", dossier.id, (d) => fusionMesure(d, { etape: "supervision", date: "t2", pairesSupervisees: 40, restitutionAvant: 0.1, restitutionApres: 0.8 }, "en-cours", "examen"));
    expect(maj.totalPairesInjectees).toBe(100);
    expect(maj.totalPairesSupervisees).toBe(40);
    expect(maj.mesures.length).toBe(2);
  });

  it("archiver le verdict « arreter » termine le dossier avec palier final", async () => {
    const { dossier } = await ouvrirDossier("u1", { nom: "IA", codeSource: CODE_A, mode: "code-source", entrainementExterne: false, palierMesureInitial: 0 });
    await enregistrerMesure("u1", dossier.id, (d) => ({ ...d, statut: "attente-verdict" as const, palierCourant: 6 as typeof d.palierCourant }));
    const maj = await enregistrerMesure("u1", dossier.id, (d) => fusionVerdict(d, { decision: "arreter", date: "t", palierApres: 6 }, "termine", "verdict"));
    expect(maj.statut).toBe("termine");
    expect(maj.palierCourant).toBe(6);
    expect(maj.verdicts[0].decision).toBe("arreter");
    const relu = await lireDossier("u1", dossier.id);
    expect(relu?.statut).toBe("termine");
  });
});
