/* DEBUG A4 À L'ÉCHELLE — les 5-6 citations invérifiables de
 * verification-sources : pour CHAQUE question A4 invalide, dire POURQUOI :
 * (a) refus (faux refus ?), (b) theme doc:X absent du méta (évincé),
 * (c) verifiee=false (ratio d'appuis < 50 % — troncature/gabarit).
 * Reproduit l'ingestion de la boucle sur un corpus PARTIEL (fusion v1+v3). */
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { evaluerQualite } from "@/data/curator/quality";
import { genererInedites } from "@/lib/entrainement-masse/inedites";
import { genererPairesExercices, rngDepuisSeedMasse } from "@/lib/entrainement-masse/gabarits-problemes";
import { PAIRES_ABBREVIATIONS, resoudre } from "@/lib/entrainement-masse/resolveur";
import type { DocumentSource } from "@/lib/entrainement-masse/sources-web";

const resumeDe = (doc: DocumentSource): string =>
  doc.texte.split(/[.!?]/).slice(0, 3).join(". ").slice(0, 700);

function pairesDuDocument(doc: DocumentSource) {
  const resume = resumeDe(doc);
  const titreCanonique = doc.titre.replace(/\s*—\s*(partie|section)\s*\d+$/i, "");
  const paires = [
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

async function main() {
  const cortex = new CortexLangagierGen3();
  const metas = new Map<string, DocumentSource>();
  const deque: { motif: string; reponse: string; theme: string }[] = [];
  let totalDocs = 0;
  const ingérer = (chemin: string, max: number): Promise<void> =>
    new Promise((resolve, reject) => {
      const lectures = createInterface({ input: createReadStream(chemin, "utf8"), crlfDelay: Infinity });
      let lus = 0;
      lectures.on("line", (ligne) => {
        if (lus >= max) { lectures.close(); lectures.removeAllListeners(); resolve(); return; }
        if (!ligne.trim()) return;
        lus += 1;
        try {
          const brut = JSON.parse(ligne) as DocumentSource;
          if (metas.has(brut.id) || !brut.titre || !brut.texte) return;
          const verdict = evaluerQualite(brut.id, brut.texte, { minMots: 60 });
          if (!verdict.accepte) return;
          const doc: DocumentSource = { id: brut.id, titre: brut.titre, url: brut.url, texte: brut.texte.slice(0, 1800), domaine: brut.domaine, source: brut.source };
          metas.set(brut.id, { id: brut.id, titre: brut.titre, url: brut.url, texte: brut.texte.split(/[.!?]/).slice(0, 3).join(". ").slice(0, 700), domaine: brut.domaine, source: brut.source });
          for (const paire of pairesDuDocument(doc)) { deque.push(paire); if (deque.length >= 2000) { cortex.apprendre(deque); deque.length = 0; } }
          totalDocs += 1;
        } catch { /* ligne corrompue ignorée */ }
      });
      lectures.on("close", resolve);
      lectures.on("error", reject);
    });
  await ingérer("/home/z/my-project/work/collecte/documents.jsonl", 16000);
  await ingérer("/home/z/my-project/work/collecte-v3/documents.jsonl", 20000);
  if (deque.length > 0) cortex.apprendre(deque);
  // Exercices + inédites comme la boucle finale.
  const exercices = genererPairesExercices(100, 20260115);
  cortex.apprendre([...exercices, ...PAIRES_ABBREVIATIONS], { personnalisees: true });
  const inedites = genererInedites(100000, 3112_19);
  for (let i = 0; i < 30000; i += 5000) cortex.apprendre(inedites.paires.slice(i, i + 5000));
  console.info(`ingestion partielle : docs=${totalDocs} méta=${metas.size} moteur=${(cortex as unknown as { paires: { length: number } }).paires.length}`);

  const docs = [...metas.values()];
  // A4 : les 150 questions, diagnostic de chaque invalide.
  const invalides: string[] = [];
  let valides = 0;
  let tests = 0;
  for (let i = 0; i < 150; i += 1) {
    const doc = docs[Math.floor(rngDepuisSeedMasse(5_000 + i)() * docs.length)];
    const question = `Que dit le corpus à propos de ${doc.titre} ?`;
    const reponse = resoudre(question, cortex, metas, { autoriserWeb: false });
    tests += 1;
    if (reponse.source?.verifiee) { valides += 1; continue; }
    const cause = reponse.refus
      ? `REFUS(${reponse.outil}) "${String(reponse.texte).slice(0, 60)}"`
      : reponse.source
        ? `VERIFIEE=FALSE (url=${reponse.source.url.slice(0, 40)})`
        : `SANS-SOURCE outil=${reponse.outil} th=${(reponse as unknown as { classe?: string }).classe ?? "?"}`;
    invalides.push(`[${i}] titre="${doc.titre.slice(0, 55)}" → ${cause}`);
  }
  console.info(`A4 partiel : ${valides}/${tests} valides`);
  for (const d of invalides.slice(0, 25)) console.info(`  ${d}`);

  // A6 rapide : 60 dégradations (rng 7000+i), effet du fix orphelin.
  const porteurs = (t: string): string[] => t.split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4).slice(0, 3);
  const DEGRADATIONS: readonly ((titre: string) => string)[] = [
    (t) => `c koi ${porteurs(t).join(" ").toLowerCase()} ?`,
    (t) => `explik moi ${porteurs(t).slice(0, 2).join(" ").toLowerCase()} stp`,
    (t) => `${porteurs(t).join(" ").toLowerCase()} c koi ca`,
    (t) => `parle moi de ${porteurs(t).join(" ").toLowerCase()}`,
    (t) => `q est ce que ${porteurs(t).slice(0, 2).join(" ").toLowerCase()}`,
  ];
  let reussiesA6 = 0;
  const echecsA6: string[] = [];
  for (let i = 0; i < 60; i += 1) {
    const doc = docs[Math.floor(rngDepuisSeedMasse(7_000 + i)() * docs.length)];
    const degrade = DEGRADATIONS[i % DEGRADATIONS.length](doc.titre);
    const reponse = resoudre(degrade, cortex, metas, { autoriserWeb: false });
    if (!reponse.refus && reponse.outil === "corpus") reussiesA6 += 1;
    else if (echecsA6.length < 6) {
      const rep = cortex.repondre(degrade);
      echecsA6.push(`dégradé="${degrade.slice(0, 55)}" ← titre="${doc.titre.slice(0, 40)}" outil=${reponse.outil} | cortex=${rep ? `s=${rep.score.toFixed(2)} th=${rep.theme === `doc:${doc.id}` ? "BON" : "FAUX"} motif="${(rep.motifGagnant ?? "?").slice(0, 45)}"` : "NULL"}`);
    }
  }
  console.info(`A6 partiel : ${reussiesA6}/60`);
  for (const e of echecsA6) console.info(`  ${e}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
