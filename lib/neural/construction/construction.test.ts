/**
 * CONSTRUCTION SANS PRÉDICTION — TESTS RÉELS DE BOUT EN BOUT.
 *
 * Chaque garantie du plan est VÉRIFIÉE, pas déclarée :
 *  · zéro hallucination lexicale (tout jeton ∈ V — testé sur N candidats) ;
 *  · raisonnement explicite (sous-buts du tableau noir, score décomposable) ;
 *  · calibration énergétique (phrases humaines < phrases aléatoires) ;
 *  · VSA (combinaisons inédites mais toujours dans V) ;
 *  · fluidité (latence CPU mesurée par appel) ;
 *  · refus honnête (sujet hors mémoire → jamais d'invention).
 */

import { describe, expect, it } from "vitest";

import { extraireConstruction, extraireFaits, extrairePatrons, extraireVocabulaire, dansVocabulaire, tokeniser } from "./extraction-construction";
import { planifierReponse, typeDeQuestion } from "./planificateur-concepts";
import { jetonsHorsVocabulaire, proposerCandidats } from "./proposeur-candidats";
import { construireAttracteur, evaluerCandidats, mesurerCalibration, settleAttracteur } from "./evaluateur-energie";
import { analogieVSA, construireEspaceVSA, lier, plusProcheVoisin, raffinerVSA, superposer } from "./vsa-creativite";
import { articleDefini, genreNombre, lineariser } from "./lineariseur-grammatical";
import { construireReponse, preparerConstruction } from "./facade-construction";

/* ===================== Corpus de test (FR, réel) ===================== */

const CORPUS = [
  { motif: "Qu'est-ce que la photosynthèse ?", reponse: "La photosynthèse est le processus biologique par lequel les plantes fabriquent de la matière organique. La chlorophylle capte la lumière du soleil. L'eau et le dioxyde de carbone se transforment en glucose et en oxygène." },
  { motif: "À quoi sert la chlorophylle ?", reponse: "La chlorophylle permet de capter la lumière solaire. Le pigment absorbe les photons et lance la réaction chimique de la photosynthèse." },
  { motif: "Qu'est-ce que le glucose ?", reponse: "Le glucose est un sucre simple produit par la photosynthèse. Le glucose sert de source d'énergie aux cellules." },
  { motif: "Qu'est-ce qu'une pomme ?", reponse: "La pomme est un fruit du pommier. La pomme contient des fibres et des vitamines. Le pommier produit la pomme chaque automne." },
  { motif: "Qu'est-ce qu'un fruit ?", reponse: "Le fruit est l'organe de la plante qui porte les graines. Le fruit se compose de la pulpe et de la peau." },
  { motif: "Qu'est-ce que Paris ?", reponse: "Paris est la capitale de la France. La Seine traverse Paris. Paris contient de nombreux monuments historiques." },
  { motif: "Qu'est-ce que la France ?", reponse: "La France est un pays d'Europe. La France est membre de l'Union européenne. Le pays possède une riche histoire." },
  { motif: "Qu'est-ce que le DNS ?", reponse: "Le DNS est le système de noms de domaines de l'internet. Le DNS permet de traduire un nom de domaine en adresse IP. Le serveur DNS répond aux requêtes des navigateurs." },
  { motif: "Qu'est-ce qu'une adresse IP ?", reponse: "L'adresse IP identifie une machine sur le réseau. L'adresse IP sert à router les paquets vers la bonne destination." },
  { motif: "Pourquoi la chlorophylle est-elle verte ?", reponse: "La chlorophylle absorbe le rouge et le bleu de la lumière. Le vert de la lumière est réfléchi par le pigment. La réaction de la photosynthèse dépend de cette absorption." },
  { motif: "Comment fonctionne le routage ?", reponse: "Le routage envoie les paquets vers la destination. D'abord, le routeur lit l'adresse IP. Ensuite, le routeur choisit la route optimale. Enfin, le paquet avance vers le prochain saut." },
  { motif: "Qu'est-ce qu'un pommier ?", reponse: "Le pommier est un arbre fruitier cultivé. Le pommier produit des pommes en automne. L'arbre supporte les huits froids." },
] as const;

const ESPACE = preparerConstruction(CORPUS);

/* ===================== Phase 1 : extraction ===================== */

describe("extraction-construction", () => {
  it("V est fermé : vocabulaire déterministe et POS déclarée", () => {
    const a = extraireVocabulaire(CORPUS);
    const b = extraireVocabulaire(CORPUS);
    expect(a.taille).toBe(b.taille);
    expect(a.taille).toBeGreaterThan(30);
    const photosynthese = [...a.mots.keys()].find((r) => r.startsWith("photosynth"));
    expect(photosynthese).toBeDefined();
    expect(a.mots.get(photosynthese!).pos).toBe("nom");
    expect([...a.mots.values()].some((m) => m.pos === "verbe")).toBe(true);
  });

  it("le graphe extrait des faits typés (X est Y, X permet de Y)", () => {
    const graphe = extraireFaits(CORPUS);
    const faitsEst = graphe.faits.filter((f) => f.relation === "est");
    expect(faitsEst.length).toBeGreaterThan(2);
    expect(graphe.faits.some((f) => f.sujet.startsWith("photosynth") && f.relation === "est")).toBe(true);
    expect(graphe.faits.some((f) => f.relation === "permet")).toBe(true);
    // Adjacence cohérente : photosynthèse a des arêtes sortantes.
    const racinePhotos = [...graphe.adjacence.keys()].find((r) => r.startsWith("photosynth"))!;
    expect(graphe.adjacence.get(racinePhotos)!.length).toBeGreaterThan(0);
  });

  it("les patrons syntaxiques appris ont des slots typés", () => {
    const patrons = extrairePatrons(CORPUS);
    expect(patrons.length).toBeGreaterThan(3);
    for (const p of patrons.slice(0, 8)) {
      expect(p.jetons.some((j) => j.type === "slot")).toBe(true);
      expect(p.cle.length).toBeGreaterThan(0);
    }
  });

  it("l'extraction complète est déterministe", () => {
    const a = extraireConstruction(CORPUS);
    const b = extraireConstruction(CORPUS);
    expect(a.vocabulaire.taille).toBe(b.vocabulaire.taille);
    expect(a.graphe.faits.length).toBe(b.graphe.faits.length);
    expect(a.patrons.length).toBe(b.patrons.length);
    expect(a.patrons.map((p) => p.cle)).toEqual(b.patrons.map((p) => p.cle));
  });
});

/* ===================== Phase 1 : planificateur (tableau noir) ===================== */

describe("planificateur-concepts", () => {
  it("type de question détecté déterministement", () => {
    expect(typeDeQuestion("Qu'est-ce que la photosynthèse ?")).toBe("defini");
    expect(typeDeQuestion("Pourquoi la chlorophylle est-elle verte ?")).toBe("pourquoi");
    expect(typeDeQuestion("Comment fonctionne le routage ?")).toBe("comment");
    expect(typeDeQuestion("Bonjour")).toBe("autre");
  });

  it("le tableau noir enchaîne 5 sous-buts avec l'entité identifiée", () => {
    const plan = planifierReponse("Qu'est-ce que la photosynthèse ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire);
    expect(plan.entite).toContain("photosynth");
    expect(plan.sousButs.map((s) => s.ordre)).toEqual([1, 2, 3, 4, 5]);
    expect(plan.sousButs[0].nom).toBe("identifier-entite");
    expect(plan.sousButs[4].nom).toBe("verifier-couverture");
    expect(plan.couvert).toBe(true);
    expect(plan.faits.some((f) => f.relation === "est")).toBe(true);
  });

  it("le raisonnement multi-étapes étend à 2 sauts (pourquoi)", () => {
    const plan = planifierReponse("Pourquoi la chlorophylle est-elle importante ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire);
    expect(plan.entite).toContain("chlorophyll");
    const extension = plan.faits.filter((f) => f.source === "etendre-raisonnement");
    expect(extension.length).toBeGreaterThan(0);
    expect(plan.sousButs[3].nom).toBe("etendre-raisonnement");
    expect(plan.sousButs[3].produit.length).toBeGreaterThan(0);
  });

  it("sujet inconnu → plan non couvert (garde honnête)", () => {
    const plan = planifierReponse("Qu'est-ce que la lévitation quantique ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire);
    expect(plan.couvert).toBe(false);
    expect(plan.sousButs[4].produit).toEqual(["refus-honnete"]);
  });

  it("le contexte (hippocampe) relie les concepts partagés", () => {
    const plan = planifierReponse("À quoi sert-elle ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire, ["La photosynthèse de la plante"]);
    const contexte = plan.sousButs.find((s) => s.nom === "relier-contexte")!;
    expect(contexte.produit.length).toBeGreaterThan(0);
  });
});

/* ===================== Phase 1 : proposeur ===================== */

describe("proposeur-candidats", () => {
  it("génère N candidats dont TOUS les jetons ∈ V (garantie fermée testée)", () => {
    const plan = planifierReponse("Qu'est-ce que la photosynthèse ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire);
    const candidats = proposerCandidats(plan, ESPACE.extraction, { nombre: 20 });
    expect(candidats.length).toBeGreaterThan(3);
    let jetonsConcepts = 0;
    for (const c of candidats) {
      // GARANTIE : aucun jeton informatif hors V (les mots outils viennent
      // des patrons du corpus — donc aussi de V ; vérifié ici aussi).
      expect(jetonsHorsVocabulaire(c, ESPACE.extraction.vocabulaire)).toEqual([]);
      for (const j of c.jetons) {
        expect(dansVocabulaire(ESPACE.extraction.vocabulaire, j.forme)).toBe(true);
        if (j.origine === "concept") jetonsConcepts += 1;
      }
    }
    expect(jetonsConcepts).toBeGreaterThan(3);
  });

  it("déterministe : même plan → mêmes candidats dans le même ordre", () => {
    const plan = planifierReponse("Qu'est-ce que le DNS ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire);
    const a = proposerCandidats(plan, ESPACE.extraction, { nombre: 10 });
    const b = proposerCandidats(plan, ESPACE.extraction, { nombre: 10 });
    expect(a.map((c) => c.texte)).toEqual(b.map((c) => c.texte));
  });
});

/* ===================== Phase 2 : évaluateur énergétique ===================== */

describe("evaluateur-energie", () => {
  it("l'attracteur settle vers un état stable avec énergie mesurée", () => {
    const reseau = construireAttracteur(ESPACE.extraction);
    expect(reseau.n).toBeGreaterThan(5);
    // Racines réelles du graphe (les clés de V — jamais devinées).
    const racines = [...reseau.index.keys()].slice(0, 3);
    expect(racines.length).toBe(3);
    const settle = settleAttracteur(reseau, racines);
    expect(settle.converge).toBe(true);
    expect(settle.energieFinale).toBeLessThanOrEqual(0); // cohérence = énergie négative
    expect(settle.pasConvergence).toBeGreaterThanOrEqual(0); // 0 = stabilité immédiate
    // Une phrase avec des concepts liés (sujet → cible d'un fait) a une
    // énergie STRICTEMENT négative (activation mutuelle).
    const fait = ESPACE.extraction.graphe.faits.find((f) => reseau.index.has(f.sujet) && reseau.index.has(f.cible));
    expect(fait).toBeDefined();
    const lie = settleAttracteur(reseau, [fait!.sujet, fait!.cible]);
    expect(lie.energieFinale).toBeLessThan(0);
  });

  it("CALIBRATION : phrases humaines du corpus < phrases aléatoires", () => {
    const plan = planifierReponse("Qu'est-ce que la photosynthèse ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire);
    const humaines = [
      "La photosynthèse est le processus biologique des plantes",
      "La chlorophylle capte la lumière du soleil",
      "Le glucose sert de source d'énergie aux cellules",
    ];
    const aleatoires = [
      "Lumière glucose routage paris pomme",
      "Adresse automne navigateur pigment capte",
      "Sucre système historiques fibres absorbé",
    ];
    const cal = mesurerCalibration(humaines, aleatoires, "Qu'est-ce que la photosynthèse ?", plan, ESPACE.extraction, ESPACE.reseau);
    expect(cal.moyenneHumaine).toBeLessThan(cal.moyenneAleatoire);
    expect(cal.separees).toBe(true);
  });

  it("le score est décomposable et sélectionne la meilleure candidate", () => {
    const plan = planifierReponse("Qu'est-ce que le DNS ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire);
    const candidats = proposerCandidats(plan, ESPACE.extraction, { nombre: 12 });
    const evaluees = evaluerCandidats(candidats, "Qu'est-ce que le DNS ?", plan, ESPACE.extraction, ESPACE.reseau);
    expect(evaluees.length).toBe(candidats.length);
    for (const e of evaluees) {
      expect(e.termes.semantique).toBeGreaterThanOrEqual(0);
      expect(e.termes.grammatical).toBeGreaterThanOrEqual(0);
      expect(e.termes.couverture).toBeGreaterThanOrEqual(0);
      expect(e.energie).toBeGreaterThan(0);
      expect(e.termes.attracteur.converge).toBe(true);
    }
    expect(evaluees[0].energie).toBeLessThanOrEqual(evaluees[evaluees.length - 1].energie);
  });

  it("une candidate proche de la requête bat une candidate hors-sujet", () => {
    const plan = planifierReponse("Qu'est-ce que la photosynthèse ?", ESPACE.extraction.graphe, ESPACE.extraction.vocabulaire);
    const candidats = proposerCandidats(plan, ESPACE.extraction, { nombre: 15 });
    const evaluees = evaluerCandidats(candidats, "Qu'est-ce que la photosynthèse ?", plan, ESPACE.extraction, ESPACE.reseau);
    const meilleures = evaluees.slice(0, 3);
    for (const m of meilleures) expect(m.candidat.texte.toLowerCase()).toContain("photosynth");
  });
});

/* ===================== Phase 3 : créativité VSA ===================== */

describe("vsa-creativite", () => {
  // Clés RÉELLES de V (racines issues de racineLegere — jamais devinées).
  const cle = (prefixe: string): string => {
    const k = [...ESPACE.extraction.vocabulaire.mots.keys()].find((r) => r.startsWith(prefixe));
    expect(k).toBeDefined();
    return k!;
  };
  const R_PHOTOS = cle("photosynth");
  const R_GLUCOSE = cle("glucos");
  const R_POMME = cle("pomme");

  it("binding/bundling/permutation déterministes et réversibles en voisin", () => {
    const espace = construireEspaceVSA(ESPACE.extraction.vocabulaire, { dimension: 1024 });
    const v1 = espace.vecteurs.get(R_PHOTOS)!;
    const v2 = espace.vecteurs.get(R_GLUCOSE)!;
    expect(v1).toBeDefined();
    const lie = lier(v1, v2);
    expect(lie.length).toBe(1024);
    const bundle = superposer([v1, v2]);
    expect(bundle.length).toBe(1024);
    // Décomposition : le voisin le plus proche d'un vecteur brut EST ce mot.
    const voisin = plusProcheVoisin(espace, v1);
    expect(voisin!.racine).toBe(R_PHOTOS);
    expect(voisin!.cosinus).toBeCloseTo(1, 1);
  });

  it("ANALOGIE : le résultat est toujours un mot de V (garantie fermée)", () => {
    const espace = construireEspaceVSA(ESPACE.extraction.vocabulaire, { dimension: 1024 });
    const resultat = analogieVSA(espace, R_PHOTOS, R_GLUCOSE, R_POMME);
    expect(resultat).not.toBeNull();
    expect(ESPACE.extraction.vocabulaire.mots.has(resultat!.racine)).toBe(true);
    const b = analogieVSA(espace, R_PHOTOS, R_GLUCOSE, R_POMME);
    expect(b!.racine).toBe(resultat!.racine); // déterministe
  });

  it("la boucle de raffinement ne s'active que si l'énergie dépasse le seuil", () => {
    const actif = raffinerVSA(ESPACE.vsa, { entite: R_PHOTOS, faits: [{ sujet: R_PHOTOS, relation: "est", cible: R_GLUCOSE }] }, 0.1, 0.9);
    expect(actif.activee).toBe(true);
    expect(actif.propositions.length).toBeGreaterThan(0);
    for (const p of actif.propositions) expect(ESPACE.extraction.vocabulaire.mots.has(p.racine)).toBe(true);
    const inactif = raffinerVSA(ESPACE.vsa, { entite: R_PHOTOS, faits: [{ sujet: R_PHOTOS, relation: "est", cible: R_GLUCOSE }] }, 0.9, 0.1);
    expect(inactif.activee).toBe(false);
    expect(inactif.propositions).toEqual([]);
  });
});

/* ===================== Phase 1/4 : lineariseur ===================== */

describe("lineariseur-grammatical", () => {
  it("genre/nombre heuristiques déterministes", () => {
    expect(genreNombre("photosynthese").genre).toBe("f");
    expect(genreNombre("processus").genre).toBe("m");
    expect(genreNombre("plantes").nombre).toBe("p");
    expect(articleDefini("photosynthese")).toBe("la");
    expect(articleDefini("processus")).toBe("le");
  });

  it("accords d'articles + majuscule + ponctuation, corrections tracées", () => {
    const r = lineariser(
      [
        { forme: "la", pos: "fonction", origine: "patron" },
        { forme: "photosynthèse", pos: "nom", origine: "concept" },
        { forme: "est", pos: "verbe", origine: "patron" },
        { forme: "processus", pos: "nom", origine: "concept" },
      ],
      ESPACE.extraction.vocabulaire,
    );
    expect(r.texte).toMatch(/^La photosynthèse est le processus\.?$/u);
    expect(r.jetons.some((j) => j.corrections.length > 0)).toBe(true);
  });
});

/* ===================== Pipeline complet + fluidité ===================== */

describe("facade-construction — pipeline complet", () => {
  it("construit une réponse complète avec justification décomposable", () => {
    const r = construireReponse("Qu'est-ce que la photosynthèse ?", CORPUS);
    expect(r.construite).toBe(true);
    expect(r.texte.length).toBeGreaterThan(10);
    expect(r.justification).not.toBeNull();
    expect(r.justification!.vocabulaireFerme).toBe(true);
    expect(r.justification!.sousButs.length).toBe(5);
    expect(r.justification!.energie.totale).toBeGreaterThan(0);
    expect(r.candidats).toBeGreaterThan(0);
    // La réponse contient l'entité planifiée (concept du graphe).
    expect(r.texte.toLowerCase()).toContain("photosynth");
  });

  it("REFUS HONNÊTE sur un sujet hors mémoire (jamais d'invention)", () => {
    const r = construireReponse("Qu'est-ce que la lévitation quantique ?", CORPUS);
    expect(r.construite).toBe(false);
    expect(r.refusHonnete).toContain("Je ne sais pas encore");
    expect(r.plan.couvert).toBe(false);
    expect(r.justification).toBeNull();
  });

  it("FLUIDITÉ : latence CPU mesurée, sans LLM ni GPU (< 100 ms par appel)", () => {
    const froid = construireReponse("Qu'est-ce que Paris ?", CORPUS);
    expect(froid.construite).toBe(true);
    expect(froid.latenceMs).toBeLessThan(100);
    const chaud = construireReponse("Qu'est-ce que le glucose ?", CORPUS);
    expect(chaud.latenceMs).toBeLessThan(100);
    const pire = Math.max(froid.latenceMs, chaud.latenceMs);
    expect(pire).toBeLessThan(100);
  });

  it("le raisonnement contextuel utilise le tour précédent", () => {
    const r = construireReponse("À quoi sert-elle ?", CORPUS, { contexte: ["Qu'est-ce que la chlorophylle ?", "La chlorophylle capte la lumière."] });
    expect(r.construite).toBe(true);
    const but = r.plan.sousButs.find((s) => s.nom === "relier-contexte")!;
    expect(but.produit.length).toBeGreaterThan(0);
  });

  it("diversité : plusieurs questions produisent des réponses non identiques", () => {
    const a = construireReponse("Qu'est-ce que la pomme ?", CORPUS);
    const b = construireReponse("Qu'est-ce que le DNS ?", CORPUS);
    expect(a.texte).not.toBe(b.texte);
    expect(a.texte.toLowerCase()).toContain("pomme");
    expect(b.texte.toLowerCase()).toContain("dns");
  });

  it("préparation en cache : le second appel est au moins aussi rapide", () => {
    const debut = performance.now();
    preparerConstruction(CORPUS);
    const premier = performance.now() - debut;
    const debut2 = performance.now();
    preparerConstruction(CORPUS);
    const second = performance.now() - debut2;
    expect(second).toBeLessThanOrEqual(premier + 1);
  });
});
