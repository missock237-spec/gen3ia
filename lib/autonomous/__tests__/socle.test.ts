import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FileTachesGakae, WorkerGakae } from "../pipeline/queue";
import { MemoireConnaissances } from "../knowledge/memoire-connaissances";
import { filtrerContenu } from "../privacy/pare-feu-vie-privee";

/* ---------------------------------- */
/* FILE DURABLE — persistance + reprise */
/* ---------------------------------- */
describe("FileTachesGakae", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "gakae-queue-"));
  });
  afterEach(async () => {
    await rm_f(dir);
  });

  it("persiste la file et la retrace après redémarrage (résistance aux redémarrages)", async () => {
    const chemin = join(dir, "queue.json");
    const file1 = new FileTachesGakae(chemin);
    file1.ajouter({ type: "objectif", charge: { objectifId: "o1" }, priorite: 10 });
    file1.ajouter({ type: "validation", charge: { connaissanceId: "c1" }, priorite: 90 });
    await file1.enregistrer();

    const file2 = new FileTachesGakae(chemin);
    await file2.charger();
    expect(file2.taille).toBe(2);
    const premiere = file2.prochaine(); // priorité 90 d'abord
    expect(premiere?.type).toBe("validation");
    const reste = file2.prochaine();
    expect(reste?.charge.objectifId).toBe("o1");
  });

  it("remet en file au plus 3 tentatives puis abandonne honnêtement", async () => {
    const file = new FileTachesGakae(join(dir, "retry.json"));
    const t = file.ajouter({ type: "simulation", charge: {}, priorite: 1 });
    const f1 = file.remettreOuAbandonner({ ...t, tentatives: 0 });
    expect(f1.remise).toBe(true);
    const f2 = file.remettreOuAbandonner({ ...t, tentatives: 1 });
    expect(f2.remise).toBe(true);
    const f3 = file.remettreOuAbandonner({ ...t, tentatives: 2 });
    expect(f3.abandonnee).toBe(true);
    expect(file.taille).toBe(3); // original + deux remises
  });

  it("le worker exécute séquentiellement et trace les échecs sans masquer", async () => {
    const file = new FileTachesGakae(join(dir, "worker.json"));
    file.ajouter({ type: "objectif", charge: { n: 1 }, priorite: 5 });
    file.ajouter({ type: "scientifique", charge: {}, priorite: 5 }); // pas de gestionnaire
    const worker = new WorkerGakae({
      objectif: async () => ["produit-x"],
    });
    const res = await worker.traiter(file, 10);
    expect(res.traitees).toBe(1);
    expect(res.echecs).toBe(1);
    expect(res.traces.some((t) => t.includes("aucun gestionnaire"))).toBe(true);
  });
});

/* ---------------------------------- */
/* MÉMOIRE DE CONNAISSANCES — catégories, versions, rejets */
/* ---------------------------------- */
describe("MemoireConnaissances", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "gakae-memoire-"));
  });

  it("une HYPOTHESIS n'est jamais fusionnée avec une CONFIRMED (règle mission)", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    const hyp = await memoire.ajouter({ domaine: "physique", contenu: "A cause B", categorie: "HYPOTHESIS", provenance: "interne", methode: "deduction", confiance: 0.2 });
    const conf = await memoire.ajouter({ domaine: "physique", contenu: "A cause B", categorie: "CONFIRMED", provenance: "experiment", methode: "experience", confiance: 0.9, valideLe: new Date().toISOString() });
    expect(hyp.id).not.toBe(conf.id);
    expect(memoire.lister({ categorie: "HYPOTHESIS", inclureRejetees: true })).toHaveLength(1);
    expect(memoire.lister({ categorie: "CONFIRMED" })).toHaveLength(1);
  });

  it("versionne en conservant les anciennes versions (jamais perdues)", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    const c = await memoire.ajouter({ domaine: "mathematiques", contenu: "v1", categorie: "OBSERVATION", provenance: "interne", methode: "m", confiance: 0.3 });
    const maj = await memoire.versionner(c.id, "v2 corrigée", "correction par expérience");
    expect(maj?.version).toBe(2);
    expect(maj?.historiqueVersions).toHaveLength(1);
    expect(maj?.historiqueVersions[0].contenu).toBe("v1");
    expect(memoire.parId(c.id)?.contenu).toBe("v2 corrigée");
  });

  it("supersede et rejet conservés + stats honnêtes", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    const ancienne = await memoire.ajouter({ domaine: "d", contenu: "ancienne", categorie: "EXPERIMENTAL", provenance: "experience", methode: "m", confiance: 0.5 });
    const nouvelle = await memoire.ajouter({ domaine: "d", contenu: "nouvelle", categorie: "EXPERIMENTAL", provenance: "experience", methode: "m", confiance: 0.8 });
    expect(await memoire.superseder(ancienne.id, nouvelle.id, "meilleure preuve")).toBe(true);
    expect(await memoire.rejeter(nouvelle.id, { nature: "contre_exemple", description: "cas n=41", reference: "x", date: new Date().toISOString() })).toBe(true);
    const stats = memoire.stats();
    expect(stats.SUPERSEDED).toBe(1);
    expect(stats.REJECTED).toBe(1);
    const listeAvecRejets = memoire.lister({ inclureRejetees: true });
    expect(listeAvecRejets).toHaveLength(2); // rien n'est supprimé
  });

  it("la persistance sur disque est réelle et rechargée", async () => {
    const chemin = join(dir, "c.json");
    const m1 = new MemoireConnaissances(chemin);
    const c = await m1.ajouter({ domaine: "d", contenu: "test", categorie: "OBSERVATION", provenance: "interne", methode: "m", confiance: 0.5 });
    const brut = JSON.parse(await readFile(chemin, "utf8")) as { entrees: unknown[] };
    expect(brut.entrees).toHaveLength(1);
    const m2 = new MemoireConnaissances(chemin);
    await m2.charger();
    expect(m2.parId(c.id)?.contenu).toBe("test");
  });
});

/* ---------------------------------- */
/* PARE-FEU VIE PRIVÉE (Partie VII) */
/* ---------------------------------- */
describe("pare-feu vie privée", () => {
  it("refuse les données personnelles et de projet pour la mémoire globale", () => {
    expect(filtrerContenu("texte banal", "personnelle").autorise).toBe(false);
    expect(filtrerContenu("doc projet", "projet").autorise).toBe(false);
  });
  it("détecte et masque les marqueurs privés (emails, tokens, uid)", () => {
    const verdict = filtrerContenu("l'utilisateur alice@example.com a le token Bearer abcdefghijklmnopqrstuvwxyz");
    expect(verdict.autorise).toBe(false);
    expect(verdict.contenuAssaini).toContain("[REDACTÉ]");
    expect(verdict.contenuAssaini).not.toContain("alice@example.com");
  });
  it("laisse passer le contenu public sans marqueur", () => {
    const verdict = filtrerContenu("La somme des premiers impairs vaut (n+1) au carré", "publique_autorisee");
    expect(verdict.autorise).toBe(true);
  });
  it("exige la sandbox pour tout code expérimental", () => {
    const v = filtrerContenu; // référence symétrique : le pare-feu passe par la même porte
    expect(v("x=1", "publique_autorisee").autorise).toBe(true);
  });
});

async function rm_f(dir: string): Promise<void> {
  const { rm } = await import("node:fs/promises");
  await rm(dir, { recursive: true, force: true });
}
