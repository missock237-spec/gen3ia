/* ------------------------------------------------------------------ */
/* TESTS LIVRAISON ARRIÈRE-PLAN — le résultat d'une tâche « terminee »  */
/* est écrit DANS le fil (appendMessage réel sur R2 mocké), la tâche     */
/* devient « livree » et la purge VPS est demandée. Conversation absente */
/* → annulation + purge (jamais de résultat orphelin rétentionné).       */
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

// Miroir vectoriel : jamais de réseau dans les tests.
vi.mock("@/lib/chat/vector-index", () => ({
  indexConversationMessage: vi.fn(async () => true),
  purgeConversationVectors: vi.fn(async () => true),
}));

// La purge VPS est un DOUBLE de test : le contrat vérifié ici est
// « livree ⇒ purge demandée » (le comportement réseau réel de l'ouvrier
// est testé dans ouvrier-vps.test.ts).
const purgerSiConfigure = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/arriere-plan/purge-vps", () => ({ purgerSiConfigure }));

import { createConversation, listMessages } from "@/lib/chat/repository";

import { obtenirTache, soumettreTache, transitionnerTache } from "./entrepot";
import { livrerTerminees, texteLivre } from "./livraison";

const UID = "utilisateur-a";
const CONV = "conv-x";

beforeEach(() => {
  r2State.store.clear();
  purgerSiConfigure.mockClear();
});

function tacheTermineeVps(id: string): Parameters<typeof livrerTerminees>[2][number] {
  return {
    id,
    conversationId: CONV,
    question: "Résume le dossier.",
    idempotenceHash: "empreinte",
    createdAt: "2026-12-20T09:58:00Z",
    updatedAt: "2026-12-20T10:02:00Z",
    locationJusqua: "2026-12-20T09:59:00Z",
    etat: "terminee",
    executeur: "vps",
    resultat: "Voici la synthèse demandée.",
    dureeMs: 5000,
    erreur: null,
    livreeA: null,
  };
}

describe("livraison — le résultat revient dans la conversation", () => {
  it("tâche terminee (VPS) : message assistant écrit, tâche livree, purge demandée", async () => {
    const conversation = await createConversation(UID, "Test arrière-plan");
    const soumise = await soumettreTache({
      uid: UID,
      conversationId: conversation.id,
      question: "Résume le dossier.",
      idempotenceKey: "livraison-1",
    });
    expect(soumise.ok).toBe(true);
    if (!soumise.ok) return;
    // Chemin d'états valide : repli_vps (le VPS exécute) → terminee.
    await transitionnerTache(UID, soumise.tache.id, { vers: "repli_vps", patch: { executeur: "vps" } });
    await transitionnerTache(UID, soumise.tache.id, {
      vers: "terminee",
      patch: { resultat: "Voici la synthèse demandée.", dureeMs: 5000 },
    });

    const resultat = await livrerTerminees(UID, conversation.id, [
      (await obtenirTache(UID, soumise.tache.id))!,
    ]);
    expect(resultat.livrees).toBe(1);
    expect(resultat.ids).toEqual([soumise.tache.id]);
    // MANDAT : dès la livraison, la purge VPS est demandée.
    expect(purgerSiConfigure).toHaveBeenCalledWith(soumise.tache.id);

    const messages = await listMessages(UID, conversation.id);
    const dernier = messages.at(-1);
    expect(dernier?.role).toBe("assistant");
    expect(dernier?.content).toContain("Voici la synthèse demandée.");
    expect(dernier?.content).toContain("arrière-plan");
    expect(dernier?.content).toContain("supprimées du serveur de relais");

    const tache = await obtenirTache(UID, soumise.tache.id);
    expect(tache?.etat).toBe("livree");
    expect(tache?.livreeA).not.toBeNull();
  });

  it("une tâche déjà livrée n'est JAMAIS livrée deux fois (état du dépôt fait foi)", async () => {
    const conversation = await createConversation(UID);
    const soumise = await soumettreTache({
      uid: UID,
      conversationId: conversation.id,
      question: "q",
      idempotenceKey: "livraison-doublon",
    });
    if (!soumise.ok) return;
    await transitionnerTache(UID, soumise.tache.id, { vers: "repli_vps", patch: { executeur: "vps" } });
    await transitionnerTache(UID, soumise.tache.id, {
      vers: "terminee",
      patch: { resultat: "unique", dureeMs: 10 },
    });
    // Objet PÉRIMÉ volontairement (état « terminee » malgré la livraison) :
    // la relecture du dépôt dans livrerTerminees doit prévaloir.
    const tachePerimee = { ...(await obtenirTache(UID, soumise.tache.id))! };
    const premiere = await livrerTerminees(UID, conversation.id, [tachePerimee]);
    expect(premiere.livrees).toBe(1);
    const quantiteApresPremiere = (await listMessages(UID, conversation.id)).length;
    // Second appel avec le MÊME objet périmé : aucune seconde livraison.
    const seconde = await livrerTerminees(UID, conversation.id, [tachePerimee]);
    expect(seconde.livrees).toBe(0);
    expect((await listMessages(UID, conversation.id)).length).toBe(quantiteApresPremiere);
  });

  it("CONVERSATION ABSENTE : annulation + purge — aucun résultat orphelin rétentionné", async () => {
    // La conversation n'a jamais été créée : appendMessage lèvera.
    const soumise = await soumettreTache({
      uid: UID,
      conversationId: "conversation-inexistante",
      question: "q",
      idempotenceKey: "livraison-orphan",
    });
    expect(soumise.ok).toBe(true);
    if (!soumise.ok) return;
    await transitionnerTache(UID, soumise.tache.id, { vers: "repli_vps", patch: { executeur: "vps" } });
    await transitionnerTache(UID, soumise.tache.id, {
      vers: "terminee",
      patch: { resultat: "résultat orphelin", dureeMs: 10 },
    });
    const tache = (await obtenirTache(UID, soumise.tache.id))!;
    const resultat = await livrerTerminees(UID, "conversation-inexistante", [tache]);
    expect(resultat.livrees).toBe(0);
    const finale = await obtenirTache(UID, soumise.tache.id);
    expect(finale?.etat).toBe("annulee");
    expect(purgerSiConfigure).toHaveBeenCalledWith(soumise.tache.id);
  });

  it("texteLivre : provenance honnête (vps vs appareil) et durée", () => {
    const vps = texteLivre(tacheTermineeVps("9f1c7f9e-0b3c-4a2d-8c1f-2e5d6b7a8f90"));
    expect(vps).toContain("relais serveur");
    expect(vps).toContain("5.0 s");
    const appareil = texteLivre({
      ...tacheTermineeVps("9f1c7f9e-0b3c-4a2d-8c1f-2e5d6b7a8f90"),
      executeur: "appareil",
    });
    expect(appareil).toContain("(appareil)");
    expect(appareil).not.toContain("relais serveur");
  });
});
