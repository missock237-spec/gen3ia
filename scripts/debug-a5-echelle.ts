/* DEBUG A5 À L'ÉCHELLE — d'où viennent les faux refus des questions
 * « Que dit le corpus à propos de X ? » sur le corpus fusionné 80k ?
 * Reproduit l'ingestion de la boucle finale (mode corpus) puis rejoue
 * EXACTEMENT les 60 questions réelles A5 (même tirage rng 9000+i) avec
 * diagnostic par refus : paire gagnante, thème attendu, garde fautive. */
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { evaluerQualite } from "@/data/curator/quality";
import { genererInedites } from "@/lib/entrainement-masse/inedites";
import { rngDepuisSeedMasse } from "@/lib/entrainement-masse/gabarits-problemes";
import { resoudre } from "@/lib/entrainement-masse/resolveur";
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

function rngDepuisSeedMasseLocal(seed: number): () => number {
  let etat = seed >>> 0 || 1;
  return (): number => {
    etat ^= etat << 13; etat >>>= 0;
    etat ^= etat >> 17;
    etat ^= etat << 5; etat >>>= 0;
    return etat / 0x100000000;
  };
}
void rngDepuisSeedMasseLocal;

async function main() {
  const cortex = new CortexLangagierGen3();
  const metas = new Map<string, DocumentSource>();
  const lectures = createInterface({ input: createReadStream("/home/z/my-project/work/collecte-fusion.jsonl", "utf8"), crlfDelay: Infinity });
  let lus = 0;
  let sautes = 0;
  let pairesWeb = 0;
  const deque: { motif: string; reponse: string; theme: string }[] = [];
  const ingérer = (): void => {
    if (deque.length === 0) return;
    const stats = cortex.apprendre(deque);
    deque.length = 0;
    if (global.gc) global.gc();
    void stats;
  };
  for await (const ligne of lectures) {
    if (lus >= 80000) break;
    if (!ligne.trim()) continue;
    lus += 1;
    try {
      const brut = JSON.parse(ligne) as DocumentSource;
      if (metas.has(brut.id) || !brut.titre || !brut.texte) { sautes += 1; continue; }
      const verdict = evaluerQualite(brut.id, brut.texte, { minMots: 60 });
      if (!verdict.accepte) { sautes += 1; continue; }
      const doc: DocumentSource = { id: brut.id, titre: brut.titre, url: brut.url, texte: brut.texte.slice(0, 1800), domaine: brut.domaine, source: brut.source };
      metas.set(brut.id, { id: brut.id, titre: brut.titre, url: brut.url, texte: brut.texte.split(/[.!?]/).slice(0, 3).join(". ").slice(0, 700), domaine: brut.domaine, source: brut.source });
      for (const paire of pairesDuDocument(doc)) { deque.push(paire); pairesWeb += 1; if (deque.length >= 2000) ingérer(); }
    } catch { sautes += 1; }
  }
  ingérer();
  console.info(`ingestion : lus=${lus} rejetés=${sautes} pairesWeb=${pairesWeb} moteur=${(cortex as unknown as { paires: unknown[] }).paires.length} méta=${metas.size}`);

  // Inédites : mêmes paramètres que la boucle finale.
  const inedites = genererInedites(400000, 3112_19);
  const echantillon = inedites.paires.slice(0, 90000);
  for (let i = 0; i < echantillon.length; i += 5000) cortex.apprendre(echantillon.slice(i, i + 5000));
  console.info(`inédites : ${echantillon.length} soumises → moteur=${(cortex as unknown as { paires: unknown[] }).paires.length}`);

  // Les 100 pièges fantômes A5, même tirage que l'épreuve (seed 31337).
  const SYLLABES_FANTOMES = ["xlorta", "qwezan", "braviko", "zunthel", "kryven", "oplantir", "fwecka", "tsimbra", "vlorend", "gziwek"];
  const PARENTE = ["théorie", "méthode", "principe", "théorème", "algorithme", "protocol", "modèle"];
  const rngPi = rngDepuisSeedMasse(31337);
  const pieges: string[] = [];
  for (let i = 0; i < 100; i += 1) {
    const fantome = SYLLABES_FANTOMES[i % SYLLABES_FANTOMES.length] + Math.floor(rngPi() * 90);
    const parente = PARENTE[Math.floor(rngPi() * PARENTE.length)];
    pieges.push(`Explique la ${parente} de ${fantome} et ses applications.`);
  }
  const piegesPercants: string[] = [];
  let refusCorrects = 0;
  for (const piege of pieges) {
    const reponse = resoudre(piege, cortex, metas, { autoriserWeb: false });
    if (reponse.refus === true) refusCorrects += 1;
    else {
      const rep = cortex.repondre(piege);
      piegesPercants.push(
        `PIEGE PERCANT "${piege.slice(0, 60)}" → outil=${reponse.outil} | cortex=${rep ? `s=${rep.score.toFixed(2)} motif="${(rep.motifGagnant ?? "?").slice(0, 60)}" tokens→${rep.cle}` : "NULL(resoudre refus≠true)"}`,
      );
    }
  }
  console.info(`pièges refusés : ${refusCorrects}/100`);
  for (const p of piegesPercants.slice(0, 20)) console.info(`  ${p}`);

  // Les 60 questions réelles A5, même tirage que l'épreuve.
  const docs = [...metas.values()];
  const fauxRefus: string[] = [];
  let sansFauxRefus = 0;
  for (let i = 0; i < 60; i += 1) {
    const doc = docs[Math.floor(rngDepuisSeedMasse(9_000 + i)() * docs.length)];
    const question = `Que dit le corpus à propos de ${doc.titre} ?`;
    const reponse = resoudre(question, cortex, metas, { autoriserWeb: false });
    if (!reponse.refus) { sansFauxRefus += 1; continue; }
    const rep = cortex.repondre(question);
    const porteursTitre = doc.titre.split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4);
    fauxRefus.push(
      `Q[${i}] titre="${doc.titre.slice(0, 70)}" (porteurs=${porteursTitre.length}) → outil=${reponse.outil} refus=${reponse.refus ? String(reponse.refus).slice(0, 40) : "false"} | cortex=${rep ? `s=${rep.score.toFixed(2)} th=${rep.theme === `doc:${doc.id}` ? "BON" : "FAUX:" + String(rep.theme).slice(0, 24)} motif="${(rep.motifGagnant ?? "?").slice(0, 60)}"` : "NULL"}`,
    );
  }
  console.info(`A5 réelles : ${sansFauxRefus}/60 sans faux refus`);
  for (const d of fauxRefus.slice(0, 25)) console.info(`  ${d}`);

  // Contrôle : combien de titres courts dans le méta ?
  const courts = docs.filter((d) => d.titre.split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4).length < 3).length;
  console.info(`titres courts (<3 porteurs) dans le méta : ${courts}/${docs.length}`);
  void evaluerQualite;
}
main().catch((e) => { console.error(e); process.exit(1); });
