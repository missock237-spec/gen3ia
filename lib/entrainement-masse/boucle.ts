/* ------------------------------------------------------------------ */
/* LA BOUCLE D'ENTRAÎNEMENT DE MASSE DU MANDAT                            */
/*                                                                        */
/* 1. récolte web réelle → 2. implémentation dans le corpus →             */
/* 3. exercices + méthodes conversationnelles → 4. millions de données    */
/* inédites → 5-6. entraînement réel + épreuves (7 axes) →                */
/* 7. comparaison aux géants → verdict.                                   */
/*                                                                        */
/* ARRÊT UNIQUEMENT si tous les axes ≥ 98,59 % (objectif du mandat).      */
/* Maximum 5 itérations. Chaque nombre du journal est MESURÉ.             */
/* ------------------------------------------------------------------ */
import { mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";

import { CortexLangagierGen3 } from "@/lib/neural/generation/language";

import { recolterEnMasse, type DocumentSource, type ResultatRecolteMasse } from "./sources-web";
import { genererPairesExercices } from "./gabarits-problemes";
import { genererInedites } from "./inedites";
import { executerEpreuves, mesurerDebitRestitution, type ResultatEpreuves } from "./epreuves";
import { comparerAuxGeants } from "./comparaison-geants";
import { PAIRES_ABBREVIATIONS } from "./resolveur";
import { statfsSync } from "node:fs";

export interface OptionsBoucle {
  readonly maxIterations?: number;
  readonly requetesParDomaine?: number;
  readonly exercicesParClasse?: number;
  /** Données inédites GÉNÉRÉES par itération (mandat : millions). */
  readonly ineditesParIteration?: number;
  /** Échantillon des inédites RÉELLEMENT ingéré par le moteur (le reste
   * est persisté dans le corpus fichier — la mémoire du moteur est
   * bornée, c'est dit et mesuré). */
  readonly echantillonIneditesIngeere?: number;
  readonly repertoireJournal?: string;
}

export interface JournalIteration {
  readonly iteration: number;
  readonly date: string;
  readonly recolte: Pick<ResultatRecolteMasse, "bruts" | "acceptes" | "rejetes" | "dedup" | "docsParSeconde" | "dureeMs"> & { parDomaine: Record<string, number>; joursVers10MParDomaine: number };
  readonly corpusWeb: { paires: number };
  readonly exercices: { paires: number };
  readonly inedites: { generees: number; persistees: number; ingerees: number; generationPairesParSeconde: number };
  readonly ingestion: { pairesIngestees: number; pairesDoublons: number; vocabulaire: number; totalPairesCortex: number };
  readonly debitRestitution: { requetesParSeconde: number };
  readonly epreuves: ResultatEpreuves;
  readonly comparaison: ReturnType<typeof comparerAuxGeants>;
  readonly verdict: "objectif-atteint-arret" | "continuer" | "maximum-atteint";
  readonly dureeMs: number;
}

/** Construit les paires conversationnelles du corpus web (traçables :
 * thème = doc:<id> → le résolveur VÉRIFIE la citation contre le document
 * réel stocké). */
function pairesCorpusWeb(documents: readonly DocumentSource[]): { motif: string; reponse: string; theme: string }[] {
  const paires: { motif: string; reponse: string; theme: string }[] = [];
  for (const doc of documents) {
    const resume = doc.texte.split(/[.!?]/).slice(0, 3).join(". ").slice(0, 700);
    // TITRE CANONIQUE : sans suffixe de découpage (« — section 111 ») qui
    // n'existe pas dans les requêtes réelles des utilisateurs.
    const titreCanonique = doc.titre.replace(/\s*—\s*section \d+$/i, "");
    paires.push({ motif: `Que dit le corpus à propos de ${titreCanonique} ?`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    paires.push({ motif: `Résume ${titreCanonique}`, reponse: `${resume}. (Source : ${doc.url})`, theme: `doc:${doc.id}` });
    // Le TITRE comme motif direct + variantes d'intention : une requête
    // dégradée ou reformulée (« c koi X ? », « explik moi X », « définis
    // X ») matche par son lexique (mandat point 6 — mal écrit, incomplet).
    paires.push({ motif: titreCanonique, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    paires.push({ motif: `Explique ${titreCanonique}`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    paires.push({ motif: `Définis ${titreCanonique}`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    // ENTRAÎNEMENT AU MAL ÉCRIT (mandat point 6) : versions dégradées par
    // MOTS PORTEURS sont APPRISES — gen3 comprend les fautes parce qu'il
    // les a étudiées (amputation du dernier mot porteur, comme un sms).
    const motsTitre = titreCanonique.toLowerCase().split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4);
    if (motsTitre.length >= 2) {
      const dernier = motsTitre[motsTitre.length - 1];
      const ampute = dernier.length > 4 ? dernier.slice(0, -1) : dernier;
      paires.push({ motif: `c koi ${motsTitre.slice(0, -1).concat(ampute).join(" ")} stp`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
      if (motsTitre.length >= 3) {
        const avantDernier = motsTitre[motsTitre.length - 2];
        const ampute2 = avantDernier.length > 4 ? avantDernier.slice(0, -1) : avantDernier;
        const variant = motsTitre.slice(0, -2).concat([ampute2, dernier]).join(" ");
        paires.push({ motif: `explik moi ${variant} la`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
      }
    }
  }
  return paires;
}

/** ÉTAPE 2 (corpus web), 3 (exercices) et 4 (inédites) — ingestion RÉELLE
 * du moteur par lots, persistance complète des inédites sur disque. */
async function ingesterTout(
  cortex: CortexLangagierGen3,
  paquet: readonly { motif: string; reponse: string; theme: string }[],
): Promise<{ ingerees: number; doublons: number; vocabulaire: number; total: number }> {
  let ingerees = 0;
  let doublons = 0;
  let vocabulaire = 0;
  let total = 0;
  const TAILLE_LOT = 2_000;
  for (let i = 0; i < paquet.length; i += TAILLE_LOT) {
    const stats = cortex.apprendre(paquet.slice(i, i + TAILLE_LOT), { personnalisees: true });
    ingerees += stats.pairesAjoutees;
    doublons += stats.pairesDoublons;
    vocabulaire = stats.vocabulaire;
    total = stats.totalPaires;
    // Yield au garbage collector (évite le pinning mémoire sur 1 M+ paires).
    if (global.gc && i % 50_000 === 0) global.gc();
  }
  return { ingerees, doublons, vocabulaire, total };
}

function persisterInedites(repertoire: string, iteration: number, paires: readonly { motif: string; reponse: string; theme: string }[]): number {
  const chemin = join(repertoire, `corpus-inedites-it${iteration}.jsonl`);
  let ecrites = 0;
  const TAILLE_LOT = 50_000;
  for (let i = 0; i < paires.length; i += TAILLE_LOT) {
    const lot = paires.slice(i, i + TAILLE_LOT).map((p) => JSON.stringify({ motif: p.motif, reponse: p.reponse, theme: p.theme })).join("\n");
    appendFileSync(chemin, lot + "\n", "utf8");
    ecrites += paires.slice(i, i + TAILLE_LOT).length;
  }
  return ecrites;
}

/** LA BOUCLE COMPLÈTE du mandat — exécution RÉELLE. */
export async function executerBoucle(options: OptionsBoucle = {}): Promise<{ journal: JournalIteration[]; cortex: CortexLangagierGen3; documents: Map<string, DocumentSource> }> {
  const maxIterations = options.maxIterations ?? 5;
  const requetesParDomaine = options.requetesParDomaine ?? 10;
  const exercicesParClasse = options.exercicesParClasse ?? 400;
  const ineditesParIteration = options.ineditesParIteration ?? 1_000_000;
  const echantillonInedites = options.echantillonIneditesIngeere ?? 100_000;
  const repertoire = options.repertoireJournal ?? "var/entrainement-masse";
  mkdirSync(repertoire, { recursive: true });

  const cortex = new CortexLangagierGen3();
  const documents = new Map<string, DocumentSource>();
  const journal: JournalIteration[] = [];

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    const debutIteration = Date.now();
    console.info(`\n=== ITÉRATION ${iteration}/${maxIterations} ===`);

    // ÉTAPE 1 — récolte web RÉELLE.
    console.info("Étape 1 : récolte web réelle (20 domaines)…");
    const recolte = await recolterEnMasse({ requetesParDomaine });
    for (const doc of recolte.documents) documents.set(doc.id, doc);
    console.info(`  récolté : ${recolte.acceptes} docs qualifiés (${recolte.bruts} bruts, ${recolte.dedup} doublons) — ${recolte.docsParSeconde.toFixed(1)} docs/s — projection 10M/domaine : ${recolte.projection.joursVers10MParDomaine.toFixed(1)} jours`);
    // Garde disque (persistance des inédites).
    let persistMax = ineditesParIteration;
    try {
      const espace = statfsSync(repertoire);
      const libreGo = (espace.bsize * espace.bavail) / 1e9;
      if (libreGo < 3) {
        persistMax = Math.min(ineditesParIteration, 300_000);
        console.info(`  garde disque : ${libreGo.toFixed(1)} Go libres — persistance limitée à ${persistMax}`);
      }
    } catch { /* pas de statfs — on garde le plan */ }

    // ÉTAPES 2 + 3 + 4 — corpus web, exercices conversationnels, inédites.
    console.info("Étapes 2-4 : corpus web + exercices + données inédites…");
    const pairesWeb = pairesCorpusWeb(recolte.documents);
    const pairesExercices = genererPairesExercices(exercicesParClasse, 50_000 + iteration * 7919);
    const inedites = genererInedites(ineditesParIteration, 2026_12_18 + iteration);
    const persistees = persisterInedites(repertoire, iteration, inedites.paires);
    console.info(`  web : ${pairesWeb.length} paires · exercices : ${pairesExercices.length} paires · inédites : ${inedites.stats.totalPaires} générées (${Math.round(inedites.stats.pairesParSeconde)}/s), ${persistees} persistées`);

    // INGESTION RÉELLE du moteur (échantillon borné pour la mémoire — mesuré).
    console.info("Ingestion réelle du moteur…");
    const echantillon = inedites.paires.slice(0, Math.min(echantillonInedites, inedites.paires.length));
    const ingestion = await ingesterTout(cortex, [...pairesWeb, ...pairesExercices, ...PAIRES_ABBREVIATIONS, ...echantillon]);
    console.info(`  ingéré : ${ingestion.ingerees} nouvelles paires (${ingestion.doublons} doublons) — vocabulaire ${ingestion.vocabulaire} — total moteur : ${ingestion.total}`);

    // ÉTAPES 5-6-7 — épreuves réelles (7 axes) + comparaison aux géants.
    console.info("Épreuves réelles (7 axes du seuil 98,59 %)…");
    const epreuves = executerEpreuves(cortex, documents);
    const debit = mesurerDebitRestitution(cortex);
    const scores = Object.fromEntries(epreuves.axes.map((a) => [a.axe, a.score]));
    const comparaison = comparerAuxGeants(scores);
    for (const axe of epreuves.axes) {
      console.info(`  ${axe.atteint ? "✔" : "✘"} ${axe.axe} : ${axe.score}% (seuil ${axe.seuil}) ${JSON.stringify(axe.details).slice(0, 160)}`);
    }
    console.info(`  débit restitution : ${debit.requetesParSeconde} requêtes/s — score global : ${epreuves.global}% — objectif : ${epreuves.objectifAtteint ? "ATTEINT" : "non atteint"}`);

    // VERDICT du mandat.
    let verdict: JournalIteration["verdict"];
    if (epreuves.objectifAtteint) verdict = "objectif-atteint-arret";
    else if (iteration === maxIterations) verdict = "maximum-atteint";
    else verdict = "continuer";

    const entree: JournalIteration = {
      iteration,
      date: new Date().toISOString(),
      recolte: { bruts: recolte.bruts, acceptes: recolte.acceptes, rejetes: recolte.rejetes, dedup: recolte.dedup, docsParSeconde: Math.round(recolte.docsParSeconde * 10) / 10, dureeMs: recolte.dureeMs, parDomaine: recolte.parDomaine, joursVers10MParDomaine: Math.round(recolte.projection.joursVers10MParDomaine * 10) / 10 },
      corpusWeb: { paires: pairesWeb.length },
      exercices: { paires: pairesExercices.length },
      inedites: { generees: inedites.stats.totalPaires, persistees, ingerees: echantillon.length, generationPairesParSeconde: Math.round(inedites.stats.pairesParSeconde) },
      ingestion: { pairesIngestees: ingestion.ingerees, pairesDoublons: ingestion.doublons, vocabulaire: ingestion.vocabulaire, totalPairesCortex: ingestion.total },
      debitRestitution: debit,
      epreuves,
      comparaison,
      verdict,
      dureeMs: Date.now() - debutIteration,
    };
    journal.push(entree);
    appendFileSync(join(repertoire, "journal.jsonl"), JSON.stringify(entree) + "\n", "utf8");

    if (verdict !== "continuer") break;
  }

  return { journal, cortex, documents };
}
