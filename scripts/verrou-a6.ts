/* ------------------------------------------------------------------ */
/* VERROU A6 — boucle instrumentée : reproduit EXACTEMENT les conditions */
/* de entrainement-post-collecte (ingestion 70 627 docs via le curator,  */
/* exercices 200 + PAIRES_ABBREVIATIONS personnalisées, inédites 400k    */
/* seed 3112_18, échantillon 90k filtré anti-collision) puis relance les */
/* 60 questions A6 et trace CHAQUE échec : coupures de gardes du bon     */
/* document + top-3 lexical + verdicts. But : les 3 refus résiduels      */
/* (57/60) de session 7, dans l'interaction avec les inédites.           */
/* ------------------------------------------------------------------ */
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";

import { CortexLangagierGen3, racineLegere, tokensInformatifs } from "@/lib/neural/generation/language";
import { evaluerQualite } from "@/data/curator/quality";
import { genererPairesExercices, rngDepuisSeedMasse } from "@/lib/entrainement-masse/gabarits-problemes";
import { genererInedites } from "@/lib/entrainement-masse/inedites";
import { PAIRES_ABBREVIATIONS } from "@/lib/entrainement-masse/resolveur";
import { resoudre } from "@/lib/entrainement-masse/resolveur";
import type { DocumentSource } from "@/lib/entrainement-masse/sources-web";

/* Copie FIDÈLE de pairesDuDocument (scripts/entrainement-post-collecte.ts). */
function pairesDuDocument(doc: DocumentSource): { motif: string; reponse: string; theme: string }[] {
  const resume = doc.texte.split(/[.!?]/).slice(0, 3).join(". ").slice(0, 700);
  const titreCanonique = doc.titre;
  const paires: { motif: string; reponse: string; theme: string }[] = [
    { motif: `Que dit le corpus à propos de ${titreCanonique} ?`, reponse: `${resume}.`, theme: `doc:${doc.id}` },
    { motif: `Résume ${titreCanonique}`, reponse: `${resume}. (Source : ${doc.url})`, theme: `doc:${doc.id}` },
    { motif: titreCanonique, reponse: `${resume}.`, theme: `doc:${doc.id}` },
    { motif: `Explique ${titreCanonique}`, reponse: `${resume}.`, theme: `doc:${doc.id}` },
  ];
  const motsTitre = titreCanonique.toLowerCase().split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4);
  if (motsTitre.length >= 2) {
    const dernier = motsTitre[motsTitre.length - 1];
    const ampute = dernier.length > 4 ? dernier.slice(0, -1) : dernier;
    paires.push({ motif: `c koi ${motsTitre.join(" ")} stp`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    paires.push({ motif: `c koi ${motsTitre.slice(0, -1).concat(ampute).join(" ")} stp`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
    paires.push({ motif: `parle moi de ${motsTitre.slice(0, 2).join(" ")}`, reponse: `${resume}.`, theme: `doc:${doc.id}` });
  }
  return paires;
}

/* Copie FIDÈLE des dégradations de l'épreuve (lib/entrainement-masse/epreuves.ts). */
const porteurs = (t: string): string[] =>
  t.split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4).slice(0, 3);
const DEGRADATIONS: readonly ((titre: string) => string)[] = [
  (t) => `c koi ${porteurs(t).join(" ").toLowerCase()} ?`,
  (t) => `explik moi ${porteurs(t).slice(0, 2).join(" ").toLowerCase()} stp`,
  (t) => `${porteurs(t).join(" ").toLowerCase()} c koi ca`,
  (t) => `parle moi de ${porteurs(t).join(" ").toLowerCase()}`,
  (t) => `q est ce que ${porteurs(t).slice(0, 2).join(" ").toLowerCase()}`,
];

async function main(): Promise<void> {
  const chemin = process.argv[2] ?? "/home/z/my-project/work/collecte-fusion.jsonl";
  const cortex = new CortexLangagierGen3();
  const metas = new Map<string, DocumentSource>();
  const motsTitres = new Set<string>();
  const TAILLE_LOT = 2_000;
  let ingerees = 0, doublons = 0, totalCortex = 0, lus = 0, sautés = 0, acceptés = 0, pairesWeb = 0;
  const reservoir: DocumentSource[] = [];
  const deque: { motif: string; reponse: string; theme: string }[] = [];
  const ingérer = async (): Promise<void> => {
    if (deque.length === 0) return;
    const stats = cortex.apprendre(deque);
    ingerees += stats.pairesAjoutees;
    doublons += stats.pairesDoublons;
    totalCortex = stats.totalPaires;
    deque.length = 0;
    if (global.gc) global.gc();
  };
  const lectures = createInterface({ input: createReadStream(chemin, "utf8"), crlfDelay: Infinity });
  const lecteur = (async () => {
    for await (const ligne of lectures) {
      if (lus >= 70_627) break;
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

  // Exercices + inédites : paramètres IDENTIQUES à la boucle (iteration 0),
  // anti-collision session 8 (stopwords exclus du sujet effectif).
  const exercices = genererPairesExercices(200, 90_000);
  const inedites = genererInedites(400_000, 3112_18);
  const echantillonBrut = inedites.paires.slice(0, Math.min(90_000, inedites.paires.length));
  const echantillon = echantillonBrut.filter((paire) => {
    const porteursInedite = [...new Set(
      tokensInformatifs(
        paire.motif.toLowerCase().split(/\s+/).map((m) => m.replace(/\W/g, "")).filter((m) => m.length >= 4),
      ).map((m) => racineLegere(m)),
    )];
    if (porteursInedite.length === 0) return true;
    const recouvrement = porteursInedite.filter((m) => motsTitres.has(m)).length;
    return recouvrement < Math.min(2, porteursInedite.length);
  });
  const statsAbbr = cortex.apprendre([...exercices, ...PAIRES_ABBREVIATIONS], { personnalisees: true });
  totalCortex = statsAbbr.totalPaires;
  for (let i = 0; i < echantillon.length; i += 5_000) {
    const s = cortex.apprendre(echantillon.slice(i, i + 5_000));
    totalCortex = s.totalPaires;
  }
  console.info(`  exercices=${exercices.length} inédites=${inedites.stats.totalPaires} générées, ${echantillon.length} ingérées — total moteur=${totalCortex}`);

  // Les 60 questions A6, déterministes comme l'épreuve réelle.
  const docs = [...metas.values()];
  let reussies = 0;
  interface Echec { question: string; doc: DocumentSource; outil: string | null; refus: boolean; diagnostic: string }
  const echecs: Echec[] = [];
  for (let i = 0; i < 60; i += 1) {
    const doc = docs[Math.floor(rngDepuisSeedMasse(7_000 + i)() * docs.length)];
    const question = DEGRADATIONS[i % DEGRADATIONS.length](doc.titre);
    const reponse = resoudre(question, cortex, metas, { autoriserWeb: false });
    const ok = !reponse.refus && reponse.outil === "corpus";
    if (ok) { reussies += 1; continue; }
    const repCortex = cortex.repondre(question);
    echecs.push({
      question,
      doc,
      outil: reponse.outil,
      refus: Boolean(reponse.refus),
      diagnostic: repCortex
        ? `s=${repCortex.score.toFixed(3)} th=${repCortex.theme === `doc:${doc.id}` ? "BON" : "FAUX"} motif="${(repCortex.motifGagnant ?? "?").slice(0, 70)}"`
        : "NULL",
    });
  }
  console.info(`\n=== A6 : ${reussies}/60 (${((reussies / 60) * 100).toFixed(2)}%) — ${echecs.length} échecs ===`);
  for (const e of echecs) {
    console.info(`\n── ÉCHEC : "${e.question}" ← titre="${e.doc.titre}"`);
    console.info(`    resoudre: outil=${e.outil} refus=${e.refus} | cortex: ${e.diagnostic}`);
    // Trace ciblé : toutes les coupures + le top-3 lexical des paires du
    // document attendu (token traceur = premier porteur du titre).
    process.env.GEN3_TRACE_TOKEN = (porteurs(e.doc.titre)[0] ?? "zzinconnu").toLowerCase();
    const docId = e.doc.id;
    const interne = cortex as unknown as { paires: { theme: string; motif: string; cle: string; tokens: Set<string> }[] };
    for (const [indice, paire] of interne.paires.entries()) {
      if (paire.theme !== `doc:${docId}`) continue;
      cortex.repondre(e.question);
      console.info(`    [paire doc] motif="${paire.motif.slice(0, 72)}" tokens=[${[...paire.tokens].slice(0, 10).join(",")}]`);
    }
    delete process.env.GEN3_TRACE_TOKEN;
  }
}

main();
