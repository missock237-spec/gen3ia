/* ------------------------------------------------------------------ */
/* TESTS ORCHESTRATEUR ARRIÈRE-PLAN — machine de repli appareil → VPS   */
/* : bail expiré → délégation, lecture des résultats, panne réseau      */
/* (reprise, jamais d'échec définitif), repli indisponible (échec       */
/* honnête), bail vivant (aucun appel VPS).                             */
/* ------------------------------------------------------------------ */
import { describe, expect, it, vi } from "vitest";

import { balayerConversation, bailExpiré, type ClientVps } from "./orchestrateur";
import { TRANSITIONS_AUTORISEES, type TacheArrierePlan } from "./types";

/** Persister en mémoire qui applique EXACTEMENT la machine à états du
 *  dépôt (le balayage ne doit jamais court-circuiter les gardes d'état). */
function creerPersistance(taches: TacheArrierePlan[]) {
  const etat = new Map(taches.map((t) => [t.id, t]));
  const appels: Array<{ id: string; vers: string }> = [];
  const persister = vi.fn(
    async (
      tache: TacheArrierePlan,
      vers: TacheArrierePlan["etat"],
      patch: Partial<TacheArrierePlan>,
    ): Promise<TacheArrierePlan | null> => {
      const courante = etat.get(tache.id);
      if (!courante) return null;
      if (!(TRANSITIONS_AUTORISEES[courante.etat]?.includes(vers) ?? false)) return null;
      const suivante: TacheArrierePlan = {
        ...courante,
        ...patch,
        etat: vers,
        updatedAt: "2026-12-20T10:00:00Z",
      };
      etat.set(tache.id, suivante);
      appels.push({ id: tache.id, vers });
      return suivante;
    },
  );
  return { etat, persister, appels };
}

function creerTache(partiel: Partial<TacheArrierePlan>): TacheArrierePlan {
  return {
    id: "9f1c7f9e-0b3c-4a2d-8c1f-2e5d6b7a8f90",
    conversationId: "conv-1",
    question: "question",
    idempotenceHash: "empreinte",
    createdAt: "2026-12-20T09:58:00Z",
    updatedAt: "2026-12-20T09:58:00Z",
    locationJusqua: null,
    etat: "en_cours_appareil",
    executeur: null,
    resultat: null,
    dureeMs: null,
    erreur: null,
    livreeA: null,
    ...partiel,
  };
}

const MAINTENANT = new Date("2026-12-20T10:00:00Z");

describe("orchestrateur — bailExpiré", () => {
  it("expiré si l'échéance est passée ; jamais expiré sans bail", () => {
    expect(bailExpiré(creerTache({ locationJusqua: "2026-12-20T09:59:00Z" }), MAINTENANT)).toBe(true);
    expect(bailExpiré(creerTache({ locationJusqua: "2026-12-20T10:01:00Z" }), MAINTENANT)).toBe(false);
    expect(bailExpiré(creerTache({ locationJusqua: null }), MAINTENANT)).toBe(false);
  });
});

describe("orchestrateur — balayage repli appareil → VPS", () => {
  it("bail expiré + ouvrier prêt : repli puis récupération du résultat", async () => {
    const taches = [creerTache({ locationJusqua: "2026-12-20T09:59:00Z" })];
    const persistance = creerPersistance(taches);
    const clientVps: ClientVps = {
      soumettre: vi.fn(async () => ({
        etat: "executee",
        resultat: { texte: "Réponse du VPS", dureeMs: 4200 },
        erreur: null,
      })),
      purger: vi.fn(async () => true),
    };
    const resultat = await balayerConversation(taches, { clientVps, maintenant: MAINTENANT, persister: persistance.persister });
    expect(resultat).toEqual({ replis: 1, recuperees: 1, echecs: 0 });
    const tache = persistance.etat.get(taches[0].id)!;
    expect(tache.etat).toBe("terminee");
    expect(tache.executeur).toBe("vps");
    expect(tache.resultat).toBe("Réponse du VPS");
    expect(tache.dureeMs).toBe(4200);
  });

  it("bail expiré + ouvrier qui retient (en cours) : repli_vps sans résultat", async () => {
    const taches = [creerTache({ locationJusqua: "2026-12-20T09:59:00Z" })];
    const persistance = creerPersistance(taches);
    const clientVps: ClientVps = {
      soumettre: vi.fn(async () => ({ etat: "retenue", resultat: null, erreur: null })),
      purger: vi.fn(async () => true),
    };
    const resultat = await balayerConversation(taches, { clientVps, maintenant: MAINTENANT, persister: persistance.persister });
    expect(resultat).toEqual({ replis: 1, recuperees: 0, echecs: 0 });
    expect(persistance.etat.get(taches[0].id)!.etat).toBe("repli_vps");
  });

  it("REPLI INDISPONIBLE (aucune configuration) : échec honnête, jamais pendre", async () => {
    const taches = [creerTache({ locationJusqua: "2026-12-20T09:59:00Z" })];
    const persistance = creerPersistance(taches);
    const resultat = await balayerConversation(taches, { clientVps: null, maintenant: MAINTENANT, persister: persistance.persister });
    expect(resultat).toEqual({ replis: 0, recuperees: 0, echecs: 1 });
    const tache = persistance.etat.get(taches[0].id)!;
    expect(tache.etat).toBe("echec");
    expect(tache.erreur).toContain("repli VPS indisponible");
  });

  it("OUVRIER INJOIGNABLE : le bail est prolongé, on retente au prochain balayage", async () => {
    const taches = [creerTache({ locationJusqua: "2026-12-20T09:59:00Z" })];
    const persistance = creerPersistance(taches);
    const clientVps: ClientVps = {
      soumettre: vi.fn(async () => null), // panne réseau
      purger: vi.fn(async () => false),
    };
    const resultat = await balayerConversation(taches, { clientVps, maintenant: MAINTENANT, persister: persistance.persister });
    expect(resultat).toEqual({ replis: 0, recuperees: 0, echecs: 0 });
    const tache = persistance.etat.get(taches[0].id)!;
    expect(tache.etat).toBe("en_cours_appareil");
    expect(tache.locationJusqua).toBe("2026-12-20T10:01:00.000Z"); // +60 s de grâce
  });

  it("bail VIVANT : l'appareil a la priorité, AUCUN appel au VPS", async () => {
    const taches = [creerTache({ locationJusqua: "2026-12-20T10:01:00Z" })];
    const persistance = creerPersistance(taches);
    const soumettre = vi.fn(async () => ({ etat: "executee", resultat: null, erreur: null }));
    const clientVps: ClientVps = { soumettre, purger: vi.fn(async () => true) };
    await balayerConversation(taches, { clientVps, maintenant: MAINTENANT, persister: persistance.persister });
    expect(soumettre).not.toHaveBeenCalled();
    expect(persistance.etat.get(taches[0].id)!.etat).toBe("en_cours_appareil");
  });

  it("tâche déjà en repli : le résultat est relu et récupéré ; erreur moteur → échec", async () => {
    const enRepli = creerTache({ etat: "repli_vps", executeur: "vps", locationJusqua: "2026-12-20T09:59:00Z" });
    const persistance = creerPersistance([enRepli]);
    const clientVps: ClientVps = {
      soumettre: vi.fn(async () => ({
        etat: "executee",
        resultat: { texte: "livré après coup", dureeMs: 100 },
        erreur: null,
      })),
      purger: vi.fn(async () => true),
    };
    const resultat = await balayerConversation([enRepli], { clientVps, maintenant: MAINTENANT, persister: persistance.persister });
    expect(resultat.recuperees).toBe(1);
    expect(persistance.etat.get(enRepli.id)!.resultat).toBe("livré après coup");

    // Variante erreur moteur → echec honnête avec raison.
    const enErreur = creerTache({ id: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", etat: "repli_vps", executeur: "vps" });
    const persistanceErreur = creerPersistance([enErreur]);
    const clientErreur: ClientVps = {
      soumettre: vi.fn(async () => ({ etat: "executee", resultat: null, erreur: "timeout moteur" })),
      purger: vi.fn(async () => true),
    };
    const res = await balayerConversation([enErreur], { clientVps: clientErreur, maintenant: MAINTENANT, persister: persistanceErreur.persister });
    expect(res.echecs).toBe(1);
    expect(persistanceErreur.etat.get(enErreur.id)!.erreur).toBe("timeout moteur");
  });

  it("états terminaux : jamais retouchés par le balayage", async () => {
    const livree = creerTache({ etat: "livree", livreeA: "2026-12-20T09:59:00Z" });
    const persistance = creerPersistance([livree]);
    const clientVps: ClientVps = {
      soumettre: vi.fn(async () => ({ etat: "executee", resultat: null, erreur: null })),
      purger: vi.fn(async () => true),
    };
    await balayerConversation([livree], { clientVps, maintenant: MAINTENANT, persister: persistance.persister });
    expect(persistance.persister).not.toHaveBeenCalled();
    expect(persistance.etat.get(livree.id)!.etat).toBe("livree");
  });
});
