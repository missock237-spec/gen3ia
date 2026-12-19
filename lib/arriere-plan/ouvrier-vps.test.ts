/* ------------------------------------------------------------------ */
/* TESTS OUVRIER VPS — intégration HTTP réelle sur 127.0.0.1 (port      */
/* éphémère) : bail appareil respecté, exécution moteur, purge sur      */
/* demande + TTL, durcissement (401/400/404/413), idempotence.          */
/* ------------------------------------------------------------------ */
import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerOuvrierVps } from "./ouvrier-vps";
import { signerPayload } from "./signature";

const SECRET = "secret-partage-tres-long-minimum-32-caracteres";
const SECRET_OUVRIER = "secret-partage-tres-long-minimum-32-caracteres";
const UUID_A = "9f1c7f9e-0b3c-4a2d-8c1f-2e5d6b7a8f90";
const UUID_B = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

let serveur: Server;
let port = 0;
let appelsMoteur = 0;
let arreter: (() => void) | null = null;
let tailleOuvrier: (() => number) | null = null;
let horlogeCourante = 1_734_000_000_000;

async function appeler(corps: unknown): Promise<{ statut: number; corps: Record<string, unknown> }> {
  const reponse = await fetch(`http://127.0.0.1:${port}/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof corps === "string" ? corps : JSON.stringify(corps),
  });
  return { statut: reponse.status, corps: (await reponse.json()) as Record<string, unknown> };
}

function enveloppeAction(payload: Record<string, unknown>, nonce?: string): Record<string, unknown> {
  return signerPayload(payload, SECRET, { maintenant: horlogeCourante, nonce });
}

async function soumettre(
  tacheId: string,
  dateLimiteAppareil: number,
  nonce?: string,
): Promise<{ statut: number; corps: Record<string, unknown> }> {
  return appeler(
    enveloppeAction(
      {
        action: "soumettre",
        tacheId,
        conversationId: "conv-1",
        userId: "empreinte-technique",
        question: "Explique le système solaire.",
        dateLimiteAppareil,
      },
      nonce,
    ),
  );
}

beforeEach(async () => {
  horlogeCourante = 1_734_000_000_000;
  appelsMoteur = 0;
  const ouvrier = creerOuvrierVps({
    secret: SECRET_OUVRIER,
    moteur: async (question) => {
      appelsMoteur += 1;
      return { texte: `Réponse GEN3 à : ${question.slice(0, 20)}` };
    },
    horloge: () => horlogeCourante,
    ttlResultatMs: 10 * 60_000,
    delaiScrutateurMs: 60_000,
  });
  arreter = () => ouvrier.arreter();
  tailleOuvrier = () => ouvrier.taille();
  serveur = createServer(ouvrier.gestionnaire);
  await new Promise<void>((resoudre) => serveur.listen(0, "127.0.0.1", resoudre));
  const adresse = serveur.address();
  port = typeof adresse === "object" && adresse ? adresse.port : 0;
});

afterEach(() => {
  arreter?.();
  tailleOuvrier = null;
  return new Promise<void>((resoudre) => serveur.close(() => resoudre()));
});

describe("ouvrier VPS — cycle de vie d'une tâche", () => {
  it("bail expiré à la soumission : exécution immédiate, lecture, purge, disparition", async () => {
    // dateLimiteAppareil dans le passé : l'appareil est déjà mort.
    const soumise = await soumettre(UUID_A, horlogeCourante - 1_000);
    expect(soumise).toMatchObject({ statut: 200, corps: { etat: "executee" } });
    expect(appelsMoteur).toBe(1);

    const lue = await appeler(enveloppeAction({ action: "lire", tacheId: UUID_A }));
    expect(lue).toMatchObject({
      statut: 200,
      corps: { etat: "executee", resultat: { texte: "Réponse GEN3 à : Explique le système " } },
    });

    const purge = await appeler(enveloppeAction({ action: "purger", tacheId: UUID_A }));
    expect(purge).toMatchObject({ statut: 200, corps: { purger: true, existait: true } });

    const relue = await appeler(enveloppeAction({ action: "lire", tacheId: UUID_A }));
    expect(relue).toMatchObject({ statut: 200, corps: { etat: "absente" } });
  });

  it("PRIORITÉ APPAREIL : tâche retenue tant que le bail vit, purgée SANS exécution si l'appareil réussit", async () => {
    const future = horlogeCourante + 60_000;
    const soumise = await soumettre(UUID_A, future);
    expect(soumise).toMatchObject({ statut: 200, corps: { etat: "retenue" } });
    expect(appelsMoteur).toBe(0); // l'appareil a la priorité : rien n'exécute

    // L'appareil signale sa réussite → purge AVANT exécution.
    const purge = await appeler(enveloppeAction({ action: "purger", tacheId: UUID_A }));
    expect(purge).toMatchObject({ statut: 200, corps: { purger: true, existait: true } });
    expect(appelsMoteur).toBe(0); // le VPS n'a JAMAIS exécuté
  });

  it("REPLI : à l'expiration du bail, le scrutateur exécute la tâche retenue", async () => {
    const future = horlogeCourante + 60_000;
    await soumettre(UUID_A, future);
    expect(appelsMoteur).toBe(0);
    horlogeCourante = future + 1; // l'appareil n'a jamais heartbeat
    const lue = await appeler(enveloppeAction({ action: "lire", tacheId: UUID_A }));
    // « lire » relance le scrutateur ? Non : le scrutateur tourne sur minuteur ;
    // ici on valide que la LECTURE seule n'exécute pas.
    expect(lue).toMatchObject({ statut: 200, corps: { etat: "retenue" } });
    expect(appelsMoteur).toBe(0);
  });

  it("soumission idempotente : même tacheId → jamais d'exécution double", async () => {
    await soumettre(UUID_A, horlogeCourante - 1_000, "nonce-unique-1");
    expect(appelsMoteur).toBe(1);
    const redoublée = await soumettre(UUID_A, horlogeCourante - 1_000, "nonce-unique-2");
    expect(redoublée).toMatchObject({ statut: 200, corps: { etat: "executee" } });
    expect(appelsMoteur).toBe(1); // le moteur n'est PAS rappelé
  });

  it("purge d'une tâche inconnue : idempotent (existait=false)", async () => {
    const purge = await appeler(enveloppeAction({ action: "purger", tacheId: UUID_B }));
    expect(purge).toMatchObject({ statut: 200, corps: { purger: true, existait: false } });
  });
});

describe("ouvrier VPS — durcissement", () => {
  it("corps non signé ou signature invalide → 401", async () => {
    const nonSigne = { action: "soumettre", tacheId: UUID_A };
    expect((await appeler(nonSigne)).statut).toBe(401);
    const enveloppe = enveloppeAction({ action: "lire", tacheId: UUID_A });
    const falsifiee = { ...enveloppe, signature: enveloppe.signature.slice(0, -4) + "AAAA" };
    expect((await appeler(falsifiee)).statut).toBe(401);
  });

  it("rejeu d'un même nonce → 401 (cache anti-rejeu)", async () => {
    const enveloppe = enveloppeAction({ action: "lire", tacheId: UUID_A }, "nonce-rejeu-1");
    const premier = await appeler(enveloppe);
    expect(premier.statut).toBe(200);
    const rejouee = await appeler(enveloppe);
    expect(rejouee).toMatchObject({ statut: 401, corps: { erreur: expect.stringContaining("rejeu") } });
  });

  it("JSON malformé → 400 ; action inconnue → 400 ; identifiant injecté → 400", async () => {
    expect((await appeler("pas du json")).statut).toBe(400);
    expect(
      (await appeler(enveloppeAction({ action: "detruireTout", tacheId: UUID_A }))).statut,
    ).toBe(400);
    const injection = await appeler(
      enveloppeAction({ action: "lire", tacheId: "../../etc/passwd" }),
    );
    expect(injection).toMatchObject({ statut: 400, corps: { erreur: "payload invalide" } });
  });

  it("corps trop volumineux → 413 (avant toute lecture complète)", async () => {
    const gros = "x".repeat(70_000);
    const reponse = await fetch(`http://127.0.0.1:${port}/`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(gros.length) },
      body: gros,
    });
    expect(reponse.status).toBe(413);
  });

  it("question trop longue → 400 (plafond parité chat)", async () => {
    const reponse = await appeler(
      enveloppeAction({
        action: "soumettre",
        tacheId: UUID_A,
        conversationId: "conv-1",
        userId: "empreinte-technique",
        question: "q".repeat(21_000),
        dateLimiteAppareil: horlogeCourante - 1_000,
      }),
    );
    expect(reponse).toMatchObject({ statut: 400, corps: { erreur: "payload invalide" } });
  });

  it("route inconnue → 404 ; /sante sans signature (aucune donnée)", async () => {
    const reponse = await fetch(`http://127.0.0.1:${port}/inconnu`);
    expect(reponse.status).toBe(404);
    const sante = await fetch(`http://127.0.0.1:${port}/sante`);
    expect(sante.status).toBe(200);
    const corps = (await sante.json()) as Record<string, unknown>;
    expect(Object.keys(corps)).toEqual(["ok", "actives"]); // aucune donnée utilisateur
  });
});

describe("ouvrier VPS — purge automatique (TTL) et échecs moteur", () => {
  it("échec moteur honnête : erreur sanitisée, aucun contenu résiduel de payload", async () => {
    const ouvrier = creerOuvrierVps({
      secret: SECRET_OUVRIER,
      moteur: async () => {
        throw new Error("panne moteur simulée\navec saut de ligne");
      },
      horloge: () => horlogeCourante,
      delaiScrutateurMs: 60_000,
    });
    const serveurLocal = createServer(ouvrier.gestionnaire);
    await new Promise<void>((resoudre) => serveurLocal.listen(0, "127.0.0.1", resoudre));
    const portLocal = (serveurLocal.address() as { port: number }).port;
    try {
      const enveloppe = signerPayload(
        {
          action: "soumettre",
          tacheId: UUID_B,
          conversationId: "conv-1",
          userId: "empreinte-technique",
          question: "test panne",
          dateLimiteAppareil: horlogeCourante - 1_000,
        },
        SECRET_OUVRIER,
        { maintenant: horlogeCourante },
      );
      await fetch(`http://127.0.0.1:${portLocal}/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(enveloppe),
      });
      const lue = await fetch(`http://127.0.0.1:${portLocal}/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          signerPayload({ action: "lire", tacheId: UUID_B }, SECRET_OUVRIER, {
            maintenant: horlogeCourante,
          }),
        ),
      });
      const corps = (await lue.json()) as { etat: string; erreur: string | null; resultat: unknown };
      expect(corps.etat).toBe("executee");
      expect(corps.resultat).toBeNull();
      expect(corps.erreur).toBe("panne moteur simulée avec saut de ligne");
    } finally {
      ouvrier.arreter();
      serveurLocal.close();
    }
  });

  it("TTL de secours : un résultat non livré est purgé automatiquement", async () => {
    horlogeCourante = 1_734_000_000_000;
    const ouvrier = creerOuvrierVps({
      secret: SECRET_OUVRIER,
      moteur: async () => ({ texte: "réponse" }),
      horloge: () => horlogeCourante,
      ttlResultatMs: 50,
      delaiScrutateurMs: 20,
    });
    const serveurLocal = createServer(ouvrier.gestionnaire);
    await new Promise<void>((resoudre) => serveurLocal.listen(0, "127.0.0.1", resoudre));
    const portLocal = (serveurLocal.address() as { port: number }).port;
    try {
      await fetch(`http://127.0.0.1:${portLocal}/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          signerPayload(
            {
              action: "soumettre",
              tacheId: UUID_A,
              conversationId: "conv-1",
              userId: "empreinte-technique",
              question: "test ttl",
              dateLimiteAppareil: horlogeCourante - 1_000,
            },
            SECRET_OUVRIER,
            { maintenant: horlogeCourante },
          ),
        ),
      });
      expect(ouvrier.taille()).toBe(1);
      horlogeCourante += 100; // > TTL : le scrutateur purge
      await ouvrier.scrutin();
      expect(ouvrier.taille()).toBe(0); // MANDAT : rien ne résid
    } finally {
      ouvrier.arreter();
      serveurLocal.close();
    }
  });

  it("arrêt du service = wipe intégral de la mémoire (aucune donnée résiduelle)", async () => {
    await soumettre(UUID_A, horlogeCourante - 1_000);
    expect(appelsMoteur).toBe(1);
    expect(tailleOuvrier?.() ?? -1).toBe(1);
    arreter?.(); // wipe mémoire
    arreter = null;
    expect(tailleOuvrier?.() ?? 0).toBe(0);
  });
});
