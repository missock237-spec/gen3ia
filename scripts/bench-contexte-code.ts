/* BENCH CONTEXTE — le coût des reprises à l'échelle du domaine code :
 * ingère le corpus code puis mesure des requêtes REFORMULÉES avec
 * messagePrecedent (pas de bypass : la voie complète, pré-filtre et
 * gardes). Mesure avant/après de l'étage 3 (pré-filtre contextuel). */
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { genererPairesCode } from "@/lib/entrainement-masse/gabarits-code";

async function main(): Promise<void> {
  const cortex = new CortexLangagierGen3();
  const paires = genererPairesCode(25_000, 20261219);
  for (let i = 0; i < paires.length; i += 2_000) cortex.apprendre(paires.slice(i, i + 2_000));
  if (global.gc) global.gc();
  const interne = cortex as unknown as { paires: unknown[] };
  console.info(`moteur=${interne.paires.length}`);

  // 60 questions reformulées (jamais le motif exact → pas de bypass),
  // chacune avec un contexte appris (reprise réaliste).
  const questions = paires.slice(0, 600).map((p, i) => ({
    question: `${i % 2 === 0 ? "peux tu m expliquer" : "j aimerais comprendre"} ${p.motif.charAt(0).toLowerCase()}${p.motif.slice(1, 70)}`,
    contexte: p.motif,
  }));
  // Chauffe + mesure.
  for (const q of questions.slice(0, 20)) cortex.repondre(q.question, { messagePrecedent: q.contexte });
  const t0 = Date.now();
  let nonNull = 0;
  for (const q of questions) {
    const r = cortex.repondre(q.question, { messagePrecedent: q.contexte });
    if (r) nonNull += 1;
  }
  const ms = Date.now() - t0;
  console.info(`contexte riche : ${questions.length} requêtes en ${ms} ms → ${(questions.length / (ms / 1000)).toFixed(1)} req/s (réponses non nulles: ${nonNull})`);
  // Reprises COURTES réelles (« et toi ? ») : 1-3 tokens + contexte appris.
  const courtes = paires.slice(100, 700).map((p) => ({ question: p.motif.split(/\s+/)[0] ?? "et toi", contexte: p.motif }));
  for (const q of courtes.slice(0, 10)) cortex.repondre(q.question, { messagePrecedent: q.contexte });
  const t1 = Date.now();
  let nonNullC = 0;
  for (const q of courtes) {
    const r = cortex.repondre(q.question, { messagePrecedent: q.contexte });
    if (r) nonNullC += 1;
  }
  const ms1 = Date.now() - t1;
  console.info(`contexte court : ${courtes.length} requêtes en ${ms1} ms → ${(courtes.length / (ms1 / 1000)).toFixed(1)} req/s (réponses non nulles: ${nonNullC})`);
}
main().catch((e) => { console.error(e); process.exit(1); });
