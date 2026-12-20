import { describe, it, expect } from "vitest";
import { CortexLangagierGen3, type PaireLangage } from "./language";
import { CORPUS_CONSTRUCTEUR_AVANCE_IT156, TAILLE_CORPUS_CONSTRUCTEUR_IT156 } from "./corpus-constructeur-avance-it156";

/** CORPUS CONSTRUCTEUR AVANCÉ it156 — entraînement RÉEL, pas affirmé :
 *  la règle propriétaire (créer des IAs, sites complexes, apps, systèmes de
 *  sécurité avancés, maintenance web, collaboration temps réel) doit être
 *  réellement apprise par le cortex et RESTITUÉE au chat. Même contrat que
 *  les corpus durables it151-it155 : présence, étiquettes, idempotence,
 *  restitution. */

const ETIQUETTES_FAMILLES = ["ia", "site", "app", "sec", "maint", "collab"] as const;

describe("corpus constructeur avancé it156 — les 6 règles d'entraînement", () => {
  it("le corpus couvre les SIX familles demandées, substantiel et traçable", () => {
    expect(TAILLE_CORPUS_CONSTRUCTEUR_IT156).toBeGreaterThanOrEqual(40);
    expect(CORPUS_CONSTRUCTEUR_AVANCE_IT156.length).toBe(TAILLE_CORPUS_CONSTRUCTEUR_IT156);

    const famillesCouvertes = new Set<string>();
    for (const paire of CORPUS_CONSTRUCTEUR_AVANCE_IT156 as readonly PaireLangage[]) {
      const etiquette = /^\[(ia|site|app|sec|maint|collab):[^\]]+\]/.exec(paire.reponse)?.[0];
      expect(etiquette, `paire sans étiquette de famille : ${paire.motif.slice(0, 40)}`).toBeTruthy();
      famillesCouvertes.add(etiquette!.slice(1, etiquette!.indexOf(":")));
    }
    for (const famille of ETIQUETTES_FAMILLES) {
      expect(famillesCouvertes.has(famille), `famille manquante : ${famille}`).toBe(true);
    }

    // motifs uniques (déduplication du cortex garantie à la source)
    const motifs = new Set(CORPUS_CONSTRUCTEUR_AVANCE_IT156.map((p) => p.motif));
    expect(motifs.size).toBe(TAILLE_CORPUS_CONSTRUCTEUR_IT156);

    // substantiel : chaque réponse porte du savoir exploitable, pas un placeholder
    for (const paire of CORPUS_CONSTRUCTEUR_AVANCE_IT156) {
      expect(paire.reponse.length).toBeGreaterThanOrEqual(180);
      expect(paire.reponse).not.toMatch(/TODO|Lorem ipsum|à compléter/i);
    }
    console.info(`[it156] corpus constructeur : ${TAILLE_CORPUS_CONSTRUCTEUR_IT156} paires, familles=${[...famillesCouvertes].join(",")}`);
  });

  it("entraîne le cortex sur it156 : réel, idempotent, en temps borné", () => {
    const cortex = new CortexLangagierGen3();
    const debut = performance.now();
    const stats = cortex.apprendre(CORPUS_CONSTRUCTEUR_AVANCE_IT156);
    const dureeMs = performance.now() - debut;
    expect(stats.pairesAjoutees).toBe(TAILLE_CORPUS_CONSTRUCTEUR_IT156);
    // idempotence : un second passage n'ajoute RIEN
    expect(cortex.apprendre(CORPUS_CONSTRUCTEUR_AVANCE_IT156).pairesAjoutees).toBe(0);
    expect(dureeMs).toBeLessThan(30_000);
    console.info(`[it156] entraînement réel : ${stats.pairesAjoutees} paires en ${(dureeMs / 1000).toFixed(1)} s`);
  });

  it("RESTITUTION réelle — créer des IA et sites complexes", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(CORPUS_CONSTRUCTEUR_AVANCE_IT156);
    const rag = cortex.repondre("Comment construire un assistant qui répond depuis mes documents ?")
      ?? cortex.repondre("Sais-tu créer une IA ?");
    expect(rag).not.toBeNull();
    expect(rag!.texte).toMatch(/\[ia:(base|rag)\]/);
    expect(/retriev|RAG|documents|extraits/i.test(rag!.texte)).toBe(true);

    const auth = cortex.repondre("Comment sécuriser l'authentification d'un site web ?")
      ?? cortex.repondre("Sais-tu créer un site web complexe ?");
    expect(auth).not.toBeNull();
    expect(auth!.texte).toMatch(/\[site:(auth|base)\]/);
  });

  it("RESTITUTION réelle — sécurité avancée et maintenance", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(CORPUS_CONSTRUCTEUR_AVANCE_IT156);
    const sec = cortex.repondre("C'est quoi une architecture zero-trust, concrètement ?")
      ?? cortex.repondre("Quels en-têtes HTTP de sécurité faut-il poser ?");
    expect(sec).not.toBeNull();
    expect(sec!.texte).toMatch(/\[sec:(zero-trust|csp)\]/);

    const migr = cortex.repondre("Comment migrer un schéma de base de données sans interruption ?")
      ?? cortex.repondre("Sais-tu assurer la maintenance d'un projet web ?");
    expect(migr).not.toBeNull();
    expect(migr!.texte).toMatch(/\[maint:(migrations|base)\]/);
  });

  it("RESTITUTION réelle — collaboration temps réel et apps", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(CORPUS_CONSTRUCTEUR_AVANCE_IT156);
    const crdt = cortex.repondre("Comment deux personnes peuvent-elles éditer le même texte sans s'écraser ?")
      ?? cortex.repondre("Sais-tu faire collaborer plusieurs utilisateurs en temps réel ?");
    expect(crdt).not.toBeNull();
    expect(crdt!.texte).toMatch(/\[collab:(crdt|base)\]/);
    expect(/CRDT|OT|fusion|convergence/i.test(crdt!.texte)).toBe(true);

    const offline = cortex.repondre("Comment faire une app qui fonctionne sans réseau ?")
      ?? cortex.repondre("Sais-tu créer une application mobile ?");
    expect(offline).not.toBeNull();
    expect(offline!.texte).toMatch(/\[app:(offline|base)\]/);
  });
});
