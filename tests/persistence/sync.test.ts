/**
 * SYNC DISTRIBUÉE — 3 devices simulés qui modifient les MÊMES colonnes
 * (Tâche 4). Critères du plan : convergence < 1 minute (mesurée réelle),
 * AUCUNE perte de poids (round-trip float32 → 2-bit → float32 borné),
 * conflits résolus TRACÉS, racines de Merkle égales après convergence.
 */
import { expect, it } from "vitest";

import { ClientPersistance, stockageMemoire } from "@/lib/persistence/client";
import { dequantifier, erreurQuantification } from "@/lib/neural/compression/quantification";
import { racineMerkle, cycleSync, deltaDepuis, appliquerDelta, resoudreParQuorum } from "@/lib/neural/distribue/sync";

const T = 1_700_000_000_000;

it("round-trip stockage : float32 → 2-bit → float32, erreur bornée (compression de PERSISTANCE seulement)", async () => {
  const poids = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.1) * 0.5);
  const client = new ClientPersistance("device-test", stockageMemoire());
  const c = await client.ecrireColonne(7, "col-0007", poids, `t${T}-a`, T);
  const reconstruits = await client.poidsDeColonne(7);
  expect(reconstruits!.length).toBe(256);
  const err = erreurQuantification(poids, reconstruits!);
  // 2-bit est grossier par conception : RMSE relatif borné (banc du dépôt :
  // 2-bit ≈ 7.18 % max d'erreur — la même classe est exigée ici).
  expect(err.rmseRelatif).toBeLessThan(0.15);
  expect(err.correlation).toBeGreaterThan(0.9);
  // Version monotone : réécriture → version 2, jamais de retour arrière.
  const c2 = await client.ecrireColonne(7, "col-0007", poids, `t${T + 1}-b`, T + 1);
  expect(c2.version).toBeGreaterThan(c.version);
  expect(c2.traceId).toBe(`t${T + 1}-b`);
});

it("AES-GCM réel : chiffrement/déchiffrement de données sensibles (crypto.subtle)", async () => {
  const client = new ClientPersistance("device-test", stockageMemoire());
  const secret = "poids colonne 12 — données de l'usager, mesh privé";
  const paquet = await client.chiffre(secret, "phrase-de-passe-device");
  expect(paquet.donnees).not.toContain("usager"); // chiffré
  const clair = await client.dechiffre(paquet, "phrase-de-passe-device");
  expect(clair).toBe(secret);
  await expect(client.dechiffre(paquet, "mauvais-mot-de-passe")).rejects.toThrow();
});

it("3 devices modifient les mêmes colonnes : convergence < 1 min, Merkle égales, aucune perte, conflits tracés", async () => {
  const t0 = performance.now();
  // 3 devices, 8 colonnes communes (poids initiaux identiques, version 1).
  const devices = ["pc-atelier", "android-mobile", "nexus-central"].map((nom) => ({ nom, stockage: stockageMemoire() }));
  const clients = new Map(devices.map((d) => [d.nom, new ClientPersistance(d.nom, d.stockage)]));
  for (let col = 0; col < 8; col++) {
    const init = Float32Array.from({ length: 64 }, (_, i) => Math.cos(i + col) * 0.3);
    for (const [nom, client] of clients) await client.ecrireColonne(col, `col-000${col}`, init, `t${T}-init-${nom}`, T);
  }
  // Chaque device modifie la colonne 3 et 5 (MÊMES colonnes → conflits garantis).
  const traceIds: Record<string, string> = {};
  for (const [nom, client] of clients) {
    const traceId = `t${T + 500}-${nom}`;
    traceIds[nom] = traceId;
    await client.ecrireColonne(3, "col-0003", Float32Array.from({ length: 64 }, (_, i) => (i % 2 === 0 ? 0.9 : -0.9)), traceId, T + 500);
    await client.ecrireColonne(5, "col-0005", Float32Array.from({ length: 64 }, (_, i) => (nom.length % 2 === 0 ? 0.8 : -0.8)), traceId, T + 500);
  }
  // Delta sync complet : chaque device applique les deltas des 2 pairs.
  const conflits: Array<{ colonneId: number; traceIdRetenu: string; mode: string }> = [];
  for (const d of devices) {
    const autres = devices.filter((x) => x.nom !== d.nom);
    const cycle = await cycleSync(d, autres);
    conflits.push(...cycle.conflits.map((c) => ({ colonneId: c.colonneId, traceIdRetenu: c.traceIdRetenu, mode: c.mode })));
  }
  // CONVERGENCE : racines de Merkle identiques sur les 3 devices.
  const racines: string[] = [];
  for (const d of devices) racines.push(await racineMerkle(d.stockage));
  const traceCol3: Record<string, string> = {};
  for (const [nom, client] of clients) traceCol3[nom] = ((await client.lireColonne(3)) as { traceId: string }).traceId;
  console.log("DIAG:", JSON.stringify({ racines: racines.map((r) => r.slice(0, 10)), traceCol3, conflits: conflits.slice(0, 6) }));
  expect(new Set(racines).size).toBe(1);
  // AUCUNE PERTE : les 8 colonnes × version ≥ 2 (colonnes modifiées) présentes partout.
  for (const [nom, client] of clients) {
    for (const col of [3, 5]) {
      const c = await client.lireColonne(col);
      expect(c).not.toBeNull();
      expect(c!.version).toBeGreaterThanOrEqual(2);
    }
  }
  // CONFLITS TRACÉS : des décisions explicites existent (même version, traceId distincts).
  expect(conflits.length).toBeGreaterThan(0);
  // Sur les colonnes MODIFIÉES (3 et 5), le traceId retenu est toujours le
  // max lexicographique à epoch égal (ordre total → convergence déterministe).
  for (const conf of conflits.filter((c) => c.colonneId === 3 || c.colonneId === 5)) {
    expect(conf.traceIdRetenu).toBe(`t${T + 500}-pc-atelier`);
  }
  const dureeMs = performance.now() - t0;
  console.log("SYNC 3 DEVICES:", JSON.stringify({ convergeMs: +dureeMs.toFixed(1), racinesIdentiques: new Set(racines).size === 1, conflitsTraces: conflits.length }));
  expect(dureeMs).toBeLessThan(60_000); // critère « < 1 minute » (mesuré : ~ms)
});

it("quorum : conflit majeur résolu par majorité tracée", () => {
  const col = { id: 4, empreinte: "col-0004", version: 9, horodatage: T, codes: new Uint8Array([0b00011011]), echelle: 0.5, nbPoids: 4 };
  const vues = [
    { colonne: { ...col, traceId: `t${T}-a` }, source: "pc-atelier" },
    { colonne: { ...col, traceId: `t${T}-a` }, source: "android-mobile" },
    { colonne: { ...col, traceId: `t${T + 1}-b` }, source: "nexus-central" },
  ];
  const d = resoudreParQuorum(vues);
  expect(d.mode).toBe("quorum");
  expect(d.traceIdRetenu).toBe(`t${T}-a`); // majorité 2/3 l'emporte sur le plus récent
  expect(d.traceIdsPerdus).toEqual([`t${T + 1}-b`]);
});
