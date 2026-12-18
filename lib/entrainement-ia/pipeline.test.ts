import { beforeEach, describe, expect, it, vi } from "vitest";

/* STORE MÉMOIRE + abonnement mocké (pas de Firestore/R2 dans les tests). */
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

vi.mock("@/lib/billing/abonnements", () => ({
  getPlanState: async (userId: string) => ({
    userId,
    planId: "pro",
    active: true,
    source: "gratuit",
    activatedAt: Date.now(),
    expiresAt: null,
    lastSaleId: null,
    lastLicenseKey: null,
  }),
}));

import { budgetPourPlan } from "./budget";
import {
  envoyerIA,
  etape1Injection,
  etape2Supervision,
  etape3Examen,
  enregistrerVerdict,
  socleDatasetsQualite,
  testerIA,
} from "./pipeline";
import { CODE_SOURCE_MINI_IA } from "./cobaye/mini-ia";

/** IA déjà entraînée AILLEURS : elle SAIT calculer (arithmétique, logique,
 * vitesse) — gen3 doit MESURER ce savoir pour fixer le palier de départ. */
const CODE_IA_CALCULANTE = `
function repondre(question) {
  var q = String(question || "");
  var m1 = q.match(/Calcule (\\d+) \\+ (\\d+) puis multiplie le r\\u00e9sultat par (\\d+)\\./);
  if (m1) return String((Number(m1[1]) + Number(m1[2])) * Number(m1[3]));
  var m2 = q.match(/port\\u00e9e de (\\d+) animaux a 4 pattes/);
  if (m2) return String(Number(m2[1]) * 4);
  var m3 = q.match(/roule \\u00e0 (\\d+) km\\/h pendant (\\d+) heures/);
  if (m3) return (Number(m3[1]) * Number(m3[2])) + " km";
  return null;
}
function apprendre(p) { return p ? p.length : 0; }
function etat() { return null; }
function charger(e) {}
`;

const budget = budgetPourPlan("gratuit");

beforeEach(() => {
  stock.clear();
});

describe("MANDAT — gen3 entraîne l'IA d'un utilisateur en 4 étapes réelles", () => {
  it("parcours complet du cobaye : envoi → injection → supervision → examen → verdict → test", async () => {
    // ENVOI : l'utilisateur amène son IA (le cobaye) dans gen3.
    const envoi = await envoyerIA("u-mandat", {
      nom: "MiniIA cobaye",
      codeSource: CODE_SOURCE_MINI_IA,
      mode: "code-source",
      entrainementExterne: false,
      budget,
    });
    expect(envoi.reprise).toBe(false);
    expect(envoi.palierInitial).toBe(0); // IA neuve : départ à zéro (mesuré, pas déclaré)
    const id = envoi.dossier.id;

    // ÉTAPE 1 : injection de datasets de qualité DANS LE CODE SOURCE.
    const injection = await etape1Injection("u-mandat", id, budget);
    expect(injection.pairesInjectees ?? 0).toBeGreaterThan(5000); // le socle réel gen3
    expect(injection.octetsCodeGenere ?? 0).toBeGreaterThan(100_000); // module généré réel
    expect((injection.sources ?? []).length).toBeGreaterThan(10); // traçabilité
    // Le module de code source est réellement persisté :
    const cles = [...stock.keys()].filter((k) => k.includes("/modules/"));
    expect(cles.length).toBe(1);

    // ÉTAPE 2 : entraînement supervisé en conversation.
    const supervision = await etape2Supervision("u-mandat", id, budget);
    expect(supervision.pairesSupervisees).toBe(budget.maxPairesSuperviseesParSeance);
    // La supervision n'abîme JAMAIS ce que l'IA savait (aucune régression) :
    expect(supervision.restitutionApres ?? 0).toBeGreaterThanOrEqual(supervision.restitutionAvant ?? 0);
    expect(supervision.restitutionApres ?? 0).toBeGreaterThan(0.5); // restitution réelle

    // ÉTAPE 3 : examen réel inédit.
    const examen = await etape3Examen("u-mandat", id, budget);
    expect(examen.questions.length).toBeGreaterThan(0);
    for (const q of examen.questions) expect(q.inedit).toBe(true);
    expect(examen.scoreGlobal).toBeGreaterThan(0.2); // généralisation mesurée
    expect(examen.palierMesure).toBeGreaterThan(0);

    // ÉTAPE 4 : l'utilisateur teste puis décide.
    const socle = socleDatasetsQualite();
    const questionApprise = socle[0].motif;
    const test = await testerIA("u-mandat", id, questionApprise);
    expect(test.reponse).not.toBeNull();
    expect(test.reponse).not.toMatch(/ne sait pas/); // elle sait (apprentissage réel)
    expect(test.palier).toBe(examen.palierMesure);

    const { dossier, verdict } = await enregistrerVerdict("u-mandat", id, "continuer", { notes: "on continue", retourInjection: false });
    expect(verdict.decision).toBe("continuer");
    expect(dossier.statut).toBe("en-cours");
    expect(dossier.etapeActuelle).toBe("supervision"); // reboucle supervisée, pas depuis zéro
    expect(dossier.palierCourant).toBe(examen.palierMesure);

    // ARRET : le palier final ARCHIVÉ = le meilleur niveau réellement
    // mesuré (l'IA conserve son maximum, jamais un recul).
    const examen2 = await etape3Examen("u-mandat", id, budget); // nouvelle séance → nouvel examen
    const arret = await enregistrerVerdict("u-mandat", id, "arreter", { notes: "suffisant" });
    expect(arret.dossier.statut).toBe("termine");
    expect(arret.dossier.palierCourant).toBe(Math.max(examen.palierMesure, examen2.palierMesure));
  }, 120_000);

  it("IA entraînée AILLEURS : gen3 mesure son niveau et démarre au bon palier", async () => {
    const envoi = await envoyerIA("u-externe", {
      nom: "IA pré-entraînée (calcul)",
      codeSource: CODE_IA_CALCULANTE,
      mode: "code-source",
      entrainementExterne: true,
      budget,
    });
    // L'examen de niveau initial est RÉEL : l'IA calcule → palier mesuré > 0.
    expect(envoi.examenInitial).toBeDefined();
    expect(envoi.palierInitial).toBeGreaterThan(0);
    expect(envoi.examenInitial?.palierMesure).toBe(envoi.palierInitial);
    // Les questions de niveau initial sont inédites (non entraînées).
    for (const q of envoi.examenInitial!.questions) expect(q.inedit).toBe(true);
  }, 60_000);

  it("REPRISE : la même IA ramenée plus tard repart au palier archivé et RETROUVE son savoir", async () => {
    // Première vie : entraîner puis arrêter.
    const premier = await envoyerIA("u-reprise", { nom: "IA à reprendre", codeSource: CODE_SOURCE_MINI_IA, mode: "code-source", entrainementExterne: false, budget });
    await etape1Injection("u-reprise", premier.dossier.id, budget);
    await etape2Supervision("u-reprise", premier.dossier.id, budget);
    await etape3Examen("u-reprise", premier.dossier.id, budget);
    await enregistrerVerdict("u-reprise", premier.dossier.id, "arreter");
    const socle = socleDatasetsQualite();

    // RETOUR : la même IA (même code source) est ramenée dans gen3.
    const retour = await envoyerIA("u-reprise", { nom: "IA à reprendre", codeSource: CODE_SOURCE_MINI_IA, mode: "code-source", entrainementExterne: false, budget });
    expect(retour.reprise).toBe(true);
    expect(retour.dossier.id).toBe(premier.dossier.id);
    expect(retour.dossier.statut).toBe("termine"); // conservé, pas re-entraîné d'office
    expect(retour.dossier.palierCourant).toBeGreaterThan(0); // au point où elle s'était arrêtée

    // Le savoir est RETROUVÉ (état archivé restitué au moteur) :
    const test = await testerIA("u-reprise", retour.dossier.id, socle[0].motif);
    expect(test.reponse).not.toMatch(/ne sait pas/);
  }, 120_000);
});
