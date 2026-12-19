/* ------------------------------------------------------------------ */
/* TESTS ENTREPÔT ARRIÈRE-PLAN — persistance R2 mockée en mémoire       */
/* (pattern dépôt) : idempotence, plafond d'activité, machine à états   */
/* verrouillée, ownership par uid, bail appareil.                       */
/* ------------------------------------------------------------------ */
import { beforeEach, describe, expect, it, vi } from "vitest";

const r2State = vi.hoisted(() => ({
  store: new Map<string, Buffer>(),
}));

vi.mock("@/lib/storage/r2", () => ({
  putObject: async (options: { key: string; body: Uint8Array | Buffer }) => {
    r2State.store.set(options.key, Buffer.from(options.body));
  },
  downloadFromR2: async (key: string, maxBytes?: number) => {
    const body = r2State.store.get(key);
    if (!body) {
      const error = new Error("The specified key does not exist.");
      error.name = "NoSuchKey";
      (error as unknown as { $metadata: { httpStatusCode: number } }).$metadata = { httpStatusCode: 404 };
      throw error;
    }
    if (typeof maxBytes === "number" && body.byteLength > maxBytes) {
      throw new Error("R2 object exceeds configured read limit");
    }
    return Buffer.from(body);
  },
  deleteObject: async (key: string) => {
    r2State.store.delete(key);
  },
  deleteFromR2: async (key: string) => {
    r2State.store.delete(key);
  },
  listObjectsUnderPrefix: async (prefix: string, maxResults?: number) => {
    return [...r2State.store.keys()]
      .filter((key) => key.startsWith(prefix))
      .sort()
      .slice(0, maxResults ?? 500)
      .map((key) => ({
        key,
        sizeBytes: r2State.store.get(key)!.length,
        updatedAt: new Date(0).toISOString(),
      }));
  },
}));

import {
  listerTaches,
  obtenirTache,
  ouvrirOuRenouvelerBail,
  soumettreTache,
  supprimerTache,
  transitionnerTache,
} from "./entrepot";

const UID = "utilisateur-a";
const UID_AUTRE = "utilisateur-b";
const CONV = "conversation-1";

function soumettre(cle: string, question = "Fais une synthèse du document.", conversationId = CONV) {
  return soumettreTache({
    uid: UID,
    conversationId,
    question,
    idempotenceKey: cle,
  });
}

beforeEach(() => {
  r2State.store.clear();
});

describe("entrepôt — numéros d'ordre d'envoi (session 12, file d'orchestre)", () => {
  it("séquences MONOTONES par utilisateur : 3 soumissions → 1, 2, 3", async () => {
    const a = await soumettre("cle-seq-1");
    const b = await soumettre("cle-seq-2");
    const c = await soumettre("cle-seq-3");
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (a.ok && b.ok && c.ok) {
      expect(a.tache.sequence).toBe(1);
      expect(b.tache.sequence).toBe(2);
      expect(c.tache.sequence).toBe(3);
    }
  });

  it("l'IDEMPOTENCE ne consomme PAS de numéro (re-soumission = même séquence)", async () => {
    const premier = await soumettre("cle-seq-idem");
    const second = await soumettre("cle-seq-idem"); // même clé
    const suivant = await soumettre("cle-seq-apres");
    expect(premier.ok && second.ok && suivant.ok).toBe(true);
    if (premier.ok && second.ok && suivant.ok) {
      expect(second.tache.sequence).toBe(premier.tache.sequence);
      expect(suivant.tache.sequence).toBe(premier.tache.sequence + 1);
    }
  });

  it("ISOLATION : un autre utilisateur repart à la séquence 1 (compteurs indépendants)", async () => {
    const premier = await soumettre("cle-iso-1");
    const autre = await soumettreTache({
      uid: UID_AUTRE,
      conversationId: CONV,
      question: "Tâche d'un autre compte.",
      idempotenceKey: "cle-iso-autre-1",
    });
    expect(premier.ok && autre.ok).toBe(true);
    if (premier.ok && autre.ok) {
      expect(premier.tache.sequence).toBe(1);
      expect(autre.tache.sequence).toBe(1); // compteur propre à l'utilisateur
    }
  });
});

describe("entrepôt — soumission et idempotence", () => {
  it("soumission : la tâche est persistée et relisible (ownership)", async () => {
    const resultat = await soumettre("cle-soumission-1");
    expect(resultat.ok).toBe(true);
    if (!resultat.ok) return;
    const lue = await obtenirTache(UID, resultat.tache.id);
    expect(lue?.question).toBe("Fais une synthèse du document.");
    expect(lue?.etat).toBe("en_attente_appareil");
    // Bail initial : le repli devient dû même si l'appareil ne claim jamais.
    expect(lue?.locationJusqua).not.toBeNull();
  });

  it("IDEMPOTENCE : la même clé renvoie la MÊME tâche, jamais une seconde", async () => {
    const premier = await soumettre("cle-idempotence-1");
    const second = await soumettre("cle-idempotence-1");
    expect(premier.ok && second.ok).toBe(true);
    if (premier.ok && second.ok) {
      expect(second.dupliquee).toBe(true);
      expect(second.tache.id).toBe(premier.tache.id);
    }
  });

  it("questions invalides refusées honnêtement (vide, trop longue, clé trop courte)", async () => {
    expect((await soumettre("cle-question-vide", "")).ok).toBe(false);
    expect((await soumettre("cle-question-trop-longue", "q".repeat(20_001))).ok).toBe(false);
    const courte = await soumettreTache({
      uid: UID,
      conversationId: CONV,
      question: "ok",
      idempotenceKey: "1234567", // < 8
    });
    expect(courte.ok).toBe(false);
  });

  it("PLAFOND d'activité : au-delà de 20 tâches actives, refus honnête", async () => {
    for (let i = 0; i < 20; i += 1) {
      const resultat = await soumettre(`cle-plafond-${i}`);
      expect(resultat.ok).toBe(true);
    }
    const vingtEtUnieme = await soumettre("cle-plafond-20");
    expect(vingtEtUnieme).toMatchObject({ ok: false, raison: "plafond_taches" });
    // Une tâche terminée libère la capacité : les terminaux ne comptent pas.
    const premiere = await soumettre("cle-plafond-0");
    if (premiere.ok) {
      await transitionnerTache(UID, premiere.tache.id, { vers: "echec", patch: { erreur: "x" } });
    }
    const encore = await soumettre("cle-plafond-20");
    expect(encore.ok).toBe(true);
  });
});

describe("entrepôt — bail appareil et machine à états", () => {
  it("bail : en_attente → en_cours (heartbeat) ; le VPS ne prendra pas la main", async () => {
    const resultat = await soumettre("cle-bail-appareil-1");
    if (!resultat.ok) return;
    const baille = await ouvrirOuRenouvelerBail(UID, resultat.tache.id, new Date("2026-12-20T10:00:00Z"));
    expect(baille?.etat).toBe("en_cours_appareil");
    expect(baille?.locationJusqua).toBe("2026-12-20T10:01:00.000Z"); // délai 60 s
  });

  it("transitions INTERDITES refusées (null) : pas de saut d'état", async () => {
    const resultat = await soumettre("cle-etats-1");
    if (!resultat.ok) return;
    // en_attente_appareil → livree est interdit (il faut passer par terminee).
    const saut = await transitionnerTache(UID, resultat.tache.id, {
      vers: "livree",
      patch: { livreeA: "2026-12-20T10:00:00Z" },
    });
    expect(saut).toBeNull();
    // Terminee → echec est interdit aussi.
    await transitionnerTache(UID, resultat.tache.id, { vers: "echec", patch: { erreur: "x" } });
    const echecDouble = await transitionnerTache(UID, resultat.tache.id, {
      vers: "echec",
      patch: { erreur: "x" },
    });
    expect(echecDouble).toBeNull();
  });

  it("chemin complet appareil : terminee → livree", async () => {
    const resultat = await soumettre("cle-appareil-1");
    if (!resultat.ok) return;
    await ouvrirOuRenouvelerBail(UID, resultat.tache.id);    const terminee = await transitionnerTache(UID, resultat.tache.id, {
      vers: "terminee",
      patch: { executeur: "appareil" },
    });
    expect(terminee?.etat).toBe("terminee");
    const livree = await transitionnerTache(UID, resultat.tache.id, {
      vers: "livree",
      patch: { livreeA: "2026-12-20T10:00:00Z" },
    });
    expect(livree?.etat).toBe("livree");
  });
});

describe("entrepôt — ownership et cycle de vie", () => {
  it("la tâche d'un AUTRE utilisateur est indiscernable d'une absente", async () => {
    const resultat = await soumettre("cle-ownership-1");
    if (!resultat.ok) return;
    expect(await obtenirTache(UID_AUTRE, resultat.tache.id)).toBeNull();
    // Le bail d'autrui échoue aussi (404 côté route).
    expect(await ouvrirOuRenouvelerBail(UID_AUTRE, resultat.tache.id)).toBeNull();
    // La transition d'autrui ne touche rien.
    expect(
      await transitionnerTache(UID_AUTRE, resultat.tache.id, { vers: "echec", patch: {} }),
    ).toBeNull();
    expect((await obtenirTache(UID, resultat.tache.id))?.etat).toBe("en_attente_appareil");
  });

  it("listerTaches filtre par conversation et tri du plus récent", async () => {
    await soumettre("cle-liste-1", "q1", "conv-1");
    await soumettre("cle-liste-2", "q2", "conv-2");
    const conv1 = await listerTaches(UID, "conv-1");
    expect(conv1).toHaveLength(1);
    expect(conv1[0].question).toBe("q1");
    const toutes = await listerTaches(UID);
    expect(toutes).toHaveLength(2);
    expect(toutes[0].createdAt >= toutes[1].createdAt).toBe(true);
  });

  it("supprimerTache : la tâche ET l'index d'idempotence disparaissent", async () => {
    const resultat = await soumettre("cle-suppr-1");
    if (!resultat.ok) return;
    expect(await supprimerTache(UID, resultat.tache.id)).toBe(true);
    expect(await obtenirTache(UID, resultat.tache.id)).toBeNull();
    // La clé d'idempotence est libérée : une nouvelle soumission est possible.
    const rejouee = await soumettre("cle-suppr-1");
    expect(rejouee.ok && rejouee.dupliquee).toBe(false);
  });
});
