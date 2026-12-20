/* -------------------------------------------------------------------- */
/* TESTS BOUCLIER — simulation d'attaques réelles contre chaque couche   */
/* (session 14). Chaque test reproduit un vecteur d'attaque concret et    */
/* prouve la réponse du bouclier.                                        */
/* -------------------------------------------------------------------- */
import { beforeEach, describe, expect, it } from "vitest";

import { examinerBouclier } from "./bouclier";
import { depisterEntree } from "./depistage";
import {
  autoriserTentative,
  noterEchec,
  noterSucces,
  reinitialiserBruteForce,
} from "./garde-bruteforce";
import {
  estInterdit,
  instantaneInterdictions,
  leverInterdiction,
  noterInfraction,
  reinitialiserInterdictions,
} from "./interdictions";
import {
  instantaneSecurite,
  journaliserEvenement,
  reinitialiserJournal,
} from "./journal-securite";

const EN_TETES_PROPRES = { "user-agent": "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36" };

beforeEach(() => {
  reinitialiserInterdictions();
  reinitialiserBruteForce();
  reinitialiserJournal();
});

describe("module 1 — interdictions dynamiques", () => {
  it("seuil non atteint : pas de ban (4 suspects < 5)", () => {
    noterInfraction("src-1", 1);
    noterInfraction("src-1", 1);
    noterInfraction("src-1", 1);
    noterInfraction("src-1", 1);
    expect(estInterdit("src-1")).toBe(false);
    noterInfraction("src-1", 1); // 5e strike
    expect(estInterdit("src-1")).toBe(true);
  });

  it("attaque avérée (poids 2) : 3 requêtes hostiles suffisent", () => {
    noterInfraction("src-2", 2);
    noterInfraction("src-2", 2);
    const resultat = noterInfraction("src-2", 2);
    expect(resultat.bannie).toBe(true);
    expect(estInterdit("src-2")).toBe(true);
  });

  it("le ban est TEMPORAIRE et PROGRESSIF (2e ban > 1er)", () => {
    const t0 = Date.now();
    for (let i = 0; i < 5; i += 1) noterInfraction("src-3", 1, t0);
    const premier = t0 + 15 * 60_000;
    expect(estInterdit("src-3", premier - 1)).toBe(true);
    expect(estInterdit("src-3", premier + 1)).toBe(false); // ban 1 expiré
    for (let i = 0; i < 5; i += 1) noterInfraction("src-3", 1, premier + 10_000);
    expect(estInterdit("src-3", premier + 10_000 + 30 * 60_000 - 1)).toBe(true); // ban 2 : 30 min
  });

  it("les strikes périment : une source abandonne et repart propre", () => {
    const t0 = Date.now();
    for (let i = 0; i < 4; i += 1) noterInfraction("src-4", 1, t0);
    // 31 min plus tard : les strikes sont périmés — 1 nouveau strike ≠ ban
    const t1 = t0 + 31 * 60_000;
    const resultat = noterInfraction("src-4", 1, t1);
    expect(resultat.bannie).toBe(false);
  });

  it("faux positif : l'opérateur peut lever une interdiction", () => {
    for (let i = 0; i < 5; i += 1) noterInfraction("src-5", 2);
    expect(estInterdit("src-5")).toBe(true);
    leverInterdiction("src-5");
    expect(estInterdit("src-5")).toBe(false);
  });

  it("inondation d'identités : le registre reste plafonné (LRU)", () => {
    for (let i = 0; i < 12_000; i += 1) noterInfraction(`src-flood-${i}`, 1);
    const instantane = instantaneInterdictions();
    expect(instantane.taille).toBeLessThanOrEqual(10_000);
  });
});

describe("module 2 — dépistage d'attaques", () => {
  it("BLOCAGE : traversée de chemin brute et encodée", () => {
    expect(depisterEntree({ chemin: "/api/../../etc/passwd", recherche: "" }).bloquer).toBe(true);
    expect(depisterEntree({ chemin: "/api/%2e%2e%2f%2e%2e%2fetc/passwd", recherche: "" }).bloquer).toBe(true);
    expect(depisterEntree({ chemin: "/api/fichier", recherche: "?p=..%2f..%2fsecret" }).bloquer).toBe(true);
  });

  it("BLOCAGE : octet nul et opérateurs NoSQL", () => {
    expect(depisterEntree({ chemin: "/api/%00", recherche: "" }).bloquer).toBe(true);
    expect(depisterEntree({ chemin: "/api/users", recherche: "?uid[$ne]=1" }).bloquer).toBe(true);
    expect(depisterEntree({ chemin: "/api/users", recherche: "?$where=this.password" }).bloquer).toBe(true);
  });

  it("BLOCAGE : CRLF dans un en-tête (injection de réponse)", () => {
    const verdict = depisterEntree({
      chemin: "/api/x",
      recherche: "",
      enTetes: { "user-agent": "Mozilla/5.0\r\nSet-Cookie: piraté=1" },
    });
    expect(verdict.bloquer).toBe(true);
    expect(verdict.motifs).toContain("injection_entete");
  });

  it("SUSPECT sans blocage : sondes XSS/SQLi en valeur de requête", () => {
    const xss = depisterEntree({ chemin: "/api/recherche", recherche: "?q=<script>alert(1)</script>" });
    expect(xss.bloquer).toBe(false);
    expect(xss.suspects).toContain("xss");
    const sqli = depisterEntree({ chemin: "/api/liste", recherche: "?id=1' OR 1=1 --" });
    expect(sqli.bloquer).toBe(false);
    expect(sqli.suspects).toContain("sql_injection");
  });

  it("ZÉRO FAUX POSITIF : requêtes légitimes non touchées", () => {
    const legitimes = [
      { chemin: "/api/workspace/conversations/c123/messages", recherche: "?limite=50&tri=date" },
      { chemin: "/faq", recherche: "?section=securite" },
      { chemin: "/api/recherche", recherche: "?q=l%27%20%C3%A9quation%20d%27%C3%A9tat" }, // apostrophes encodées
      { chemin: "/api/agents", recherche: "?ids[]=a&ids[]=b" }, // tableau légitime
      { chemin: "/", recherche: "" },
    ];
    for (const entree of legitimes) {
      const verdict = depisterEntree(entree);
      expect(verdict.bloquer).toBe(false);
      expect(verdict.suspects).toEqual([]);
    }
  });
});

describe("module 3 — garde anti-brute-force", () => {
  it("5 échecs → verrouillage, tentatives refusées AVANT vérification", () => {
    const cle = "bf-1";
    for (let i = 0; i < 5; i += 1) {
      const avant = autoriserTentative(cle);
      expect(avant.autorise).toBe(true);
      noterEchec(cle);
    }
    const apres = autoriserTentative(cle);
    expect(apres.autorise).toBe(false);
    expect(apres.attenteMs).toBeGreaterThan(0);
  });

  it("progression : le 2e verrouillage dure PLUS LONGTEMPS", () => {
    // 1er cycle : 5 échecs → verrou 1 (1 min)
    for (let i = 0; i < 5; i += 1) noterEchec("bf-3");
    const r1 = autoriserTentative("bf-3").attenteMs;
    // 2e cycle : après expiration du verrou 1, 5 nouveaux échecs → verrou 2 (2 min)
    const t1 = Date.now() + 2 * 60_000;
    for (let i = 0; i < 5; i += 1) noterEchec("bf-3", t1);
    const r2 = autoriserTentative("bf-3", t1).attenteMs;
    expect(r2).toBeGreaterThan(r1);
  });

  it("succès authentique : compteur remis à zéro (pas de pénalité collatérale)", () => {
    const cle = "bf-4";
    noterEchec(cle);
    noterEchec(cle);
    noterEchec(cle);
    noterEchec(cle);
    noterSucces(cle);
    for (let i = 0; i < 4; i += 1) noterEchec(cle); // 4 seulement après reset
    expect(autoriserTentative(cle).autorise).toBe(true);
  });
});

describe("module 4 — journal de sécurité", () => {
  it("les événements s'agrègent par type dans l'instantané", () => {
    journaliserEvenement({ type: "bouclier.suspect", gravite: "avertissement", cle: "e-1" });
    journaliserEvenement({ type: "bouclier.suspect", gravite: "avertissement", cle: "e-2" });
    journaliserEvenement({ type: "bouclier.attaque_bloquee", gravite: "critique", cle: "e-3" });
    const instantane = instantaneSecurite();
    expect(instantane.parType["bouclier.suspect"]).toBe(2);
    expect(instantane.critiquesFenetre).toBe(1);
    expect(instantane.recentes.length).toBeGreaterThan(0);
  });

  it("le ring buffer est borné (inondation sans effet)", () => {
    for (let i = 0; i < 1_500; i += 1) journaliserEvenement({ type: "t", gravite: "info", cle: `k-${i}` });
    const instantane = instantaneSecurite();
    expect(instantane.recentes.length).toBeLessThanOrEqual(20);
  });
});

describe("compositeur — le bouclier de bout en bout", () => {
  it("scénario d'assaut complet : sondes → strikes → ban → 403 en tête de requête", () => {
    const ip = "src-assaut";
    // 1. Sondes suspectes : la requête passe mais les strikes s'accumulent
    for (let i = 0; i < 3; i += 1) {
      const decision = examinerBouclier(ip, "/api/recherche", `?q=<script>probe${i}</script>`, EN_TETES_PROPRES);
      expect(decision.refuser).toBe(false);
    }
    // 2. Attaques avérées : refus immédiat poids 2
    const attaque = examinerBouclier(ip, "/api/../../etc/passwd", "", EN_TETES_PROPRES);
    expect(attaque.refuser).toBe(true);
    expect(attaque.statut).toBe(400);
    // 3. Ban atteint (2+2+1... vérification du cumul)
    expect(estInterdit(ip)).toBe(true);
    // 4. Requête suivante : 403 AVANT tout traitement
    const bannie = examinerBouclier(ip, "/", "", EN_TETES_PROPRES);
    expect(bannie.refuser).toBe(true);
    expect(bannie.statut).toBe(403);
  });

  it("la raison du refus ne divulgue JAMAIS la signature détectée", () => {
    const attaque = examinerBouclier("src-raison", "/api/../../etc/passwd", "", EN_TETES_PROPRES);
    expect(attaque.raison).not.toContain("passwd");
    expect(attaque.raison).not.toContain("traversee");
  });

  it("les IP légitimes ne sont JAMAIS touchées par les assauts d'autres sources", () => {
    examinerBouclier("assaillant", "/api/../../etc/passwd", "", EN_TETES_PROPRES);
    examinerBouclier("assaillant", "/api/%2e%2e%2f", "", EN_TETES_PROPRES);
    const victime = examinerBouclier("utilisateur-propre", "/api/conversations", "?page=2", EN_TETES_PROPRES);
    expect(victime.refuser).toBe(false);
    expect(estInterdit("utilisateur-propre")).toBe(false);
  });
});
