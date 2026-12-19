/* DEBUG 1-DOC — la paire dégradée du doc est-elle apprise ? l'appariement passe-t-il ? */
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { CortexLangagierGen3, cleMotif, racineLegere } from "@/lib/neural/generation/language";
import { evaluerQualite } from "@/data/curator/quality";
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
  // Chercher le doc « Evolving Pixel-Based » dans le corpus fixe.
  const lectures = createInterface({ input: createReadStream("/home/z/my-project/work/collecte-fixe.jsonl", "utf8"), crlfDelay: Infinity });
  let cible: DocumentSource | null = null;
  const autre: DocumentSource[] = [];
  for await (const ligne of lectures) {
    const brut = JSON.parse(ligne) as DocumentSource;
    if (!cible && /evolving pixel-based/i.test(brut.titre)) cible = brut;
    else if (autre.length < 400) autre.push(brut);
  }
  if (!cible) { console.info("doc cible introuvable"); return; }
  console.info(`doc cible : "${cible.titre}" source=${cible.source} texte=${cible.texte.length} chars`);

  const cortex = new CortexLangagierGen3();
  const pairesCible = pairesDuDocument(cible);
  const s = cortex.apprendre(pairesCible, { personnalisees: true });
  console.info(`paires cible apprises : ${s.pairesAjoutees}/${pairesCible.length} (doublons ${s.pairesDoublons})`);
  const s2 = cortex.apprendre(autre.flatMap((d) => pairesDuDocument(d)), { personnalisees: true });
  console.info(`contexte : +${s2.pairesAjoutees} paires (${s2.pairesDoublons} doublons) — moteur=${s2.totalPaires}`);

  const requete = "c koi evolving pixel-based game ?";
  console.info(`\nrequête épreuve : "${requete}"`);
  console.info(`clé requête : "${cleMotif(requete)}"`);
  for (const p of pairesCible) console.info(`  clé paire "${p.motif.slice(0, 50)}" → "${cleMotif(p.motif).slice(0, 70)}"`);
  const rep = cortex.repondre(requete);
  if (!rep) {
    console.info("→ cortex.repondre = NULL");
    // La paire dégradée existe-t-elle ? Test par reposé EXACT :
    const degradeAppris = `c koi ${cible.titre.toLowerCase().split(/\s+/).filter((m) => m.replace(/\W/g, "").length >= 4).join(" ")} stp`;
    const repExact = cortex.repondre(degradeAppris);
    console.info(`reposé du motif appris exact "${degradeAppris.slice(0, 60)}" → ${repExact ? `score=${repExact.score} theme=${repExact.theme === `doc:${cible.id}` ? "BON" : "MAUVAIS"}` : "NULL"}`);
  } else {
    console.info(`→ score=${rep.score} theme=${rep.theme === `doc:${cible.id}` ? "BON" : `MAUVAIS(${rep.theme.slice(0, 30)})`} source=${rep.source}`);
    console.info(`  réponse : "${rep.texte.slice(0, 120)}"`);
  }
  // df des tokens de la requête via un mini-index : on émule avec l'apprentissage du contexte uniquement.
  console.info(`racines requête : ${requete.toLowerCase().split(/\s+/).map((m) => racineLegere(m.replace(/\W/g, ""))).join(", ")}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
