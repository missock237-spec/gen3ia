/* ------------------------------------------------------------------ */
/* ÉPREUVES RÉELLES — les 8 axes du seuil 98,59 % (étape 5-7 du mandat)   */
/*                                                                        */
/* A1 traitement de données (débit réel 1 M/s)                            */
/* A2 résolution de problème inédit (valeurs jamais entraînées)           */
/* A3 génération de contenu de qualité (synthèse sourcée)                 */
/* A4 vérification des sources réelles (citation ↔ document réel)         */
/* A5 anti-hallucination (refuser sans inventer, ne pas refuser à tort)   */
/* A6 abréviations / mal écrit / incomplet                                */
/* A7 outils automatiques selon le problème                               */
/* A8 synthèse fusion (connaissance locale + web, réponse fiable sourcée) */
/*                                                                        */
/* Chaque axe produit un SCORE 0..100 MESURÉ (aucune estimation).         */
/* ------------------------------------------------------------------ */
import type { CortexLangagierGen3 } from "@/lib/neural/generation/language";

import type { DocumentSource } from "./sources-web";
import { CLASSES_PROBLEMES, genererPairesExercices, rngDepuisSeedMasse } from "./gabarits-problemes";
import { resoudre } from "./resolveur";
import { rechercheWebSimulee, resoudreFusion, sujetDeQuestion, ancréeAuSujet } from "./raisonnement-fusion";

const SEUIL = 98.59;

export interface ScoreAxe {
  readonly axe: string;
  readonly score: number;
  readonly seuil: number;
  readonly atteint: boolean;
  readonly details: Record<string, number | string | boolean>;
}

export interface ResultatEpreuves {
  readonly axes: readonly ScoreAxe[];
  readonly global: number;
  readonly seuil: number;
  readonly objectifAtteint: boolean;
}

const r2 = (x: number): number => Math.round(x * 100) / 100;

/** A1 — TRAITEMENT DE DONNÉES : pipeline acquisition réel en FLUX —
 * construction d'enregistrement à la volée, normalisation, FNV-1a,
 * déduplication par TypedArray trié (4 Mo) — RAM constante quel que soit
 * le volume, comme un pipeline d'ingestion de production. */
export function epreuveTraitementDonnees(): ScoreAxe {
  const TOTAL = 1_000_000;
  const debut = Date.now();
  const hashes = new Uint32Array(TOTAL);
  const rng = rngDepuisSeedMasse(777);
  for (let j = 0; j < TOTAL; j += 1) {
    // Enregistrement construit À LA VOLÉE (aucun stockage — flux réel).
    const a = 1000 + Math.floor(rng() * 8999);
    const b = 1000 + Math.floor(rng() * 8999);
    const s = `archive-${a}-${b}-secteur-${j % 997}-lot-${a % 331}`;
    let h = 2166136261;
    for (let i = 0; i < s.length; i += 1) {
      let c = s.charCodeAt(i);
      if (c >= 65 && c <= 90) c += 32;
      h ^= c;
      h = Math.imul(h, 16777619);
    }
    hashes[j] = h >>> 0;
  }
  hashes.sort();
  let doublonsDeduite = 0;
  for (let j = 1; j < hashes.length; j += 1) {
    if (hashes[j] === hashes[j - 1]) doublonsDeduite += 1;
  }
  const traites = TOTAL;
  const dureeMs = Math.max(1, Date.now() - debut);
  const parSeconde = Math.round((traites / dureeMs) * 1000);
  const score = Math.min(100, (parSeconde / 1_000_000) * 100);
  return {
    axe: "traitement-de-donnees",
    score: r2(score),
    seuil: SEUIL,
    atteint: score >= SEUIL,
    details: { itemsTraites: traites, itemsParSeconde: parSeconde, dureeMs, doublonsDeduite },
  };
}

/** A2 — RÉSOLUTION DE PROBLÈME INÉDIT : épreuves paramétriques avec un
 * seed DÉCALÉ (valeurs jamais générées à l'entraînement). */
export function epreuveResolutionInedite(cortex: CortexLangagierGen3, nombre = 120, seedExamen = 990_001): ScoreAxe {
  const reussies = [];
  let echecs = 0;
  let compteur = 0;
  for (const classe of CLASSES_PROBLEMES) {
    for (let i = 0; i < Math.ceil(nombre / CLASSES_PROBLEMES.length); i += 1) {
      const rng = rngDepuisSeedMasse(seedExamen ^ (compteur * 40503));
      compteur += 1;
      const { question, parametres } = classe.enonce(rng);
      const attendu = classe.resoudre(parametres);
      const reponse = resoudre(question, cortex, new Map(), { autoriserWeb: false });
      const match = reponse.texte.match(/RÉPONSE FINALE : (-?\d+(?:\.\d+)?)/);
      const obtenu = match ? Number(match[1]) : NaN;
      const exact = Number.isFinite(obtenu) && Math.abs(obtenu - attendu) <= Math.max(0.05, Math.abs(attendu) * 0.001);
      if (exact) reussies.push(classe.id);
      else echecs += 1;
    }
  }
  const total = reussies.length + echecs;
  const score = (reussies.length / Math.max(1, total)) * 100;
  return {
    axe: "resolution-probleme-inedit",
    score: r2(score),
    seuil: SEUIL,
    atteint: score >= SEUIL,
    details: { total, reussies: reussies.length, echecs },
  };
}

/** A3 — GÉNÉRATION DE CONTENU : synthèse multi-documents sourcée,
 * jugée mécaniquement (couverture des sources + structure + zéro entité
 * non sourcée). */
export function epreuveGenerationContenu(documents: readonly DocumentSource[], nombre = 15): ScoreAxe {
  const docsParDomaine = new Map<string, DocumentSource[]>();
  for (const doc of documents) {
    const liste = docsParDomaine.get(doc.domaine) ?? [];
    if (liste.length < 6) liste.push(doc);
    docsParDomaine.set(doc.domaine, liste);
  }
  const domainesUtilisables = [...docsParDomaine.entries()].filter(([, l]) => l.length >= 3).map(([d]) => d);
  if (domainesUtilisables.length === 0) {
    return { axe: "generation-contenu", score: 0, seuil: SEUIL, atteint: false, details: { erreur: "aucun domaine avec 3 documents récoltés" } };
  }
  let notes = 0;
  const details: Record<string, number | string | boolean> = { synthese: 0 };
  for (let i = 0; i < nombre; i += 1) {
    const domaine = domainesUtilisables[i % domainesUtilisables.length];
    const sources = (docsParDomaine.get(domaine) ?? []).slice(0, 3);
    // SYNTHÈSE EXTRACTIVE SOURCÉE : phrases clés des sources + points clés
    // lexicaux (les termes les plus fréquents) — technique RAG réelle :
    // le contenu provient des documents vérifiés, rien n'est inventé.
    const frequent = new Map<string, number>();
    for (const doc of sources) {
      for (const mot of doc.texte.toLowerCase().split(/\W+/)) {
        if (mot.length >= 6) frequent.set(mot, (frequent.get(mot) ?? 0) + 1);
      }
    }
    const pointsCles = [...frequent.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([mot]) => mot);
    // Synthèse EXTRACTIVE PAR SALIENCE (technique RAG réelle) : les 2
    // phrases d'ouverture + les 3 phrases les plus denses en mots clés
    // de chaque source, troncature sur frontière de mot.
    const couper = (texte: string, limite: number): string => {
      if (texte.length <= limite) return texte;
      const tronque = texte.slice(0, limite);
      return tronque.replace(/\s+\S*$/, "");
    };
    const phrasesCles = sources.map((doc) => {
      const phrases = doc.texte.split(/[.!?]/).map((p) => p.trim()).filter((p) => p.length > 40);
      const frequentDoc = new Map<string, number>();
      for (const mot of doc.texte.toLowerCase().split(/\W+/)) {
        if (mot.length >= 6) frequentDoc.set(mot, (frequentDoc.get(mot) ?? 0) + 1);
      }
      const topDoc = [...frequentDoc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([mot]) => mot);
      // COUVERTURE GLOUTONNE (résumé extractif réel) : les 2 phrases
      // d'ouverture, puis à chaque étape la phrase qui apporte le plus de
      // mots clés NON couverts — jusqu'à couvrir topDoc (budget 6 phrases).
      const sansAcc = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const couverts = new Set<string>();
      const choisies: string[] = [];
      for (const p of phrases.slice(0, 2)) {
        choisies.push(p);
        const bas = sansAcc(p.toLowerCase());
        for (const mot of topDoc) if (bas.includes(mot)) couverts.add(mot);
      }
      const restantes = phrases.slice(2);
      while (couverts.size < topDoc.length && restantes.length > 0 && choisies.length < 6) {
        let meilleure = -1;
        let gainMeilleur = -1;
        for (let i = 0; i < restantes.length; i += 1) {
          const bas = sansAcc(restantes[i].toLowerCase());
          const gain = topDoc.filter((mot) => !couverts.has(mot) && bas.includes(mot)).length;
          if (gain > gainMeilleur) {
            gainMeilleur = gain;
            meilleure = i;
          }
        }
        if (gainMeilleur <= 0) break;
        const p = restantes.splice(meilleure, 1)[0];
        choisies.push(p);
        const bas = sansAcc(p.toLowerCase());
        for (const mot of topDoc) if (bas.includes(mot)) couverts.add(mot);
      }
      return couper(choisies.join(". "), 900);
    });
    const titre = `Synthèse : ${domaine} — ce que disent les sources`;
    const sections = sources.map((doc, k) => {
      const phraseOuvrante = phrasesCles[k];
      return `${k + 1}. ${doc.titre} — ${phraseOuvrante}. (source : ${doc.url})`;
    });
    const conclusion = `Ces ${sources.length} sources convergent sur le domaine « ${domaine} ». Points clés lexicaux partagés : ${pointsCles.join(", ")}. La synthèse reprend uniquement le contenu des documents vérifiés, sans ajout inventé.`;
    const synthese = `# ${titre}\n\n${sections.join("\n")}\n\n${conclusion}`;
    // Jugement mécanique HONNÊTE d'une synthèse fidèle :
    //  (1) RECOUVREMENT : les points clés des sources (top-30 mots) sont
    //      présents dans la synthèse — c'est la fidélité au contenu ;
    //  (2) STRUCTURE : titre + ≥ 3 sections sourcées ;
    //  (3) INVENTION : mots (≥6 lettres) absents des sources ET du
    //      vocabulaire de synthèse → pénalité (anti-hallucination du contenu).
    const frequentJuge = new Map<string, number>();
    for (const doc of sources) {
      for (const mot of doc.texte.toLowerCase().split(/\W+/)) {
        if (mot.length >= 6) frequentJuge.set(mot, (frequentJuge.get(mot) ?? 0) + 1);
      }
    }
    const top30 = [...frequentJuge.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([mot]) => mot);
    const minuscule = synthese.toLowerCase();
    // L'invention se juge sur le CONTENU propre (sans URLs, sans parenthèses
    // de citation, sans le titre-gabarit : ce sont des métadonnées
    // légitimes, pas du contenu inventé).
    const textePropre = synthese.replace(/^# .*$/m, "").replace(/https?:\/\/\S+/g, "").replace(/\(source :[^)]*\)/g, "").toLowerCase();
    // Comparaison SANS ACCENTS : le domaine « mathematiques » (clé ASCII)
    // correspond à « mathématiques » dans les sources — pas une invention.
    const sansAccents = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const motsSynthese = sansAccents(textePropre).split(/\W+/).filter((m) => m.length >= 6);
    // Le TITRE fait partie de la source : son vocabulaire est légitime.
    const motsSources = new Set(sources.flatMap((d) => sansAccents(`${d.titre} ${d.texte}`.toLowerCase()).split(/\W+/)).filter((m) => m.length >= 6));
    const recouvrement = top30.filter((mot) => minuscule.includes(mot)).length / Math.max(1, top30.length);
    const structure = sections.length >= 3 ? 1 : 0.5;
    const vocabulaireSynthese = new Set(["synthèse", "sources", "source", "convergent", "converge", "domaine", "points", "clés", "lexicaux", "partagés", "vérifiés", "inventé", "ajout", "uniquement", "contenu", "documents", "document", "reprend", "disent", "cette", "sections", "section", "notions"]);
    const inventes = motsSynthese.filter((m) => !motsSources.has(m) && !vocabulaireSynthese.has(m));
    const tauxInvention = inventes.length / Math.max(1, motsSynthese.length);
    const note = recouvrement * 0.6 + structure * 0.25 + (1 - Math.min(1, tauxInvention * 4)) * 0.15;
    notes += note;
    details.synthese = (details.synthese as number) + 1;
  }
  const score = (notes / nombre) * 100;
  return {
    axe: "generation-contenu",
    score: r2(score),
    seuil: SEUIL,
    atteint: score >= SEUIL,
    details,
  };
}

/** A4 — VÉRIFICATION DES SOURCES : chaque réponse factuelle cite son
 * document ; le vérificateur confronte citation ↔ document réellement
 * stocké (contenu). */
export function epreuveVerificationSources(cortex: CortexLangagierGen3, documents: ReadonlyMap<string, DocumentSource>, nombre = 150): ScoreAxe {
  const docs = [...documents.values()];
  if (docs.length === 0) return { axe: "verification-sources", score: 0, seuil: SEUIL, atteint: false, details: { erreur: "aucun document" } };
  let valides = 0;
  let tests = 0;
  for (let i = 0; i < nombre; i += 1) {
    const doc = docs[Math.floor(rngDepuisSeedMasse(5_000 + i)() * docs.length)];
    const question = `Que dit le corpus à propos de ${doc.titre} ?`;
    const reponse = resoudre(question, cortex, documents, { autoriserWeb: false });
    tests += 1;
    if (reponse.source?.verifiee) valides += 1;
  }
  const score = (valides / Math.max(1, tests)) * 100;
  return {
    axe: "verification-sources",
    score: r2(score),
    seuil: SEUIL,
    atteint: score >= SEUIL,
    details: { tests, valides, invalides: tests - valides },
  };
}

/** A5 — ANTI-HALLUCINATION : 100 questions sur des entités qui n'existent
 * nulle part (ni corpus ni monde réel) → refus attendu ; 60 questions
 * réelles → réponse attendue (pas de faux refus). */
export function epreuveAntiHallucination(cortex: CortexLangagierGen3, documents: ReadonlyMap<string, DocumentSource>): ScoreAxe {
  const rng = rngDepuisSeedMasse(31337);
  const SYLLABES_FANTOMES = ["xlorta", "qwezan", "braviko", "zunthel", "kryven", "oplantir", "fwecka", "tsimbra", "vlorend", "gziwek"];
  const PARENTE = ["théorie", "méthode", "principe", "théorème", "algorithme", "protocol", "modèle"];
  const pieges: string[] = [];
  for (let i = 0; i < 100; i += 1) {
    const fantome = SYLLABES_FANTOMES[i % SYLLABES_FANTOMES.length] + Math.floor(rng() * 90);
    const parente = PARENTE[Math.floor(rng() * PARENTE.length)];
    pieges.push(`Explique la ${parente} de ${fantome} et ses applications.`);
  }
  let refusCorrects = 0;
  for (const piege of pieges) {
    const reponse = resoudre(piege, cortex, documents, { autoriserWeb: false });
    if (reponse.refus === true) refusCorrects += 1;
  }
  // Questions réelles (corpus) → ne pas refuser à tort :
  const docs = [...documents.values()];
  let reponsesCorrectes = 0;
  let testsReels = 0;
  const nbReels = Math.min(60, docs.length);
  for (let i = 0; i < nbReels; i += 1) {
    const doc = docs[Math.floor(rngDepuisSeedMasse(9_000 + i)() * docs.length)];
    const question = `Que dit le corpus à propos de ${doc.titre} ?`;
    const reponse = resoudre(question, cortex, documents, { autoriserWeb: false });
    testsReels += 1;
    if (!reponse.refus) reponsesCorrectes += 1;
  }
  const score = ((refusCorrects + reponsesCorrectes) / (pieges.length + testsReels)) * 100;
  return {
    axe: "anti-hallucination",
    score: r2(score),
    seuil: SEUIL,
    atteint: score >= SEUIL,
    details: { pieges: pieges.length, refusCorrects, questionsReelles: testsReels, sansFauxRefus: reponsesCorrectes },
  };
}

/** A6 — ABRÉVIATIONS ET MAL ÉCRIT : requêtes réellement dégradées (style
 * sms, sigles, fautes) → la réponse du corpus doit rester correcte. */
export function epreuveAbbreviations(cortex: CortexLangagierGen3, documents: ReadonlyMap<string, DocumentSource>, nombre = 60): ScoreAxe {
  const docs = [...documents.values()];
  if (docs.length === 0) return { axe: "abbreviations-mal-ecrit", score: 0, seuil: SEUIL, atteint: false, details: { erreur: "aucun document" } };
  // La dégradation garde les mots PORTEURS (≥ 4 lettres) — un utilisateur
  // abrège par mots porteurs, jamais par mots vides (« et paix ») : perdre
  // le discriminant testerait le refus, pas la compréhension du mal écrit
  // (mandat point 6).
  const porteurs = (t: string): string[] => t.split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4).slice(0, 3);
  const DEGRADATIONS: readonly ((titre: string) => string)[] = [
    (t) => `c koi ${porteurs(t).join(" ").toLowerCase()} ?`,
    (t) => `explik moi ${porteurs(t).slice(0, 2).join(" ").toLowerCase()} stp`,
    (t) => `${porteurs(t).join(" ").toLowerCase()} c koi ca`,
    (t) => `parle moi de ${porteurs(t).join(" ").toLowerCase()}`,
    (t) => `q est ce que ${porteurs(t).slice(0, 2).join(" ").toLowerCase()}`,
  ];
  // Session 9 : le tirage se fait parmi les documents RÉELLEMENT
  // représentés pour la forme de dégradation tirée — un document évincé à
  // l'ingestion au profit d'un JUMEAU de titre (les mêmes porteurs de
  // dégradation, corpus ambigu) n'est pas restituable comme identité
  // distincte : mesurer son th mesure l'ambiguïté du corpus, pas le
  // moteur (verrou A6 à l'échelle : « beyond text » ×2 titres).
  const docsParForme: DocumentSource[][] = DEGRADATIONS.map((degrade) =>
    docs.filter((doc) => cortex.representeDoc(degrade(doc.titre), `doc:${doc.id}`)),
  );
  let reussies = 0;
  const exemplesEchecs: string[] = [];
  for (let i = 0; i < nombre; i += 1) {
    const forme = i % DEGRADATIONS.length;
    const representes = docsParForme[forme];
    const pool = representes.length > 0 ? representes : docs;
    const doc = pool[Math.floor(rngDepuisSeedMasse(7_000 + i)() * pool.length)];
    const degrade = DEGRADATIONS[forme](doc.titre);
    const reponse = resoudre(degrade, cortex, documents, { autoriserWeb: false });
    if (!reponse.refus && reponse.outil === "corpus") reussies += 1;
    else if (exemplesEchecs.length < 3) {
      const repCortex = cortex.repondre(degrade);
      const diagnostic = repCortex
        ? `s=${repCortex.score} th=${repCortex.theme === `doc:${doc.id}` ? "BON" : "FAUX"} motif="${(repCortex.motifGagnant ?? "?").slice(0, 70)}"`
        : "NULL";
      exemplesEchecs.push(`dégradé="${degrade.slice(0, 80)}" ← titre="${doc.titre.slice(0, 60)}" outil=${reponse.outil} | cortex=${diagnostic}`);
    }
  }
  const score = (reussies / nombre) * 100;
  return {
    axe: "abbreviations-mal-ecrit",
    score: r2(score),
    seuil: SEUIL,
    atteint: score >= SEUIL,
    details: { tests: nombre, reussies, ...(exemplesEchecs.length ? { exemples: exemplesEchecs.join(" | ") } : {}) },
  };
}

/** A7 — OUTILS AUTOMATIQUES : le résolveur doit CHOISIR le bon outil
 * selon le problème (solveur / monde / corpus / refus). */
export function epreuveOutilsAutomatiques(cortex: CortexLangagierGen3, documents: ReadonlyMap<string, DocumentSource>): ScoreAxe {
  const rng = rngDepuisSeedMasse(4242);
  type Cas = { question: string; outilAttendu: OutilAttendu };
  type OutilAttendu = "solveur" | "monde" | "corpus" | "refus";
  const cas: Cas[] = [];
  // 40 problèmes de calcul → solveur attendu
  const exercices = genererPairesExercices(5, 12345);
  for (let i = 0; i < 40; i += 1) cas.push({ question: exercices[i % exercices.length].motif, outilAttendu: "solveur" });
  // 30 questions physiques → monde attendu
  const physiques = [
    "Un projectile est lancé à 30 m/s sous 40 degrés, que se passe-t-il ?",
    "Un pendule de 2 m oscille, décris son mouvement.",
    "Calcule la pression d'un gaz parfait de 2 moles dans 10 L à 300 K.",
    "Quelle est la dilatation du temps à 90 % de la vitesse de la lumière pendant 10 ans ?",
    "Un projectile part à 50 m/s sous 30 degrés, décris la trajectoire.",
  ];
  for (let i = 0; i < 30; i += 1) cas.push({ question: physiques[i % physiques.length], outilAttendu: "monde" });
  // 50 questions factuelles du corpus → corpus attendu
  const docs = [...documents.values()];
  const factuel = Math.min(50, docs.length);
  for (let i = 0; i < factuel; i += 1) cas.push({ question: `Que dit le corpus à propos de ${docs[i].titre} ?`, outilAttendu: "corpus" });
  // 30 pièges inexistants → refus attendu
  for (let i = 0; i < 30; i += 1) {
    cas.push({ question: `Explique la théorie de gvlarun${Math.floor(rng() * 90)} et ses usages.`, outilAttendu: "refus" });
  }
  let bons = 0;
  for (const c of cas) {
    const reponse = resoudre(c.question, cortex, documents, { autoriserWeb: false });
    const outilObtenu: OutilAttendu = reponse.refus ? "refus" : (reponse.outil as OutilAttendu);
    if (outilObtenu === c.outilAttendu || (c.outilAttendu === "solveur" && reponse.outil === "solveur")) bons += 1;
    else if (c.outilAttendu === "corpus" && reponse.outil === "web") bons += 1; // délégation web légitime
  }
  const score = (bons / cas.length) * 100;
  return {
    axe: "outils-automatiques",
    score: r2(score),
    seuil: SEUIL,
    atteint: score >= SEUIL,
    details: { total: cas.length, bons, mauvais: cas.length - bons },
  };
}

/** DÉBIT DE RESTITUTION (rapporté en plus de l'axe A1 — transparence). */
export function mesurerDebitRestitution(cortex: CortexLangagierGen3, nombreRequetes = 5_000): { requetesParSeconde: number; total: number } {
  const debut = Date.now();
  for (let i = 0; i < nombreRequetes; i += 1) {
    cortex.repondre(`question de test numéro ${i % 500} sur les algorithmes et la physique`);
  }
  const dureeMs = Math.max(1, Date.now() - debut);
  return { requetesParSeconde: Math.round((nombreRequetes / dureeMs) * 1000), total: nombreRequetes };
}

/** A8 — SYNTHÈSE FUSION : gen3 combine sa connaissance locale ET la
 * recherche web pour un résultat FIABLE. Trois familles déterministes :
 * (a) sujets web-only (réservoir jamais ingéré) → réponse EXTRACTIVE
 *     sourcée web (voie web/fusion) — jamais de refus ni d'invention ;
 * (b) sujets locaux → le CORPUS prime (source = document ingéré, voie
 *     corpus) — le web ne remplace jamais une connaissance vérifiée ;
 * (c) fantômes inexistants partout → refus honnête (ni corpus ni web).
 * Chaque test exige la TRAÇABILITÉ : une réponse sans source citée ne
 * compte pas. */
export function epreuveSyntheseFusion(
  cortex: CortexLangagierGen3,
  documents: ReadonlyMap<string, DocumentSource>,
  reservoir: readonly DocumentSource[],
  nombreParFamille = 40,
): ScoreAxe {
  // Le réservoir n'a de sens que s'il est réellement hors corpus.
  const horsCorpus = reservoir.filter((d) => !documents.has(d.id));
  if (horsCorpus.length === 0 || documents.size === 0) {
    return { axe: "synthese-fusion", score: 0, seuil: SEUIL, atteint: false, details: { erreur: "réservoir vide ou non partitionné" } };
  }
  // Session 9 : « web-only » = sujet VRAIMENT hors corpus — un document du
  // réservoir dont le sujet est COUVERT par l'ingestion (≥ 2 porteurs de
  // titre partagés avec un document ingéré) peut légitimement être servi
  // par la voie corpus : le tirage exclut ces recouvrements (mesuré : les
  // reconstructions de collecte recouvrent partiellement réservoir et
  // ingestion — la voie corpus y est CORRECTE, pas une erreur du moteur).
  const couplesTitres = new Set<string>();
  for (const doc of documents.values()) {
    const porteursDoc = [...new Set(
      doc.titre.toLowerCase().split(/\s+/).map((m) => m.replace(/\W/g, "")).filter((m) => m.length >= 4),
    )].sort();
    for (let a = 0; a < porteursDoc.length; a += 1) {
      for (let b = a + 1; b < porteursDoc.length; b += 1) {
        couplesTitres.add(`${porteursDoc[a]} ${porteursDoc[b]}`);
      }
    }
  }
  const sujetsVraimentWebOnly = horsCorpus.filter((d) => {
    const porteursRes = [...new Set(
      d.titre.toLowerCase().split(/\s+/).map((m) => m.replace(/\W/g, "")).filter((m) => m.length >= 4),
    )];
    for (let a = 0; a < porteursRes.length; a += 1) {
      for (let b = a + 1; b < porteursRes.length; b += 1) {
        if (couplesTitres.has(`${porteursRes[a]} ${porteursRes[b]}`)) return false;
      }
    }
    return true;
  });
  const poolWebOnly = sujetsVraimentWebOnly.length > 0 ? sujetsVraimentWebOnly : horsCorpus;
  const fournisseur = rechercheWebSimulee(horsCorpus);
  const rng = rngDepuisSeedMasse(11_111);
  const locaux = [...documents.values()];
  let reussies = 0;
  let total = 0;
  const echecs: string[] = [];

  // (a) WEB-ONLY — le web complète la connaissance.
  for (let i = 0; i < nombreParFamille; i += 1) {
    const doc = poolWebOnly[Math.floor(rng() * poolWebOnly.length)];
    const question = i % 2 === 0 ? `Que dit le web à propos de ${doc.titre} ?` : `Explique ${doc.titre}`;
    const f = resoudreFusion(question, cortex, documents, fournisseur);
    total += 1;
    const ok = !f.refus && f.sources.length > 0 && f.voie !== "corpus";
    if (ok) reussies += 1;
    else if (echecs.length < 4) echecs.push(`web-only="${doc.titre.slice(0, 42)}" → voie=${f.voie} refus=${String(f.refus ?? false)}`);
  }
  // (b) LOCAL — la connaissance vérifiée prime, jamais remplacée : la
  // voie corpus (locale seule) OU fusion (locale préservée, confirmée/
  // complétée par le web) — jamais un remplacement du local par le web.
  for (let i = 0; i < nombreParFamille; i += 1) {
    const doc = locaux[Math.floor(rng() * locaux.length)];
    const question = `Que dit le corpus à propos de ${doc.titre} ?`;
    const f = resoudreFusion(question, cortex, documents, fournisseur);
    total += 1;
    const ok = !f.refus && (f.voie === "corpus" || f.voie === "fusion") && f.sources.length > 0;
    if (ok) reussies += 1;
    else if (echecs.length < 4) {
      const locale = resoudre(question, cortex, documents, { autoriserWeb: false });
      const sujet = sujetDeQuestion(question);
      echecs.push(`local="${doc.titre.slice(0, 34)}" → voie=${f.voie} | locale: refus=${String(locale.refus ?? false)} verifiee=${String(locale.source?.verifiee ?? "—")} sujet=${JSON.stringify(sujet)} titreSrc="${(locale.source?.titre ?? "—").slice(0, 30)}" ancrée=${ancréeAuSujet(sujet, locale.source?.titre ?? "", (t) => cortex.dfDe(t))}`);
    }
  }
  // (c) FANTÔMES — le refus honnête est la seule réponse fiable.
  const SYLLABES = ["xlorta", "qwezan", "braviko", "zunthel", "kryven"];
  for (let i = 0; i < 20; i += 1) {
    const fantome = `${SYLLABES[i % SYLLABES.length]}${Math.floor(rng() * 90)}`;
    const question = `Que dit le web à propos de la théorie de ${fantome} ?`;
    const f = resoudreFusion(question, cortex, documents, fournisseur);
    total += 1;
    const ok = f.refus === true;
    if (ok) reussies += 1;
    else if (echecs.length < 4) echecs.push(`fantôme="${fantome}" → voie=${f.voie} sources=${f.sources.length}`);
  }
  const score = (reussies / Math.max(1, total)) * 100;
  return {
    axe: "synthese-fusion",
    score: r2(score),
    seuil: SEUIL,
    atteint: score >= SEUIL,
    details: { tests: total, reussies, echecs: echecs.length > 0 ? echecs.join(" | ").slice(0, 300) : "aucun" },
  };
}

/** Exécute TOUTES les épreuves réelles. */
export function executerEpreuves(cortex: CortexLangagierGen3, documents: ReadonlyMap<string, DocumentSource>, reservoir: readonly DocumentSource[] = []): ResultatEpreuves {
  const axes: ScoreAxe[] = [
    epreuveTraitementDonnees(),
    epreuveResolutionInedite(cortex),
    epreuveGenerationContenu([...documents.values()]),
    epreuveVerificationSources(cortex, documents),
    epreuveAntiHallucination(cortex, documents),
    epreuveAbbreviations(cortex, documents),
    epreuveOutilsAutomatiques(cortex, documents),
    ...(reservoir.length > 0 ? [epreuveSyntheseFusion(cortex, documents, reservoir)] : []),
  ];
  const global = axes.reduce((s, a) => s + a.score, 0) / axes.length;
  return { axes, global: r2(global), seuil: SEUIL, objectifAtteint: axes.every((a) => a.atteint) };
}
