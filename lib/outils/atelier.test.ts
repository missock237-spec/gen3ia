import { describe, expect, it } from "vitest";
import { construireOutil, retrouverOutil, listerOutils, resoudreAvecOutilGenere, gardeRedos, type ExempleOutil } from "./atelier";
import { auditerPlugin, hashPlugin } from "@/lib/extensions/audit-plugins";

describe("contrôle de plugins gen3 (integrité, permissions, dérive)", () => {
  const MANIFESTE_PROPRE = { id: "calculatrice-fiscale", version: "1.2.0", permissions: ["http.fetch:api.impots.test", "storage.read"] };
  const CODE = "export function calcule(){ return 42; }";

  it("plugin conforme → ACTIVER, intégrité confirmée par SHA-256", () => {
    const rapport = auditerPlugin(MANIFESTE_PROPRE, { codeSource: CODE, hashDeclare: hashPlugin(CODE), permissionsActuelles: ["storage.read"] });
    expect(rapport.verdict).toBe("ACTIVER");
    expect(rapport.constats.join(" ")).toContain("✓ intégrité confirmée");
    expect(rapport.constats.join(" ")).toContain("aucune dérive");
  });

  it("permission inconnue → REFUSER (registre officiel cité)", () => {
    const rapport = auditerPlugin({ ...MANIFESTE_PROPRE, permissions: ["fs.write"] });
    expect(rapport.verdict).toBe("REFUSER");
    expect(rapport.constats.join(" ")).toContain("permission inconnue");
    expect(rapport.constats.join(" ")).toContain("http.fetch:<domaine>");
  });

  it("code modifié depuis l'audit → REFUSER avec intégrité rompue", () => {
    const rapport = auditerPlugin(MANIFESTE_PROPRE, { codeSource: CODE + "// patch caché", hashDeclare: hashPlugin(CODE) });
    expect(rapport.verdict).toBe("REFUSER");
    expect(rapport.constats.join(" ")).toContain("INTÉGRITÉ ROMPUE");
  });

  it("dérive de permissions runtime → SUSPENDRE", () => {
    const rapport = auditerPlugin(MANIFESTE_PROPRE, { permissionsActuelles: ["agent.invoke"] });
    expect(rapport.verdict).toBe("SUSPENDRE");
    expect(rapport.constats.join(" ")).toContain("DÉRIVE");
  });

  it("http.fetch wildcard et duplications → REFUSER", () => {
    const rapport = auditerPlugin({ id: "x-y", version: "0.1.0", permissions: ["http.fetch:*", "storage.read", "storage.read"] });
    expect(rapport.verdict).toBe("REFUSER");
    expect(rapport.constats.join(" ")).toContain("dupliquée");
  });
});

describe("ATELIER gen3 — gen3 crée les outils dont il a besoin", () => {
  it("scénario RÉEL : serre agricole — gen3 construit un détecteur d'anomalies et trouve les 3 capteurs défaillants", () => {
    // 33 lectures : 30 normales (20,5–22,5) + 3 défaillances plantées aux indices 7, 15, 22
    const normales = [21.2, 20.8, 21.5, 21.0, 22.1, 20.9, 21.7, 21.3, 20.6, 21.9, 21.4, 22.3, 21.1, 20.7, 21.8, 21.5, 22.0, 21.2, 20.9, 21.6, 21.3, 22.2, 21.0, 20.8, 21.9, 21.4, 21.7, 21.1, 22.1, 21.3];
    const donnees = [...normales.slice(0, 7), 45, ...normales.slice(7, 15), 5, ...normales.slice(15, 22), 60, ...normales.slice(22)];
    expect(donnees).toHaveLength(33);
    expect(donnees[7]).toBe(45); expect(donnees[16]).toBe(5); expect(donnees[24]).toBe(60);

    // exemples d'auto-test : valeurs calculées INDÉPENDAMMENT (petits jeux exacts)
    const exemples: ExempleOutil[] = [
      { entree: [10, 10, 10, 10, 50], attendu: { indices: [4], valeurs: [50], moyenne: 18, ecartType: 16 } },
      { entree: [20, 20, 20, 20, 2], attendu: { indices: [4], valeurs: [2], moyenne: 16.4, ecartType: 7.2 } },
    ];
    const reponse = resoudreAvecOutilGenere({
      probleme: "Détecter les lectures anormales de la sonde de température de la serre (valeurs aberrantes hors norme).",
      donnees,
      exemples,
      parametres: { seuil: 1.5 },
      nom: "sonde-serre-anomalies",
    });
    expect("refus" in reponse && reponse.refus).toBeFalsy();
    if ("outil" in reponse) {
      const r = reponse.resultat as { indices: number[]; valeurs: number[]; moyenne: number; ecartType: number };
      expect(r.indices).toEqual([7, 16, 24]);           // exactement les 3 défaillances
      expect(r.valeurs).toEqual([45, 5, 60]);
      expect(r.moyenne).toBeGreaterThan(20);            // cohérence statistique
      expect(r.moyenne).toBeLessThan(24);
      const enRegistre = retrouverOutil("sonde-serre-anomalies");
      expect(enRegistre).not.toBeNull();
      expect(enRegistre!.autoTests.passes).toBe(2);
    }
  });

  it("convertisseur XAF → EUR : chiffres exacts, déterminisme du hash", () => {
    const spec = {
      nom: "xaf-vers-eur",
      probleme: "convertir des montants XAF en euros",
      gabarit: "convertisseur" as const,
      parametres: { table: { XAF: 1, EUR: 1 / 655.957 }, uniteSource: "XAF", uniteCible: "EUR", arrondi: 2 },
      exemples: [
        { entree: 6500, attendu: 9.91 },       // 6500 / 655,957 = 9,909…
        { entree: 100000, attendu: 152.45 },   // 100000 / 655,957 = 152,447…
      ],
    };
    const a = construireOutil(spec);
    expect(a.ok).toBe(true);
    if (a.ok) {
      expect(a.outil.executer(6500)).toBe(9.91);
      expect(a.outil.executer(100000)).toBe(152.45);
    }
    const b = construireOutil(spec);
    expect(b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.outil.hash).toBe(b.outil.hash); // génération DÉTERMINISTE
    expect(listerOutils().some((o) => o.nom === "xaf-vers-eur")).toBe(true);
  });

  it("extracteur : références de dossiers trouvées par motif validé", () => {
    const resultat = construireOutil({
      nom: "extracteur-references",
      probleme: "extraire les références de dossiers d'un courrier",
      gabarit: "extracteur",
      parametres: { motif: "REF-[A-Z]{4}-\\d{3}" },
      exemples: [
        { entree: "Dossier REF-ABCD-123 traité, puis REF-EFGH-456 refusé.", attendu: ["REF-ABCD-123", "REF-EFGH-456"] },
        { entree: "aucune référence ici", attendu: [] },
      ],
    });
    expect(resultat.ok).toBe(true);
    if (resultat.ok) {
      const refs = resultat.outil.executer("Courriers REF-QRST-789 et REF-WXYZ-001 reçus.") as string[];
      expect(refs).toEqual(["REF-QRST-789", "REF-WXYZ-001"]);
    }
  });

  it("garde ReDoS : le motif catastrophique (a+)+$ est REFUSÉ avant exécution", () => {
    expect(gardeRedos("(a+)+$")).toContain("quantificateur");
    const refus = construireOutil({
      nom: "extracteur-danger",
      probleme: "extraire",
      gabarit: "extracteur",
      parametres: { motif: "(a+)+$" },
      exemples: [{ entree: "a", attendu: ["a"] }, { entree: "b", attendu: [] }],
    });
    expect(refus.ok).toBe(false);
    expect(retrouverOutil("extracteur-danger")).toBeNull(); // jamais enregistré
  });

  it("tentative d'injection de code via les paramètres → REFUSÉE (jamais exécutée)", () => {
    const refus = construireOutil({
      nom: "outil-pirate",
      probleme: "n'importe",
      gabarit: "agregateur",
      parametres: { operations: ["moyenne"], code: "process.exit(1)" } as never,
      exemples: [{ entree: [1, 2], attendu: { moyenne: 1.5 } }, { entree: [3], attendu: { moyenne: 3 } }],
    });
    expect(refus.ok).toBe(false);
    expect(refus.motifs.join(" ")).toContain("n'injecte jamais de code");
    expect(retrouverOutil("outil-pirate")).toBeNull();
  });

  it("exemples INCOHÉRENTS → l'outil est refusé honnêtement (pas d'activation)", () => {
    const refus = construireOutil({
      nom: "convertisseur-fantome",
      probleme: "convertir",
      gabarit: "convertisseur",
      parametres: { table: { XAF: 1, EUR: 1 / 655.957 }, uniteSource: "XAF", uniteCible: "EUR", arrondi: 2 },
      exemples: [{ entree: 6500, attendu: 99.9 }, { entree: 100, attendu: 1.5 }], // les DEUX faux
    });
    expect(refus.ok).toBe(false);
    expect(refus.motifs.join(" ")).toContain("auto-tests : 0/2");
    expect(retrouverOutil("convertisseur-fantome")).toBeNull();
  });

  it("problème hors gabarit → refus explicite, aucune simulation", () => {
    const reponse = resoudreAvecOutilGenere({
      probleme: "composer une symphonie baroque",
      donnees: [1, 2],
      exemples: [{ entree: 1, attendu: 1 }, { entree: 2, attendu: 2 }],
      parametres: {},
      nom: "symphonie",
    });
    expect("refus" in reponse && reponse.refus).toContain("hors des 4 gabarits");
  });
});
