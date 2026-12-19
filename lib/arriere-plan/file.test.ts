/* ------------------------------------------------------------------ */
/* TESTS FILE D'ORCHESTRE (session 12) — simultanéité d'exécution,      */
/* livraison STRICTEMENT ordonnée par numéro d'envoi, tête bloquante,   */
/* échec/annulation non obstruants, rangs et résumé de file.            */
/* Fonctions pures : aucune I/O.                                        */
/* ------------------------------------------------------------------ */
import { describe, expect, it } from "vitest";

import { etatFile, fileLivraison, ordonnerParEnvoi, rangLivraison } from "./file";
import type { EtatTache, TacheArrierePlan } from "./types";

let compteur = 0;

function tache(partiel: {
  sequence: number;
  etat: EtatTache;
  id?: string;
  createdAt?: string;
  resultat?: string | null;
}): TacheArrierePlan {
  compteur += 1;
  return {
    id: partiel.id ?? `tache-${compteur}`,
    conversationId: "conv-1",
    question: "question de test",
    idempotenceHash: `hash-${compteur}`,
    createdAt: partiel.createdAt ?? `2026-12-20T10:0${compteur % 10}:00.000Z`,
    updatedAt: partiel.createdAt ?? `2026-12-20T10:0${compteur % 10}:00.000Z`,
    locationJusqua: null,
    etat: partiel.etat,
    executeur: partiel.etat === "terminee" || partiel.etat === "livree" ? "vps" : null,
    resultat: partiel.etat === "terminee" ? partiel.resultat ?? "résultat" : null,
    dureeMs: partiel.etat === "terminee" ? 1_000 : null,
    erreur: partiel.etat === "echec" ? "échec simulé" : null,
    livreeA: partiel.etat === "livree" ? "2026-12-20T10:05:00.000Z" : null,
    sequence: partiel.sequence,
  };
}

describe("file d'orchestre — ordre de livraison garanti", () => {
  it("3 tâches terminées dans le DÉSORDRE → livrables dans l'ordre d'envoi strict", () => {
    // L'utilisateur envoie 1, 2, 3 ; l'exécution simultanée finit 3, 1, 2.
    const taches = [
      tache({ sequence: 3, etat: "terminee", resultat: "résultat trois" }),
      tache({ sequence: 1, etat: "terminee", resultat: "résultat un" }),
      tache({ sequence: 2, etat: "terminee", resultat: "résultat deux" }),
    ];
    const { livrables, teteBloquante } = fileLivraison(taches);
    expect(teteBloquante).toBeNull();
    expect(livrables.map((t) => t.sequence)).toEqual([1, 2, 3]); // ordre d'envoi
    expect(livrables.map((t) => t.resultat)).toEqual(["résultat un", "résultat deux", "résultat trois"]);
  });

  it("tête active (repli VPS) → les résultats ultérieurs ATTENDENT leur tour", () => {
    const taches = [
      tache({ sequence: 1, etat: "repli_vps" }), // encore en exécution
      tache({ sequence: 2, etat: "terminee" }), // finie avant la 1re
      tache({ sequence: 3, etat: "terminee" }),
    ];
    const { livrables, teteBloquante } = fileLivraison(taches);
    expect(livrables).toEqual([]); // RIEN ne passe devant la tête
    expect(teteBloquante?.sequence).toBe(1);
  });

  it("déblocage : la tête devient terminée → tout se livre dans l'ordre", () => {
    const taches = [
      tache({ sequence: 1, etat: "terminee" }),
      tache({ sequence: 2, etat: "terminee" }),
      tache({ sequence: 3, etat: "terminee" }),
      tache({ sequence: 4, etat: "en_cours_appareil" }),
      tache({ sequence: 5, etat: "terminee" }),
    ];
    const { livrables, teteBloquante } = fileLivraison(taches);
    expect(livrables.map((t) => t.sequence)).toEqual([1, 2, 3]); // 5 attend 4
    expect(teteBloquante?.sequence).toBe(4);
  });

  it("un ÉCHEC n'obstrue pas la file (état terminal, traverse sans livrer)", () => {
    const taches = [
      tache({ sequence: 1, etat: "echec" }),
      tache({ sequence: 2, etat: "terminee" }),
    ];
    const { livrables, teteBloquante } = fileLivraison(taches);
    expect(teteBloquante).toBeNull();
    expect(livrables.map((t) => t.sequence)).toEqual([2]);
  });

  it("une ANNULATION n'obstrue pas la file non plus", () => {
    const taches = [
      tache({ sequence: 1, etat: "annulee" }),
      tache({ sequence: 2, etat: "annulee" }),
      tache({ sequence: 3, etat: "terminee" }),
    ];
    const { livrables } = fileLivraison(taches);
    expect(livrables.map((t) => t.sequence)).toEqual([3]);
  });

  it("tâches antérieures à la session 12 (sans séquence) passent en dernier", () => {
    const ancienne = { ...tache({ sequence: 0, etat: "terminee" }), sequence: undefined };
    const recente = tache({ sequence: 1, etat: "terminee" });
    const ordonnees = ordonnerParEnvoi([ancienne, recente]);
    expect(ordonnees.map((t) => t.sequence)).toEqual([1, undefined]);
  });

  it("clé composite déterministe : même séquence → createdAt départage", () => {
    const a = tache({ sequence: 7, etat: "terminee", createdAt: "2026-12-20T10:00:00.000Z" });
    const b = tache({ sequence: 7, etat: "terminee", createdAt: "2026-12-20T10:00:01.000Z" });
    const ordonnees = ordonnerParEnvoi([b, a]);
    expect(ordonnees[0].createdAt).toBe("2026-12-20T10:00:00.000Z");
  });
});

describe("file d'orchestre — observabilité professionnelle", () => {
  it("rang d'attente : 0 quand le tour est venu, n si n tâches antérieures actives", () => {
    const premiere = tache({ sequence: 1, etat: "en_cours_appareil" });
    const seconde = tache({ sequence: 2, etat: "livree" });
    const troisieme = tache({ sequence: 3, etat: "terminee" });
    const toutes = [troisieme, premiere, seconde];
    expect(rangLivraison(premiere, toutes)).toBe(0);
    expect(rangLivraison(seconde, toutes)).toBe(0); // livrée : plus en attente
    expect(rangLivraison(troisieme, toutes)).toBe(1); // la 1re retient la file
  });

  it("résumé de file : actives, en attente de livraison, tête bloquante", () => {
    const taches = [
      tache({ sequence: 1, etat: "en_attente_appareil" }),
      tache({ sequence: 2, etat: "repli_vps" }),
      tache({ sequence: 3, etat: "terminee" }),
      tache({ sequence: 4, etat: "terminee" }),
      tache({ sequence: 5, etat: "livree" }),
      tache({ sequence: 6, etat: "echec" }),
    ];
    const resume = etatFile(taches);
    // Sémantique du plafond TACHES_ACTIVES_MAX : « actives » = non
    // terminales — les 2 terminées non encore livrées comptent encore.
    expect(resume.actives).toBe(4); // attente appareil + repli + 2 terminées
    expect(resume.enAttenteLivraison).toBe(2); // terminées non livrées
    expect(resume.prochainResultat).toBe(taches[2].id); // séquence 3 d'abord
    expect(resume.teteBloquante).toBe(taches[0].id); // séquence 1 retient tout
  });
});
