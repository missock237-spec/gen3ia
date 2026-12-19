/* DEBUG 1 QUESTION — « canada c koi ca » : où passe la paire « HMS Canada » ? */
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { evaluerQualite } from "@/data/curator/quality";
import { genererInedites } from "@/lib/entrainement-masse/inedites";
import { resoudre } from "@/lib/entrainement-masse/resolveur";
import { détecterLangue, tokensInformatifs, racineLegere } from "@/lib/neural/generation/language";
import { tokenize } from "@/lib/neural/encoding/text-encoder";
import { rechercheWebSimulee, resoudreFusion } from "@/lib/entrainement-masse/raisonnement-fusion";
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
  const lectures = createInterface({ input: createReadStream("/home/z/my-project/work/collecte/documents.jsonl", "utf8"), crlfDelay: Infinity });
  let lus = 0;
  const deque: { motif: string; reponse: string; theme: string }[] = [];
  for await (const ligne of lectures) {
    if (lus >= 17000) break;
    if (!ligne.trim()) continue;
    lus += 1;
    try {
      const brut = JSON.parse(ligne) as DocumentSource;
      if (metas.has(brut.id) || !brut.titre || !brut.texte) continue;
      const verdict = evaluerQualite(brut.id, brut.texte, { minMots: 60 });
      if (!verdict.accepte) continue;
      const doc: DocumentSource = { id: brut.id, titre: brut.titre, url: brut.url, texte: brut.texte.slice(0, 1800), domaine: brut.domaine, source: brut.source };
      metas.set(brut.id, { id: brut.id, titre: brut.titre, url: brut.url, texte: brut.texte.split(/[.!?]/).slice(0, 3).join(". ").slice(0, 700), domaine: brut.domaine, source: brut.source });
      for (const paire of pairesDuDocument(doc)) { deque.push(paire); if (deque.length >= 2000) { cortex.apprendre(deque); deque.length = 0; } }
    } catch { /* ignore */ }
  }
  if (deque.length > 0) cortex.apprendre(deque);
  const inedites = genererInedites(100000, 3112_19);
  for (let i = 0; i < 30000; i += 5000) cortex.apprendre(inedites.paires.slice(i, i + 5000));

  const interne = cortex as unknown as {
    paires: { motif: string; reponse: string; theme: string; tokens: Set<string>; personnalisee: boolean; provenance: string }[];
    indexTokens: Map<string, string[]>;
  };
  const requete = process.argv[2] ?? "canada c koi ca";
  const tokensReq = [...new Set(tokensInformatifs(tokenize(requete)).map(racineLegere))];
  console.info(`tokens requête : ${JSON.stringify(tokensReq)} | langue req: ${détecterLangue(requete)}`);
  for (const t of tokensReq) console.info(`  df(${t}) = ${interne.indexTokens.get(t)?.length ?? 0}`);
  const candidates = interne.paires.filter((p) => p.tokens.has(process.argv[3] ?? "bernardino") || p.motif.toLowerCase().includes(process.argv[3] ?? "bernardino"));
  console.info(`paires filtrées : ${candidates.length}`);
  for (const p of candidates.slice(0, 10)) {
    console.info(`  motif="${p.motif.slice(0, 70)}" tokens=${JSON.stringify([...p.tokens])} th=${p.theme.slice(0, 30)} pers=${p.personnalisee} prov=${p.provenance} langueRep=${détecterLangue(p.reponse.slice(0, 200))}`);
  }
  const rep = cortex.repondre(requete);
  console.info(`repondre: ${rep ? `s=${rep.score} th=${rep.theme} motif="${(rep.motifGagnant ?? "").slice(0, 60)}"` : "NULL"}`);
  // Diagnostic resoudreFusion : partition réservoir mimique la boucle.
  const tous = [...metas.values()];
  const reservoir = tous.filter((_, i) => i % 10 === 9);
  const corpusSeul = new Map(tous.filter((_, i) => i % 10 !== 9).map((d) => [d.id, d]));
  const fournisseur = rechercheWebSimulee(reservoir);
  const fusion = resoudreFusion(requete, cortex, corpusSeul, fournisseur);
  console.info(`fusion: voie=${fusion.voie} refus=${String(fusion.refus ?? false)} sources=${fusion.sources.length} confiance=${fusion.confiance}`);
  console.info(`  texte="${fusion.texte.slice(0, 90)}"`);
  void genererInedites;
}
main().catch((e) => { console.error(e); process.exit(1); });
