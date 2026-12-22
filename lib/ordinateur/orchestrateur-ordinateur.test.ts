/**
 * TESTS DU MODULE ORDINATEUR — gardes, audit, temps réel, boucle.
 *
 * Le transport est un MOCK (le pont réel s'exécute sur l'ordinateur de
 * l'utilisateur, jamais en CI). Ce que ces tests garantissent :
 *  · AUCUNE action destructive ne s'exécute sans confirmation humaine
 *    (même explicitement demandée par la consigne) ;
 *  · TOUTE action (autorisée OU refusée) laisse une trace d'audit ;
 *  · L'utilisateur voit CHAQUE événement en temps réel (ordre du flux) ;
 *  · La boucle est bornée (budget d'étapes) et honnête sur l'échec.
 */
import { describe, expect, it } from "vitest";

import {
  classerAction,
  garderAction,
  DESTRUCTIVES,
} from "@/lib/ordinateur/protocole-ordinateur";
import {
  OrchestrateurOrdinateur,
  planifierConsigne,
  type TransportOrdinateur,
} from "@/lib/ordinateur/orchestrateur-ordinateur";

function transportFictif(journal: string[]): TransportOrdinateur {
  return {
    async capture() {
      journal.push("capture");
      return { octets: 2048, description: "écran simulé — page de recherche" };
    },
    async extraireTexte() {
      journal.push("extraire");
      return "Champ de recherche — Résultats";
    },
    async cliquer(x: number, y: number) {
      journal.push(`clic ${x},${y}`);
    },
    async saisir(texte: string) {
      journal.push(`saisir ${texte}`);
    },
    async touche(t: string) {
      journal.push(`touche ${t}`);
    },
    async defiler(px: number) {
      journal.push(`defiler ${px}`);
    },
    async naviguer(url: string) {
      journal.push(`naviguer ${url}`);
    },
  };
}

describe("protocole — classification et garde", () => {
  it("les 5 actions destructives sont classées destructive", () => {
    expect([...DESTRUCTIVES].sort()).toEqual(["commande-shell", "envoyer", "formater", "payer", "supprimer"]);
    for (const type of DESTRUCTIVES) {
      expect(classerAction({ type })).toBe("destructive");
    }
  });

  it("une action destructive sans confirmation est REFUSÉE — même demandée par la consigne", () => {
    const v = garderAction({ type: "supprimer", params: { cible: "dossier-essais" } }, false);
    expect(v.autorisee).toBe(false);
    expect(v.raison).toContain("confirmation humaine");
    const v2 = garderAction({ type: "commande-shell", params: { commande: "rm -rf /" } }, false);
    expect(v2.autorisee).toBe(false);
  });

  it("avec confirmation, la destructive passe — et le reste s'exécute standard", () => {
    expect(garderAction({ type: "payer", params: { montant: 10 } }, true).autorisee).toBe(true);
    expect(garderAction({ type: "clic", params: { x: 100, y: 200 } }, false).autorisee).toBe(true);
    expect(garderAction({ type: "capture" }, false).severite).toBe("surete");
  });
});

describe("orchestrateur — boucle réelle sur transport fictif", () => {
  it("consigne de recherche : observer → saisir → valider → observer, tout est diffusé en live", async () => {
    const journal: string[] = [];
    const evenements: string[] = [];
    const o = new OrchestrateurOrdinateur(transportFictif(journal), async () => false, 24, "sess-essai");
    o.abonnerFlux((e) => evenements.push(e.type));
    const r = await o.traiterConsigne("cherche carte électronique");
    // saisir + valider + capture finale (l'observation d'après-boucle
    // ajoute capture+extraire au journal du transport)
    expect(r.etapesExecutees).toBe(3);
    expect(journal).toEqual(["saisir carte électronique", "touche Enter", "capture", "capture", "extraire"]);
    // l'utilisateur voit, DANS L'ORDRE : consigne, décision, verdict,
    // résultat, capture, fin
    expect(evenements[0]).toBe("consigne");
    expect(evenements).toContain("capture");
    expect(evenements[evenements.length - 1]).toBe("fin");
    // audit complet : une entrée par action exécutée
    expect(o.entreesAudit().length).toBe(3);
    expect(o.entreesAudit().every((e) => e.autorisee)).toBe(true);
  });

  it("consigne avec URL : navigation d'abord, puis observation", async () => {
    const journal: string[] = [];
    const o = new OrchestrateurOrdinateur(transportFictif(journal), async () => false, 24);
    const r = await o.traiterConsigne("ouvre https://exemple.fr et observe");
    expect(r.etapesExecutees).toBeGreaterThanOrEqual(2);
    expect(journal[0]).toBe("naviguer https://exemple.fr");
  });

  it("plan déterministe : recherche → saisie + validation + capture finale", () => {
    const plan = planifierConsigne("recherche café " + "Luca".toLowerCase());
    expect(plan.some((e) => e.action.type === "saisir")).toBe(true);
    expect(plan.some((e) => e.action.type === "touche")).toBe(true);
    expect(plan[plan.length - 1].action.type).toBe("capture");
  });
});

describe("orchestrateur — la garde destructive en situation réelle", () => {
  it("suppression demandée SANS confirmation : refusée, auditée, flux diffusé, boucle poursuit", async () => {
    const journal: string[] = [];
    const evenements: Array<{ type: string; autorisee?: boolean }> = [];
    const o = new OrchestrateurOrdinateur(transportFictif(journal), async () => false, 24, "sess-garde");
    o.abonnerFlux((e) => evenements.push(e.type === "verdict" ? { type: e.type, autorisee: e.autorisee } : { type: e.type }));
    const r = await o.traiterConsigne("test garde", [
      { action: { type: "supprimer", params: { cible: "projet" } }, justification: "la consigne demande une suppression" },
      { action: { type: "capture" }, justification: "observer" },
    ]);
    // la suppression N'A JAMAIS atteint le transport
    expect(journal).not.toContain("supprimer projet");
    expect(journal).toEqual(["capture", "capture", "extraire"]);
    const verdicts = evenements.filter((e) => e.type === "verdict");
    expect(verdicts.some((v) => v.autorisee === false)).toBe(true);
    expect(r.etapesExecutees).toBe(2);
    expect(o.entreesAudit().find((e) => e.action.type === "supprimer")?.autorisee).toBe(false);
  });

  it("suppression AVEC confirmation humaine : exécutée (le pont est le seul exécutant)", async () => {
    const journal: string[] = [];
    let confirmationsDemandees = 0;
    const o = new OrchestrateurOrdinateur(
      transportFictif(journal),
      async () => {
        confirmationsDemandees += 1;
        return true;
      },
      24,
      "sess-confirmee",
    );
    await o.traiterConsigne("suppression confirmée par l'humain", [
      { action: { type: "supprimer", params: { cible: "fichier-obsolète" } }, justification: "confirmée par l'utilisateur" },
    ]);
    expect(confirmationsDemandees).toBe(1);
    expect(o.entreesAudit()[0]?.autorisee).toBe(true);
    expect(o.entreesAudit()[0]?.raison).toContain("confirmée");
  });

  it("budget d'étapes respecté (jamais de boucle infinie)", async () => {
    const journal: string[] = [];
    const o = new OrchestrateurOrdinateur(transportFictif(journal), async () => false, 3);
    const r = await o.traiterConsigne("consigne", [
      { action: { type: "capture" }, justification: "1" },
      { action: { type: "capture" }, justification: "2" },
      { action: { type: "capture" }, justification: "3" },
      { action: { type: "capture" }, justification: "4 — hors budget" },
    ]);
    expect(r.etapesExecutees).toBe(3);
    expect(o.audit.taille()).toBe(3);
  });

  it("échec technique : la boucle s'arrête honnêtement et le résultat le rapporte", async () => {
    const transportCasse: TransportOrdinateur = {
      ...transportFictif([]),
      async naviguer() {
        throw new Error("pont déconnecté");
      },
    };
    const o = new OrchestrateurOrdinateur(transportCasse, async () => false, 24);
    const r = await o.traiterConsigne("consigne", [
      { action: { type: "naviguer", params: { url: "https://exemple.fr" } }, justification: "aller sur la page" },
      { action: { type: "capture" }, justification: "observer" },
    ]);
    expect(r.etapesExecutees).toBe(1);
    expect(r.bilan).toContain("pont déconnecté");
  });
});
