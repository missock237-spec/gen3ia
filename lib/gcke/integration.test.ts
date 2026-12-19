import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * TEST D'INTÉGRATION AGENTS — le contrat officiel des agents Gen3ia :
 * contexteCognitif(question) produit un bloc injectable traçable, avec
 * isolation mémoire privée, clôture du contenu externe et avis honnête
 * d'insuffisance. Vérifié sur le pipeline réel (r2fs mémoire).
 */

const r2Objects = new Map<string, { body: Buffer; etag: string }>();
let etagCompteur = 0;

vi.mock("@/lib/storage/r2", () => ({
  getObjectWithEtag: async (key: string) => {
    const hit = r2Objects.get(key);
    if (!hit) return null;
    return { data: hit.body, etag: hit.etag };
  },
  putObjectConditional: async (key: string, body: Uint8Array | Buffer, _ct: string, opts?: { ifMatch?: string; ifNoneMatch?: "*" }) => {
    const existant = r2Objects.get(key);
    if (opts?.ifMatch && (!existant || existant.etag !== opts.ifMatch)) return null;
    if (opts?.ifNoneMatch === "*" && existant) return null;
    const etag = `"w${++etagCompteur}"`;
    r2Objects.set(key, { body: Buffer.from(body), etag });
    return { etag };
  },
  deleteObjectConditional: async (key: string, ifMatch: string) => {
    const existant = r2Objects.get(key);
    if (!existant) return true;
    if (existant.etag !== ifMatch) return false;
    r2Objects.delete(key);
    return true;
  },
  deleteObject: async (key: string) => { r2Objects.delete(key); },
  listObjectsUnderPrefix: async (prefix: string) =>
    [...r2Objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, sizeBytes: 0, updatedAt: new Date().toISOString() })),
  isR2PreconditionFailed: () => false,
}));

import { GckeService } from "@/lib/gcke/service";
import { GckeStore } from "@/lib/gcke/store";
import { déclarerSource } from "@/lib/gcke/acquisition";
import { contexteCognitif } from "@/lib/gcke/integration";
import { mémoriser } from "@/lib/gcke/memory-private";
import type { Source } from "@/lib/gcke/types";

let store: GckeStore;
let service: GckeService;

beforeEach(async () => {
  r2Objects.clear();
  etagCompteur = 0;
  store = new GckeStore();
  service = new GckeService(store);
});

describe("INTÉGRATION AGENTS — contexteCognitif", () => {
  it("produit un bloc traçable avec corroboration, et clôture les extraits", async () => {
    const s1 = await déclarerSource(store, "https://wikipedia-fr.org/photosynthese");
    await store.enregistrerSource({ ...s1, host: "wikipedia-fr.org", fiabiliteMoyenne: 0.9 } as Source);
    const s2 = await déclarerSource(store, "https://science-edu.net/photosynthese");
    await store.enregistrerSource({ ...s2, host: "science-edu.net", fiabiliteMoyenne: 0.8 } as Source);

    const corps = `<html><body><article>
      <p>La photosynthèse est un processus biologique fondamental des plantes vertes.</p>
      <p>La photosynthèse produit de l'oxygène atmosphérique pour la respiration.</p>
    </article></body></html>`;
    const espion = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(corps, { headers: { "content-type": "text/html" } }));
    await service.acquérirEtTraiter(s1.id, s1.url);
    await service.acquérirEtTraiter(s2.id, s2.url);
    espion.mockRestore();

    const bloc = await contexteCognitif("Qu'est-ce que la photosynthèse et comment fonctionne-t-elle ?");
    expect(bloc.texte).not.toBeNull();
    expect(bloc.texte).toContain("CONNAISSANCES_UNIVERSELLES");
    expect(bloc.texte).toContain("SOURCE_EXTERNE");
    expect(bloc.traçabilité.length).toBeGreaterThan(0);
    // Une affirmation partagée par 2 hosts indépendants est corroborée (pas d'avertissement candidat pur).
    const corrigée = bloc.texte!.includes("[corroborated") || bloc.texte!.includes("[verified");
    expect(corrigée).toBe(true);
  });

  it("déclare honnêtement l'insuffisance de preuves sur un sujet inconnu", async () => {
    const bloc = await contexteCognitif("Quelle est la recette du café quantique hypertopologique ?");
    expect(bloc.preuvesInsuffisantes).toBe(true);
    expect(bloc.avertissements.some((a) => a.includes("PREUVES INSUFFISANTES"))).toBe(true);
    expect(bloc.texte).toBeNull();
  });

  it("injecte la mémoire privée isolée à côté du corpus universel", async () => {
    await mémoriser(store, "u1", "semantique", "Mon studio s'appelle Atelier Sud, spécialisé en poterie émaillée.");
    const bloc = await contexteCognitif("Parle-moi de mon studio Atelier Sud", { mémoireUtilisateur: "u1" });
    expect(bloc.texte).toContain("MÉMOIRE_PRIVÉE");
    expect(bloc.texte).toContain("Atelier Sud");
    // Et l'utilisateur u2 n'y a pas accès (testé aussi dans memory-private).
    const bloc2 = await contexteCognitif("Parle-moi de mon studio Atelier Sud");
    expect(bloc2.texte ?? "").not.toContain("MÉMOIRE_PRIVÉE");
  });
});
