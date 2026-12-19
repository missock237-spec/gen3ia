/* Debug ciblé : pourquoi la dilution n'est pas extraite. */
import { CLASSES_PROBLEMES, rngDepuisSeedMasse } from "@/lib/entrainement-masse/gabarits-problemes";
import { resoudre, debugRoute } from "@/lib/entrainement-masse/resolveur";
import type { CortexLangagierGen3 } from "@/lib/neural/generation/language";

const classe = CLASSES_PROBLEMES.find((c) => c.id === "dilution-concentration")!;
const rng = rngDepuisSeedMasse(42);
const { question } = classe.enonce(rng);
console.info("question:", JSON.stringify(question));
const justeApo = question.replace(/[’`]/g, "'");
console.info("égal après normalisation apostrophes :", question === justeApo);
const regex = /contient (\d+) % de sucre.*?pr[éeè]l[éeè]ve (\d+) litres.*?jusqu'[àa] (\d+) litres/s;
const m = justeApo.match(regex);
console.info("match regex complète :", m ? m.slice(1, 4) : "AUCUN");
const m1 = justeApo.match(/contient (\d+) % de sucre/);
const m2 = justeApo.match(/pr[éeè]l[éeè]ve (\d+) litres/);
const m3 = justeApo.match(/jusqu'a (\d+) litres/);
console.info("morceaux :", m1?.[1], m2?.[1], m3?.[1]);
console.info("codepoints prélève :", [...justeApo.slice(justeApo.indexOf("pr"), justeApo.indexOf("pr") + 8)].map((c) => c.codePointAt(0)));
// Où est la différence ? Comparons caractère par caractère autour de "jusqu'à" :
const pos = question.indexOf("jusqu");
console.info("codepoints autour :", [...question.slice(pos, pos + 8)].map((c) => c.codePointAt(0)));
// Test du RÉSOLVEUR réel avec un cortex vide :
const cortexFactice = { repondre: () => null } as unknown as CortexLangagierGen3;
const reponse = resoudre(question, cortexFactice, new Map(), { autoriserWeb: false });
console.info("résolveur → outil:", reponse.outil, "| classe:", reponse.classe ?? "aucune", "| refus:", reponse.refus ?? false);
const trace = debugRoute(question);
console.info("trace → classe:", trace.classe, "score:", trace.score, "parametres:", JSON.stringify(trace.parametres));
console.info("texte normalisé :", trace.texte.slice(0, 180));
