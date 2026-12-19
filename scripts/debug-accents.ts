/* DEBUG accents — « ÉTÉ... tu es là ?? » répond identite au lieu
 * d'incomprehension : pourquoi la paire « tu es la » perd-t-elle ? */
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { CORPUS_GEN3 } from "@/lib/neural/generation/corpus";
import { tokensInformatifs, racineLegere } from "@/lib/neural/generation/language";
import { tokenize } from "@/lib/neural/encoding/text-encoder";

const cortex = new CortexLangagierGen3();
cortex.apprendre(CORPUS_GEN3);
const requete = "ÉTÉ... tu es là ??";
const tokens = tokensInformatifs(tokenize(requete)).map(racineLegere);
console.info(`tokens requête: ${JSON.stringify(tokens)}`);
const interne = cortex as unknown as {
  indexTokens: Map<string, string[]>;
  paires: { motif: string; reponse: string; theme: string; tokens: Set<string>; cle: string }[];
};
for (const t of [...new Set(tokens)]) console.info(`  df(${t}) = ${interne.indexTokens.get(t)?.length ?? 0}`);
const rep = cortex.repondre(requete);
console.info(`réponse: th=${rep?.theme} score=${rep?.score?.toFixed(3)} motif="${rep?.motifGagnant?.slice(0, 50)}"`);
// Les candidates « identite » et « tu es la » : leurs tokens et scores de base.
const identite = interne.paires.filter((p) => p.theme === "identite" && p.tokens.has("tu")).slice(0, 3);
const tuEsLa = interne.paires.filter((p) => p.motif === "tu es la");
for (const p of [...identite, ...tuEsLa]) {
  const part = tokens.filter((t) => p.tokens.has(t));
  console.info(`  motif="${p.motif.slice(0, 40)}" th=${p.theme} tokens=[${[...p.tokens].slice(0, 6).join(",")}] partagés=${JSON.stringify(part)}`);
}
