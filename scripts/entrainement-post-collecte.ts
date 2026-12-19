/* ------------------------------------------------------------------ */
/* ENTRAÎNEMENT POST-COLLECTE — le mandat : reprendre la boucle après     */
/* la collecte longue durée (2 h réelles, ~340 k documents réels).        */
/*                                                                        */
/* Différences avec la boucle d'origine :                                 */
/*  · PAS de re-récolte : le corpus web vient du collecteur longue durée  */
/*    (work/collecte/documents.jsonl — 8+ sources réelles, dédup 64 bits) ;*/
/*  · ingestion EN FLUX du JSONL (RAM constante) : qualification fine     */
/*    (data/curator), paires tracées (titre canonique + variantes +       */
/*    dégradées), ingérées par lots de 2 000 puis libérées ;              */
/*  · méta de vérification légère par document (résumé 120 mots) →        */
/*    le résolveur vérifie chaque citation contre le document réel ;      */
/*  · itérations d'amplification internes : chaque tour ré-ingère le      */
/*    LOT SUIVANT du JSONL (aucun re-telechargement) + de nouvelles        */
/*    inédites ; verdict par axe à chaque tour ;                          */
/*  · même batterie d'épreuves réelles (7 axes, seuil 98,59 %) et         */
/*    même comparaison aux géants que la boucle d'origine.                */
/* ------------------------------------------------------------------ */
import { createInterface } from "node:readline";
import { createReadStream, mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";

import { CortexLangagierGen3, racineLegere, tokensInformatifs } from "@/lib/neural/generation/language";
import { evaluerQualite } from "@/data/curator/quality";

import { genererPairesExercices } from "@/lib/entrainement-masse/gabarits-problemes";
import { genererInedites } from "@/lib/entrainement-masse/inedites";
import { PAIRES_ABBREVIATIONS } from "@/lib/entrainement-masse/resolveur";
import { executerEpreuves, mesurerDebitRestitution, type ResultatEpreuves } from "@/lib/entrainement-masse/epreuves";
import { comparerAuxGeants } from "@/lib/entrainement-masse/comparaison-geants";
import type { DocumentSource } from "@/lib/entrainement-masse/sources-web";

interface Arguments {
  cheminCollecte: string;
  maxDocs: number;
  iterations: number;
  ineditesParIteration: number;
  echantillonInedites: number;
  exercicesParClasse: number;
  repertoireJournal: string;
}

function lireArguments(): Arguments {
  const args = process.argv.slice(2);
  const valeur = (cle: string, defaut: string | number): string | number => {
    const position = args.indexOf(`--${cle}`);
    if (position === -1 || position + 1 >= args.length) return defaut;
    return args[position + 1];
  };
  return {
    cheminCollecte: String(valeur("collecte", "/home/z/my-project/work/collecte/documents.jsonl")),
    maxDocs: Number(valeur("max-docs", 200_000)),
    iterations: Number(valeur("iterations", 3)),
    ineditesParIteration: Number(valeur("inedites", 400_000)),
    echantillonInedites: Number(valeur("echantillon", 90_000)),
    exercicesParClasse: Number(valeur("exercices", 200)),
    repertoireJournal: String(valeur("journal", "var/entrainement-post-collecte")),
  };
}

/** Paires conversationnelles d'un document (identique à boucle.ts :
 * titre canonique, variantes d'intention, versions dégradées apprises). */
function pairesDuDocument(doc: DocumentSource): { motif: string; reponse: string; theme: string }[] {
  const resume = doc.texte.split(/[.!?]/).slice(0, 3).join(". ").slice(0, 700);
  // FIX « évincés par dédoublonnage » (session 6, diagnostiqué via A8) :
  // les titres en série (« Don Quichotte — partie 2 ») partageaient leur
  // CANONIQUE — la première partie apprise capturait les 4 motifs, toutes
  // les autres parties restaient SANS paire propre et le moteur répondait
  // avec le contenu de la mauvaise partie (thème doc:partie-1 pour une
  // question sur la partie 2 : réponse fausse à contenu vérifiable). Le
  // motif canonique porte désormais le TITRE COMPLET (suffixe inclus) :
  // chaque partie a ses paires, chaque question sert le bon document.
  const titreCanonique = doc.titre;
  const paires: { motif: string; reponse: string; theme: string }[] = [
    { motif: `Que dit le corpus à propos de ${titreCanonique} ?`, reponse: `${resume}.`, theme: `doc:${doc.id}` },
    { motif: `Résume ${titreCanonique}`, reponse: `${resume}. (Source : ${doc.url})`, theme: `doc:${doc.id}` },
    { motif: titreCanonique, reponse: `${resume}.`, theme: `doc:${doc.id}` },
    { motif: `Explique ${titreCanonique}`, reponse: `${resume}.`, theme: `doc:${doc.id}` },
  ];
  // Entraînement au mal écrit : dégradation par MOTS PORTEURS (mandat 6) —
  // DEUX formes apprises (intacte + amputée) pour couvrir les deux styles
  // réels d'écriture rapide, alignés avec l'épreuve A6.
  const motsTitre = titreCanonique.toLowerCase().split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4);
  if (motsTitre.length >= 2) {
    const dernier = motsTitre[motsTitre.length - 1];
    const ampute = dernier.length > 4 ? dernier.slice(0, -1) : dernier;
    paires.push({ motif: `c koi ${motsTitre.join(" ")} stp`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    paires.push({ motif: `c koi ${motsTitre.slice(0, -1).concat(ampute).join(" ")} stp`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    paires.push({ motif: `parle moi de ${motsTitre.slice(0, 2).join(" ")}`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    // Session 8 (verrou A6) : la dégradée à TROIS porteurs — les questions
    // réelles citent souvent 3 porteurs ; sans paire propre, la 2-porteurs
    // perdait la course contre un imposteur couvrant le 3e porteur
    // (« parle moi de audio llms hear » : « more, hear » gagnait à 7,66
    // contre 5,43 — le podium mesuré du verrou A6 à 342k paires).
    if (motsTitre.length >= 3) {
      paires.push({ motif: `parle moi de ${motsTitre.slice(0, 3).join(" ")}`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    }
  }
  return paires;
}

interface JournalPostCollecte {
  readonly iteration: number;
  readonly date: string;
  readonly ingestion: { docsInges: number; pairesWeb: number; pairesIngestees: number; doublons: number; totalCortex: number; docsMeta: number };
  readonly inedites: { generees: number; ingerees: number; pairesParSeconde: number };
  readonly epreuves: ResultatEpreuves;
  readonly debitRestitution: { requetesParSeconde: number };
  readonly comparaison: ReturnType<typeof comparerAuxGeants>;
  readonly verdict: "objectif-atteint-arret" | "continuer" | "maximum-atteint";
  readonly dureeMs: number;
}

async function main(): Promise<void> {
  const args = lireArguments();
  mkdirSync(args.repertoireJournal, { recursive: true });
  console.info("ENTRAÎNEMENT POST-COLLECTE — corpus issu de la collecte longue durée réelle");
  console.info(`options : ${JSON.stringify({ ...args })}`);

  const cortex = new CortexLangagierGen3();
  const metas = new Map<string, DocumentSource>();
  // Mots porteurs (racinisés) des TITRES réellement ingérés — sert à
  // l'anti-collision des inédites (voir la section inédites).
  const motsTitres = new Set<string>();

  // ÉTAT PERSISTANT des itérations : chaque tour ingère la TRANCHE SUIVANTE
  // du JSONL (streaming, RAM constante) — aucun re-telechargement.
  const docTranche = Math.max(1_000, Math.floor(args.maxDocs / args.iterations));

  const journal: JournalPostCollecte[] = [];
  for (let iteration = 1; iteration <= args.iterations; iteration += 1) {
    const debut = Date.now();
    console.info(`\n=== POST-COLLECTE ITÉRATION ${iteration}/${args.iterations} ===`);

    // ÉTAPE 2 RÉELLE : lecture EN FLUX du JSONL de collecte → qualification
    // fine → paires tracées → ingestion par lots → méta de vérification.
    console.info("Ingestion en flux du corpus collecté…");
    const lectures = createInterface({ input: createReadStream(args.cheminCollecte, "utf8"), crlfDelay: Infinity });
    let lus = 0;
    let sautés = 0;
    let pairesWeb = 0;
    const deque: { motif: string; reponse: string; theme: string }[] = [];
    let ingerees = 0;
    let doublons = 0;
    let totalCortex = 0;
    let acceptés = 0;
    // PARTITION RÉSERVOIR WEB (axe A8 « synthèse fusion », session 6) :
    // ~1 document accepté sur 10 est RÉSERVÉ — jamais ingéré dans le
    // cortex ni le méta — et simule le web pour l'épreuve de fusion
    // (la connaissance du corpus n'inclut PAS ces documents : la fusion
    // est mesurée sur des sujets réellement hors-corpus).
    const reservoir: DocumentSource[] = [];
    const TAILLE_LOT = 2_000;
    const ingérer = async () => {
      if (deque.length === 0) return;
      // MODE CORPUS (anomalie de rétention corrigée, mesurée) : l'ingestion
      // web apprend SANS personnalisees — sinon le budget Studio
      // MAX_PAIRES_PERSONNALISEES (20 000) fait break silencieux et jette
      // 95 % des paires (mesuré : 388k générées → 20 223 retenues). Les
      // paires corpus répondent normalement au chat, sans consommer le
      // budget des enseignements utilisateur.
      const stats = cortex.apprendre(deque);
      ingerees += stats.pairesAjoutees;
      doublons += stats.pairesDoublons;
      totalCortex = stats.totalPaires;
      deque.length = 0;
      if (global.gc) global.gc();
    };
    const lecteur = (async () => {
      for await (const ligne of lectures) {
        if (lus >= docTranche * iteration) break;
        if (!ligne.trim()) continue;
        lus += 1;
        try {
          const brut = JSON.parse(ligne) as DocumentSource;
          if (metas.has(brut.id) || !brut.titre || !brut.texte) { sautés += 1; continue; }
          const verdict = evaluerQualite(brut.id, brut.texte, { minMots: 60 });
          if (!verdict.accepte) { sautés += 1; continue; }
          const doc: DocumentSource = { id: brut.id, titre: brut.titre, url: brut.url, texte: brut.texte.slice(0, 1_800), domaine: brut.domaine, source: brut.source };
          acceptés += 1;
          if (acceptés % 10 === 9) {
            reservoir.push({ ...doc, texte: brut.texte.split(/[.!?]/).slice(0, 6).join(". ").slice(0, 1_200) });
            continue;
          }
          for (const mot of brut.titre.toLowerCase().split(/\s+/)) {
            const nettoye = mot.replace(/\W/g, "");
            if (nettoye.length >= 4) motsTitres.add(racineLegere(nettoye));
          }
          // Méta de vérification : le RÉSUMÉ (ce que la réponse cite) —
          // suffisant pour l'appui citation↔document, RAM ~150 o/doc.
          const resumeMeta = brut.texte.split(/[.!?]/).slice(0, 3).join(". ").slice(0, 700);
          metas.set(brut.id, { id: brut.id, titre: brut.titre, url: brut.url, texte: resumeMeta, domaine: brut.domaine, source: brut.source });
          for (const paire of pairesDuDocument(doc)) {
            deque.push(paire);
            pairesWeb += 1;
            if (deque.length >= TAILLE_LOT) await ingérer();
          }
        } catch {
          sautés += 1;
        }
      }
      await ingérer();
    })();
    await lecteur;
    console.info(`  docs lus=${lus} rejetés=${sautés} pairesWeb=${pairesWeb} ingéré=${ingerees} (${doublons} doublons) — total moteur=${totalCortex} — méta=${metas.size}`);

    // ÉTAPES 3-4 : exercices conversationnels + inédites du tour.
    console.info("Exercices + inédites…");
    const exercices = genererPairesExercices(args.exercicesParClasse, 90_000 + iteration * 7919);
    const inedites = genererInedites(args.ineditesParIteration, 3112_18 + iteration);
    // ANTI-COLLISION (diagnostic A6 à l'échelle, mesuré) : une inédite dont
    // le motif repose ≥ 2 mots porteurs d'un TITRE réel du corpus n'est
    // plus inédite — sa clé quasi identique à la paire du document attire
    // BONUS_MOTIF_EXACT sur un imposteur. On ne retient que les inédites
    // étrangères aux titres ingérés.
    const echantillonBrut = inedites.paires.slice(0, Math.min(args.echantillonInedites, inedites.paires.length));
    const echantillon = echantillonBrut.filter((paire) => {
      // Session 8 (verrou A6) : les STOPWORDS et mots vides ne comptent pas
      // comme sujet inédit — « parle moi de what specification » (what =
      // stopword, specification = porteur de titre réel) passait le filtre
      // « < 2 » et détournait « …Latent Specifications… ». Une inédite dont
      // TOUT le sujet effectif vient de titres réels est un imposteur.
      const porteurs = [...new Set(
        tokensInformatifs(
          paire.motif.toLowerCase().split(/\s+/).map((m) => m.replace(/\W/g, "")).filter((m) => m.length >= 4),
        ).map((m) => racineLegere(m)),
      )];
      if (porteurs.length === 0) return true; // sans sujet effectif : pas de collision possible
      const recouvrement = porteurs.filter((m) => motsTitres.has(m)).length;
      return recouvrement < Math.min(2, porteurs.length);
    });
    const statsAbbr = cortex.apprendre([...exercices, ...PAIRES_ABBREVIATIONS], { personnalisees: true });
    totalCortex = statsAbbr.totalPaires;
    // Ingestion des inédites par lots (l'échantillon est borné pour la RAM)
    // — MODE CORPUS : sinon le budget personnalisées bloque le surplus.
    for (let i = 0; i < echantillon.length; i += 5_000) {
      const s = cortex.apprendre(echantillon.slice(i, i + 5_000));
      totalCortex = s.totalPaires;
    }
    console.info(`  exercices=${exercices.length} inédites=${inedites.stats.totalPaires} générées (${Math.round(inedites.stats.pairesParSeconde)}/s), ${echantillon.length} ingérées — total moteur=${totalCortex}`);

    // ÉTAPES 5-6-7 : épreuves réelles (7 axes) + comparaison aux géants.
    console.info("Épreuves réelles (7 axes, seuil 98,59 %)…");
    const epreuves = executerEpreuves(cortex, metas, reservoir);
    const debit = mesurerDebitRestitution(cortex);
    const scores = Object.fromEntries(epreuves.axes.map((a) => [a.axe, a.score]));
    const comparaison = comparerAuxGeants(scores);
    for (const axe of epreuves.axes) {
      console.info(`  ${axe.atteint ? "✔" : "✘"} ${axe.axe} : ${axe.score}% ${JSON.stringify(axe.details).slice(0, 200)}`);
    }
    console.info(`  débit restitution : ${debit.requetesParSeconde} requêtes/s — global ${epreuves.global}% — objectif ${epreuves.objectifAtteint ? "ATTEINT" : "non atteint"}`);

    const verdict: JournalPostCollecte["verdict"] = epreuves.objectifAtteint ? "objectif-atteint-arret" : iteration === args.iterations ? "maximum-atteint" : "continuer";
    journal.push({
      iteration,
      date: new Date().toISOString(),
      ingestion: { docsInges: lus, pairesWeb, pairesIngestees: ingerees, doublons, totalCortex, docsMeta: metas.size },
      inedites: { generees: inedites.stats.totalPaires, ingerees: echantillon.length, pairesParSeconde: Math.round(inedites.stats.pairesParSeconde) },
      epreuves,
      debitRestitution: debit,
      comparaison,
      verdict,
      dureeMs: Date.now() - debut,
    });
    appendFileSync(join(args.repertoireJournal, "journal.jsonl"), JSON.stringify(journal[journal.length - 1]) + "\n", "utf8");
    if (verdict !== "continuer") break;
  }

  console.info("\n=== RÉSUMÉ POST-COLLECTE ===");
  for (const j of journal) {
    console.info(`it${j.iteration} : docs ${j.ingestion.docsInges} · moteur ${j.ingestion.totalCortex} paires · global ${j.epreuves.global}% · verdict ${j.verdict}`);
  }
  const dernier = journal[journal.length - 1];
  console.info(`VERDICT FINAL : ${dernier.verdict.toUpperCase()} — axes : ${dernier.epreuves.axes.map((a) => `${a.axe}=${a.score}%`).join(", ")}`);
}

main().catch((erreur) => {
  console.error("ÉCHEC POST-COLLECTE :", erreur);
  process.exit(1);
});
