/* DEBUG A6 — où casse exactement la chaîne dégradée ? */
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { evaluerQualite } from "@/data/curator/quality";
import { genererPairesExercices } from "@/lib/entrainement-masse/gabarits-problemes";
import { genererInedites } from "@/lib/entrainement-masse/inedites";
import { PAIRES_ABBREVIATIONS, resoudre } from "@/lib/entrainement-masse/resolveur";
import type { DocumentSource } from "@/lib/entrainement-masse/sources-web";

const porteurs = (t: string): string[] =>
  t.split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4).slice(0, 3);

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
  const lectures = createInterface({ input: createReadStream("/home/z/my-project/work/collecte-fixe.jsonl", "utf8"), crlfDelay: Infinity });
  let lus = 0;
  let docsAcceptes = 0;
  let pairesGenerees = 0;
  const docs: DocumentSource[] = [];
  const deque: { motif: string; reponse: string; theme: string }[] = [];
  let totalAjoutees = 0;
  let totalDoublons = 0;
  for await (const ligne of lectures) {
    if (lus >= 1000) break;
    lus += 1;
    const brut = JSON.parse(ligne) as DocumentSource;
    const verdict = evaluerQualite(brut.id, brut.texte, { minMots: 60 });
    if (!verdict.accepte || metas.has(brut.id)) continue;
    const doc: DocumentSource = { id: brut.id, titre: brut.titre, url: brut.url, texte: brut.texte.slice(0, 1800), domaine: brut.domaine, source: brut.source };
    metas.set(brut.id, { ...doc, texte: resumeDe(doc) });
    docs.push(doc);
    const paires = pairesDuDocument(doc);
    pairesGenerees += paires.length;
    deque.push(...paires);
    docsAcceptes += 1;
    if (deque.length >= 2000) {
      const s = cortex.apprendre(deque, { personnalisees: true });
      totalAjoutees += s.pairesAjoutees;
      totalDoublons += s.pairesDoublons;
      deque.length = 0;
    }
  }
  if (deque.length > 0) {
    const s = cortex.apprendre(deque, { personnalisees: true });
    totalAjoutees += s.pairesAjoutees;
    totalDoublons += s.pairesDoublons;
  }
  console.info(`docs lus=${lus} acceptés=${docsAcceptes} paires générées=${pairesGenerees} ajoutées=${totalAjoutees} doublons=${totalDoublons} moteur=${(cortex as unknown as { paires: { length: number } }).paires.length} — écart perdu=${pairesGenerees - totalAjoutees - totalDoublons}`);

  // Les inédites avalent-elles quelque chose ?
  const inedites = genererInedites(5000, 777);
  const avant = (cortex as unknown as { paires: { length: number } }).paires.length;
  const s2 = cortex.apprendre(inedites.paires.slice(0, 2000), { personnalisees: true });
  console.info(`inédites : 2000 soumises → ajoutées=${s2.pairesAjoutees} doublons=${s2.pairesDoublons} moteur ${avant}→${(cortex as unknown as { paires: { length: number } }).paires.length}`);

  // Épreuves A6 simulées sur les 30 premiers docs : où casse la chaîne ?
  const DEGRADATIONS = [
    (t: string) => `c koi ${porteurs(t).join(" ").toLowerCase()} ?`,
    (t: string) => `explik moi ${porteurs(t).slice(0, 2).join(" ").toLowerCase()} stp`,
    (t: string) => `${porteurs(t).join(" ").toLowerCase()} c koi ca`,
    (t: string) => `parle moi de ${porteurs(t).join(" ").toLowerCase()}`,
    (t: string) => `q est ce que ${porteurs(t).slice(0, 2).join(" ").toLowerCase()}`,
  ];
  let reussies = 0;
  const diagnostics: string[] = [];
  for (let i = 0; i < Math.min(30, docs.length); i += 1) {
    const doc = docs[i];
    const degrade = DEGRADATIONS[i % DEGRADATIONS.length](doc.titre);
    const reponse = resoudre(degrade, cortex, metas, { autoriserWeb: false });
    const bon = !reponse.refus && reponse.texte.includes(resumeDe(doc).slice(0, 60).slice(0, 40));
    if (bon) reussies += 1;
    else if (diagnostics.length < 6) {
      const rep = cortex.repondre(degrade);
      diagnostics.push(`req="${degrade.slice(0, 60)}" → outil=${reponse.outil} refus=${reponse.refus ?? false} | cortex=${rep ? `score=${rep.score} theme=${rep.theme === `doc:${doc.id}` ? "BON" : "MAUVAIS"} cleMatch=${(rep.cle ?? "").length > 0}` : "NULL"}`);
    }
  }
  console.info(`A6 mini : ${reussies}/30 réussies`);
  for (const d of diagnostics) console.info(`  ${d}`);
  void genererPairesExercices;
  void PAIRES_ABBREVIATIONS;
}
main().catch((e) => { console.error(e); process.exit(1); });
