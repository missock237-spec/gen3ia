import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { creerGenerateur, generateurDepuisHex, graineDepuisHex, mulberry32 } from "../prng";
import { CATALOGUE_ATTRIBUTS, niveauDecale, niveauOppose } from "../attributs";
import { genererScene, position, MOMENTS_LPN } from "../moteur-scene";
import { chiffrerRegle, dechiffrerRegle, genererCodeSecours, validerRegle, vecteurCanonique, verifierCodeSecours } from "../regle";
import { regleInversee, selectionAvecRotation, selectionnerObjets, ROTATION_PERIODE, type RegleCognitive } from "../selection";
import { appliquerIssue, creerDefi, estVerrouille, finaliserEnrolement, TTL_DEFI_MS, verifierReponse, type CompteCognitif } from "../defi";
import { StoreConnexionCognitive } from "../store";
import { emettreSession } from "../session";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "conn-cog-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function regleTest(): RegleCognitive {
  return {
    principal: { attribut: "vitesse", sens: "min" },
    secondaire: { attribut: "forme", sens: "max" },
    gestuel: { type: "appui_long", objet: "premier", dureeMs: 700 },
  };
}

function compteTest(id = "cog-test1234"): CompteCognitif {
  const { compte } = finaliserEnrolement({ id, etiquete: "test", regle: regleTest(), dureesAppuiMs: [690, 710, 700, 720], positionLeurre: "apres_premier" });
  return compte;
}

/* --------------------------- PRNG déterministe --------------------------- */
describe("PRNG Mulberry32 — reproductibilité isomorphe", () => {
  it("même graine → même séquence bit-à-bit", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 50 }, () => a());
    const seqB = Array.from({ length: 50 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it("graines différentes → séquences divergentes", () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    expect(Array.from({ length: 10 }, () => a())).not.toEqual(Array.from({ length: 10 }, () => b()));
  });

  it("graine hex → uint32 déterministe ; sous-flux dérivés indépendants", () => {
    const hex = "a3f19bc2d4e5f60718293a4b5c6d7e8f";
    expect(graineDepuisHex(hex)).toBe(graineDepuisHex(hex));
    const gen = generateurDepuisHex(hex);
    const fluxVitesse = gen.derive("attr:vitesse");
    const fluxForme = gen.derive("attr:forme");
    expect(fluxVitesse.flottant()).not.toBe(fluxForme.flottant());
  });

  it("generateur typé : entier borné, choix, probabilité", () => {
    const gen = creerGenerateur(7);
    for (let i = 0; i < 100; i++) {
      const n = gen.entier(0, 6);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(6);
    }
    expect(["a", "b"]).toContain(gen.choix(["a", "b"]));
  });
});

/* --------------------------- Attributs --------------------------- */
describe("catalogue d'attributs orthogonaux", () => {
  it("10 attributs avec niveaux discrets", () => {
    expect(Object.keys(CATALOGUE_ATTRIBUTS)).toHaveLength(10);
    for (const niveaux of Object.values(CATALOGUE_ATTRIBUTS)) {
      expect(niveaux.length).toBeGreaterThanOrEqual(3);
      expect(new Set(niveaux).size).toBe(niveaux.length);
    }
  });

  it("opposé et décalage de niveau (règle à état / rotation)", () => {
    expect(niveauOppose("taille", "petit")).toBe("grand");
    expect(niveauOppose("taille", "grand")).toBe("petit");
    expect(niveauDecale("taille", "moyen", 1)).toBe("grand");
    expect(niveauDecale("taille", "grand", 1)).toBe("grand"); // borné
  });
});

/* --------------------------- Scène déterministe --------------------------- */
describe("moteur de scène — déterminisme + solvabilité", () => {
  it("même seed + état → scène identique (serveur = client)", () => {
    const etat = { modeAdversaire: "convergence" as const, lpnActif: false, rotationActive: false };
    const s1 = genererScene("ab12cd34ef56ab12cd34ef56ab12cd34", etat, { solvable: () => true });
    const s2 = genererScene("ab12cd34ef56ab12cd34ef56ab12cd34", etat, { solvable: () => true });
    expect(JSON.stringify(s1.objets)).toEqual(JSON.stringify(s2.objets));
  });

  it("seed différent → scène différente", () => {
    const etat = { modeAdversaire: "dissociation" as const, lpnActif: false, rotationActive: false };
    const s1 = genererScene("11111111111111111111111111111111", etat, { solvable: () => true });
    const s2 = genererScene("22222222222222222222222222222222", etat, { solvable: () => true });
    expect(JSON.stringify(s1.objets)).not.toEqual(JSON.stringify(s2.objets));
  });

  it("position déterministe et dans [0,1] ; signal LPN = 2 flashs", () => {
    const etat = { modeAdversaire: "convergence" as const, lpnActif: true, rotationActive: false };
    const scene = genererScene("cd34ef56ab12cd34ef56ab12cd34ab12", etat, { solvable: () => true });
    expect(scene.signalLpn?.momentsS).toEqual([...MOMENTS_LPN]);
    for (const objet of scene.objets) {
      for (const t of [0, 0.5, 1.7, 3.3]) {
        const p = position(objet, t);
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(1);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(1);
        expect(position(objet, t)).toEqual(position(objet, t)); // pure
      }
    }
  });

  it("scène insolvable après ambiguïtés persistantes → erreur honnête", () => {
    expect(() => genererScene("ef56ab12cd34ef56ab12cd34ab12cd34", { modeAdversaire: "convergence", lpnActif: false, rotationActive: false }, { solvable: () => false })).toThrow("insolvable");
  });
});

/* --------------------------- Règle : 3 briques --------------------------- */
describe("règle cognitive — validation, canon, chiffrement", () => {
  it("vecteur canonique au format ATTR_… + geste", () => {
    expect(vecteurCanonique(regleTest())).toBe("ATTR_SPEED_MIN -> ATTR_SHAPE_ANGULAR_MAX + HOLD_FIRST_700MS");
  });

  it("validation : attributs interdits, durées hors bornes rejetées", () => {
    expect(() => validerRegle({ principal: { attribut: "texture", sens: "min" }, secondaire: { attribut: "forme", sens: "max" }, gestuel: { type: "appui_long", objet: "premier", dureeMs: 700 } })).toThrow("principal interdit");
    expect(() => validerRegle({ principal: { attribut: "vitesse", sens: "min" }, secondaire: { attribut: "forme", sens: "max" }, gestuel: { type: "appui_long", objet: "premier", dureeMs: 50 } })).toThrow("150-1500");
    expect(validerRegle(regleTest()).gestuel.dureeMs).toBe(700);
  });

  it("chiffrement AES-GCM : aller-retour + échec sur compte différent", () => {
    const chiffree = chiffrerRegle(regleTest(), "cog-abc");
    expect(JSON.stringify(chiffree)).not.toContain("vitesse"); // jamais en clair
    expect(dechiffrerRegle(chiffree, "cog-abc").principal.attribut).toBe("vitesse");
    expect(() => dechiffrerRegle(chiffree, "cog-autre")).toThrow(); // AAD lie au compte
  });

  it("inversion d'état : min↔max sur les deux critères", () => {
    const inv = regleInversee(regleTest());
    expect(inv.principal.sens).toBe("max");
    expect(inv.secondaire.sens).toBe("min");
    expect(inv.gestuel).toEqual(regleTest().gestuel); // le geste ne bouge pas
  });

  it("code de secours : génération + vérification + rejet", () => {
    const { code, hash } = genererCodeSecours();
    expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(verifierCodeSecours(code, hash)).toBe(true);
    expect(verifierCodeSecours("AAAAA-AAAAA-AAAAA-AAAAA", hash)).toBe(false);
    expect(hash).not.toContain(code); // jamais en clair
  });
});

/* --------------------------- Sélection + rotation --------------------------- */
describe("sélection miroir + rotation périodique", () => {
  it("sélection unique sur une scène solvable", () => {
    const etat = { modeAdversaire: "convergence" as const, lpnActif: false, rotationActive: false };
    const scene = genererScene("12341234123412341234123412341234", etat, {
      solvable: (objets) => selectionnerObjets(objets, regleTest()) !== null,
    });
    const sel = selectionnerObjets(scene.objets, regleTest());
    expect(sel).not.toBeNull();
    expect(sel?.premier).not.toBe(sel?.second);
  });

  it(`rotation : à C=${ROTATION_PERIODE} la cible se décale d'un cran`, () => {
    const etat = { modeAdversaire: "convergence" as const, lpnActif: false, rotationActive: true };
    const scene = genererScene("56785678567856785678567856785678", etat, {
      solvable: (objets) => selectionnerObjets(objets, regleTest()) !== null,
    });
    const base = selectionnerObjets(scene.objets, regleTest());
    const avecRotation = selectionAvecRotation(scene.objets, regleTest(), ROTATION_PERIODE, { sansVariante: true });
    expect(base).not.toBeNull();
    expect(avecRotation).not.toBeNull();
    // La cible rotatée est DIFFÉRENTE de la cible naturelle (décalage d'un cran).
    const cible = scene.objets.find((o) => o.id === base!.premier)!;
    const cibleRot = scene.objets.find((o) => o.id === avecRotation!.premier)!;
    const niveaux = CATALOGUE_ATTRIBUTS.vitesse;
    expect(niveaux.indexOf(cibleRot.attributs.vitesse as never)).not.toBe(niveaux.indexOf(cible.attributs.vitesse as never));
    // Hors rotation (C=7, sans variante) : cible naturelle inchangée.
    expect(selectionAvecRotation(scene.objets, regleTest(), 7, { sansVariante: true })).toEqual(base);
  });
});

/* --------------------------- Défi : protocole complet --------------------------- */
describe("défi — TTL, anti-rejeu, LPN, cinématique, lockout", () => {
  /** Défi SANS signal LPN (les tests à 2 clics réels). */
  function defiPourCompte(compte: CompteCognitif) {
    let defi = creerDefi(compte, 1);
    for (let i = 0; i < 60 && defi.etatScene.lpnActif; i++) defi = creerDefi(compte, 1);
    expect(defi.etatScene.lpnActif).toBe(false);
    return defi;
  }

  it("succès complet : résolution miroir → séquence + appui calibré → C++", () => {
    const compte = compteTest();
    const defi = defiPourCompte(compte);
    const clics = [
      { objetId: defi.attendus.premier, x: 0.5, y: 0.5, tMs: 1200, dureeAppuiMs: 705 },
      { objetId: defi.attendus.second, x: 0.3, y: 0.6, tMs: 2200, dureeAppuiMs: 120 },
    ];
    const res = verifierReponse(defi, compte, clics, false);
    expect(res.succes).toBe(true);
    expect(res.details.cNouveau).toBe(1);
    const issue = appliquerIssue(compte, res);
    expect(issue.compteurC).toBe(1);
    expect(issue.echecsConsecutifs).toBe(0);
  });

  it("mauvaise séquence → échec nommé", () => {
    const compte = compteTest();
    const defi = defiPourCompte(compte);
    const faux = (defi.attendus.premier + 1) % 7;
    const clics = [
      { objetId: faux, x: 0.5, y: 0.5, tMs: 1200, dureeAppuiMs: 705 },
      { objetId: defi.attendus.second, x: 0.3, y: 0.6, tMs: 2200, dureeAppuiMs: 120 },
    ];
    const res = verifierReponse(defi, compte, clics, false);
    expect(res.succes).toBe(false);
    expect(res.raisons.some((r) => r.includes("séquence"))).toBe(true);
  });

  it("graine déjà utilisée → anti-rejeu ; TTL dépassé → expiration", () => {
    const compte = compteTest();
    const defi = defiPourCompte(compte);
    const clics = [
      { objetId: defi.attendus.premier, x: 0.5, y: 0.5, tMs: 1200, dureeAppuiMs: 705 },
      { objetId: defi.attendus.second, x: 0.3, y: 0.6, tMs: 2200, dureeAppuiMs: 120 },
    ];
    expect(verifierReponse(defi, compte, clics, true).succes).toBe(false);
    const defiVieux = { ...defi, creeLe: Date.now() - TTL_DEFI_MS - 1 };
    expect(verifierReponse(defiVieux, compte, clics, false).raisons[0]).toContain("expiré");
  });

  it("signal LPN actif : le clic leurre est ignoré à sa position convenue", () => {
    const compte = compteTest();
    let defi = creerDefi(compte, 1);
    // Force un défi avec LPN actif (bernoullien 1/3 — jusqu'à 40 essais).
    for (let i = 0; i < 40 && !defi.etatScene.lpnActif; i++) {
      defi = creerDefi(compte, 1);
    }
    expect(defi.etatScene.lpnActif).toBe(true);
    // C=0 → position du leurre = C mod 3 = 0 → TÊTE de séquence.
    const clics = [
      { objetId: (defi.attendus.second + 2) % 7, x: 0.1, y: 0.1, tMs: 700, dureeAppuiMs: 90 }, // LEURRE
      { objetId: defi.attendus.premier, x: 0.5, y: 0.5, tMs: 1200, dureeAppuiMs: 705 },
      { objetId: defi.attendus.second, x: 0.3, y: 0.6, tMs: 2400, dureeAppuiMs: 120 },
    ];
    const res = verifierReponse(defi, compte, clics, false);
    expect(res.succes).toBe(true);
    expect(res.details.leurreDetecte).toBe(true);
  });

  it("appui long hors fenêtre calibrée → échec cinématique", () => {
    const compte = compteTest(); // médiane 705, écart ~10 → fenêtre ~[685, 740]
    const defi = defiPourCompte(compte);
    const clics = [
      { objetId: defi.attendus.premier, x: 0.5, y: 0.5, tMs: 1200, dureeAppuiMs: 220 },
      { objetId: defi.attendus.second, x: 0.3, y: 0.6, tMs: 2200, dureeAppuiMs: 120 },
    ];
    const res = verifierReponse(defi, compte, clics, false);
    expect(res.succes).toBe(false);
    expect(res.raisons.some((r) => r.includes("appui long"))).toBe(true);
  });

  it("3 échecs consécutifs → verrouillage exponentiel", () => {
    const compte = compteTest();
    const defi = defiPourCompte(compte);
    const clicsFaux = [
      { objetId: (defi.attendus.premier + 1) % 7, x: 0.5, y: 0.5, tMs: 1200, dureeAppuiMs: 705 },
      { objetId: defi.attendus.second, x: 0.3, y: 0.6, tMs: 2200, dureeAppuiMs: 120 },
    ];
    let etat = { ...compte };
    let dernier;
    for (let i = 1; i <= 3; i++) {
      dernier = appliquerIssue(etat, verifierReponse(defi, etat, clicsFaux, false));
      etat = { ...compte, echecsConsecutifs: dernier.echecsConsecutifs, verrouilleJusqua: dernier.verrouilleJusqua };
    }
    expect(dernier!.verrouille).toBe(true);
    expect(dernier!.verrouilleJusqua).toBeGreaterThan(Date.now());
    expect(estVerrouille(etat)).toBe(true);
    // Succès impossible tant que verrouillé (délai exponentiel = 2 min).
    expect(estVerrouille(etat, Date.now() + 60_000)).toBe(true);
    expect(estVerrouille(etat, Date.now() + 10 * 60_000)).toBe(false); // délai expiré
  });

  it("règle à état cyclique : C mod 4 = 1 → règle INVERSÉE appliquée au défi", () => {
    const compte = compteTest();
    compte.compteurC = 1; // C mod 4 = 1 → variante INVERSÉE
    const defi = creerDefi(compte, 2);
    expect(defi.regleEffective.principal.sens).toBe("max"); // inversé
    // La validation suit la règle inversée : les attendus du défi sont
    // les MEILLEURS objets au sens max, pas min.
    const selDirect = selectionnerObjets(defi.scene.objets, regleTest());
    expect(defi.attendus.premier).not.toBe(selDirect?.premier ?? -1);
  });
});

/* --------------------------- Enrôlement --------------------------- */
describe("enrôlement — calibration + flux complet", () => {
  it("tolérance calibrée sur les appuis réels (médiane ± écart borné)", () => {
    const { compte } = finaliserEnrolement({ id: "cog-cal", etiquete: "cal", regle: regleTest(), dureesAppuiMs: [500, 520, 510, 530, 505], positionLeurre: "apres_premier" });
    expect(compte.tolerance.appuiMedianMs).toBe(510);
    expect(compte.tolerance.ecart).toBeGreaterThanOrEqual(90); // borne basse
    expect(() => finaliserEnrolement({ id: "cog-x", etiquete: "x", regle: regleTest(), dureesAppuiMs: [700], positionLeurre: "apres_premier" })).toThrow("au moins 3");
  });

  it("flux bout-en-bout : enrôlement → défi → validation → session émise", async () => {
    const store = new StoreConnexionCognitive(join(dir, "comptes.json"), join(dir, "defis.json"), join(dir, "enrolements.json"));
    const { compte } = finaliserEnrolement({ id: "cog-flux123", etiquete: "flux", regle: regleTest(), dureesAppuiMs: [700, 710, 690], positionLeurre: "apres_premier" });
    await store.enregistrerCompte(compte);

    const relue = await store.compteParId("cog-flux123");
    expect(relue).not.toBeNull();
    let defi = creerDefi(relue!, 1);
    for (let i = 0; i < 40 && defi.etatScene.lpnActif; i++) defi = creerDefi(relue!, 1);
    expect(defi.etatScene.lpnActif).toBe(false);
    await store.enregistrerDefi(defi);
    await store.purgerExpirees();

    // Consommation UNIQUE de la graine.
    const consomme1 = await store.consommerDefi(defi.seed);
    expect(consomme1).not.toBeNull();
    const consomme2 = await store.consommerDefi(defi.seed);
    expect(consomme2).toBeNull();

    const res = verifierReponse(consomme1!, relue!, [
      { objetId: defi.attendus.premier, x: 0.5, y: 0.5, tMs: 1200, dureeAppuiMs: 700 },
      { objetId: defi.attendus.second, x: 0.3, y: 0.6, tMs: 2200, dureeAppuiMs: 120 },
    ], false);
    expect(res.succes).toBe(true);
    await store.enregistrerCompte({ ...relue!, compteurC: 1 });

    // Session émise : cookie signé + jeton cognitif.
    const session = emettreSession({ ...relue!, compteurC: 1 });
    expect(session.cookieHeader).toContain("gen3ia_session=");
    // Le provider « cognitif » est dans le payload signé du cookie.
    const corpsCookie = JSON.parse(Buffer.from(session.cookieHeader.split("=")[1].split(".")[0], "base64url").toString("utf8")) as { provider: string; uid: string };
    expect(corpsCookie.provider).toBe("cognitif");
    expect(corpsCookie.uid).toBe("cog-flux123");
    expect(session.jeton).toMatch(/^cog\./);
    expect(session.expJeton).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });
});

/* --------------------------- Bouclier anti-IA (fumée) --------------------------- */
describe("bouclier anti-IA — variabilité entre connexions", () => {
  it("les attendus VARIENT entre tentatives (modes adversaires alternés)", () => {
    const compte = compteTest();
    const solutions = new Set<string>();
    for (let n = 0; n < 12; n++) {
      const defi = creerDefi(compte, n);
      solutions.add(`${defi.attendus.premier}->${defi.attendus.second}`);
    }
    // 12 connexions observées ne produisent PAS une solution unique —
    // un modèle qui mémorise « cliquer l'objet k » échoue.
    expect(solutions.size).toBeGreaterThan(4);
  });

  it("mode dissociation : les attributs pièges pointent vers d'autres objets", () => {
    const etat = { modeAdversaire: "dissociation" as const, lpnActif: false, rotationActive: false };
    const scene = genererScene("99aa99aa99aa99aa99aa99aa99aa99aa", etat, { solvable: () => true });
    // Le plus sombre, le plus grand et le plus rapide ne sont PAS tous le même objet.
    const plusSombre = scene.objets.find((o) => o.attributs.luminance === "sombre");
    const plusGrand = scene.objets.find((o) => o.attributs.taille === "grand");
    const plusRapide = scene.objets.find((o) => o.attributs.vitesse === "rapide");
    const tousPareil = plusSombre?.id === plusGrand?.id && plusGrand?.id === plusRapide?.id;
    expect(tousPareil).toBe(false);
  });
});
