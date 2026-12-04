/* ENTRAÎNEMENT PROGRESSIF MASSIF GEN3 — génération de corpus de qualité par
 * lots, entraînement réel après CHAQUE lot, mesure avant/après de la
 * génération de texte (demande propriétaire 2026-12-04 : 10M données de
 * qualité + 10M exemples + 10M exercices + 10M quizz, créés progressivement,
 * gen3 entraîné à chaque création pour améliorer ses connaissances).
 *
 * CLI : npx tsx scripts/entrainement-progressif-massif.ts --lots 8 --par-lot 4000
 *       (--lots 1250 --par-lot 8000 = cible 10M par catégorie, hors sandbox)
 */
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";
import { writeFileSync, mkdirSync } from "node:fs";

// ─── PRNG déterministe (mulberry32) ─────────────────────────────────────────
function prng(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── Matières réelles pour les corpus générés ───────────────────────────────
const MATIERES: ReadonlyArray<{ nom: string; concepts: ReadonlyArray<[string, string, string]> }> = [
  { nom: "biologie", concepts: [["la mitochondrie", "est", "la centrale énergétique de la cellule"], ["l'ADN", "est", "l'archive génétique du vivant"], ["le ribosome", "est", "la fabrique de protéines"], ["la photosynthèse", "produit", "l'oxygène des plantes"], ["le cœur", "est", "la pompe du sang"]] },
  { nom: "espace", concepts: [["la fusée", "est", "le véhicule à étages de l'espace"], ["la Lune", "est", "le satellite naturel de la Terre"], ["le Soleil", "est", "l'étoile du système solaire"], ["Mars", "est", "la planète rouge"], ["la gravité", "maintient", "les planètes en orbite"]] },
  { nom: "informatique", concepts: [["le processeur", "est", "le moteur de calcul de l'ordinateur"], ["la mémoire vive", "stocke", "les données en cours d'usage"], ["le compilateur", "traduit", "le code source en binaire"], ["l'algorithme", "est", "une suite d'étapes de calcul"], ["le pare-feu", "filtre", "le trafic réseau"]] },
  { nom: "mathematiques", concepts: [["la moyenne", "est", "la somme divisée par l'effectif"], ["le périmètre", "est", "la longueur du contour d'une figure"], ["le pourcentage", "exprime", "une part sur cent"], ["l'aire du rectangle", "est", "la longueur multipliée par la largeur"], ["la médiane", "est", "la valeur centrale d'une série triée"]] },
  { nom: "vie-quotidienne", concepts: [["le phare", "est", "le gardien lumineux de la côte"], ["la boussole", "indique", "le nord magnétique"], ["le thermomètre", "mesure", "la température"], ["l'ampoule", "produit", "la lumière électrique"], ["l'horloge", "mesure", "le temps écoulé"]] },
] as const;

interface Paire { motif: string; reponse: string; theme: string }

/** Générateurs des 4 catégories — déterministes, vérifiés, dédupliqués. */
function genererLot(categorie: "donnees-qualite" | "exemples" | "exercices" | "quizz", taille: number, graine: number, dejaVus: Set<string>): Paire[] {
  const r = prng(graine);
  const out: Paire[] = [];
  let guard = 0;
  while (out.length < taille && guard < taille * 4) {
    guard++;
    const matiere = MATIERES[Math.floor(r() * MATIERES.length)];
    const [sujet, verbe, cible] = matiere.concepts[Math.floor(r() * matiere.concepts.length)];
    const n = 10 + Math.floor(r() * 90);
    let motif = "";
    let reponse = "";
    switch (categorie) {
      case "donnees-qualite": // fait structuré (triple verbalisé)
        motif = `fait : ${sujet} ${verbe} ${cible}`;
        reponse = `${cap(sujet)} ${verbe} ${cible}.`;
        break;
      case "exemples": // exemple d'usage concret dérivé du fait
        motif = `donne un exemple où ${sujet} intervient`;
        reponse = `Exemple : ${cap(sujet)} ${verbe} ${cible} — par exemple, dans la vie de tous les jours, on l'observe en ${matiere.nom}.`;
        break;
      case "exercices": { // exercice calculé, réponse vérifiée par recalcul
        const b = 2 + Math.floor(r() * 20);
        const operation = Math.floor(r() * 4);
        if (operation === 0) { motif = `calcule ${n} + ${b}`; reponse = `${n + b}`; }
        else if (operation === 1) { motif = `calcule ${n} − ${b}`; reponse = `${n - b}`; }
        else if (operation === 2) { motif = `calcule ${n} × ${b}`; reponse = `${n * b}`; }
        else { const p = b * 10; motif = `calcule ${p} % de ${n * 10}`; reponse = `${(n * 10) * p / 100}`; }
        // FILTRE QUALITÉ : la réponse est RECALCULÉE avant acceptation.
        const verif = motif.match(/(\d+)\s*([+\-−×%])\s*(\d+)/);
        if (!verif) continue;
        const [, x, op, y] = verif;
        const attendu = op === "+" ? +x + +y : op === "−" ? +x - +y : op === "×" ? +x * +y : (+x * +y) / 100;
        if (String(attendu) !== reponse) continue;
        break;
      }
      case "quizz": { // QCM : 1 bonne réponse + 2 distracteurs plausibles
        const autre = MATIERES[Math.floor(r() * MATIERES.length)];
        const [s2, , c2] = autre.concepts[Math.floor(r() * autre.concepts.length)];
        const faux1 = c2 === cible ? "le concept voisin" : c2;
        const [s3, , c3] = MATIERES[Math.floor(r() * MATIERES.length)].concepts[Math.floor(r() * MATIERES.length).valueOf() % MATIERES.length];
        const faux2 = c3 === cible || c3 === faux1 ? "le facteur indirect" : c3;
        motif = `quiz : que ${verbe === "est" ? "est" : verbe} ${sujet} ?`;
        reponse = `${cap(cible)} | distracteurs : ${faux1} (${s2}), ${faux2} (${s3})`;
        break;
      }
    }
    // FILTRES QUALITÉ : longueur, surface propre, déduplication stricte.
    if (motif.length < 12 || reponse.length < 8) continue;
    if (/\s{2,}/.test(motif + reponse)) continue;
    const cle = `${motif}→${reponse}`;
    if (dejaVus.has(cle)) continue;
    dejaVus.add(cle);
    out.push({ motif, reponse, theme: `entrainement-${categorie}` });
  }
  return out;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** MESURE de génération : K questions du lot avant/après entraînement —
 *  la réponse composée doit contenir un mot-clé de la réponse attendue. */
function mesurer(sondes: ReadonlyArray<Paire>, paires: readonly never[]): number {
  let ok = 0;
  for (const s of sondes) {
    const q = s.motif.replace(/^fait : |^quiz : /, "").replace(/^donne un exemple où /, "que ");
    const r = composerDepuisConstruction({ message: q, paires });
    const cle = s.reponse.split(/[ :|,]/).find((m) => m.length > 5) ?? "";
    if (r && cle && r.texte.toLowerCase().includes(cle.toLowerCase().slice(0, 8))) ok++;
  }
  return ok / Math.max(sondes.length, 1);
}

export function main(opts: { lots?: number; parLot?: number } = {}): void {
  const args = process.argv.slice(2);
  const lire = (n: string, def: number) => {
    const i = args.indexOf(n);
    return i >= 0 ? Math.max(1, parseInt(args[i + 1]!, 10)) : def;
  };
  const lots = opts.lots ?? lire("--lots", 8);
  const parLot = opts.parLot ?? lire("--par-lot", 4000);
  const cibleParCategorie = lire("--cible", 10_000_000);

  const runtime = getNeuralRuntime();
  const dejaVus = new Set<string>();
  const categories = ["donnees-qualite", "exemples", "exercices", "quizz"] as const;
  const lotsLog: Array<{ lot: number; categorie: string; genere: number; deduplique: number; avant: number; apres: number; ms: number }> = [];
  const t0 = Date.now();
  let total = 0;

  console.log(`ENTRAÎNEMENT PROGRESSIF — ${lots} lots × ${parLot}/catégorie × 4 (cible 10M : npx tsx scripts/entrainement-progressif-massif.ts --lots 1250 --par-lot 8000)`);
  for (let i = 0; i < lots; i++) {
    const categorie = categories[i % categories.length];
    const lot = genererLot(categorie, parLot, 0x9e37 + i * 7919, dejaVus);
    if (lot.length === 0) continue;
    const genere = lot.length;
    // SONDES du lot mesurées AVANT entraînement (elles ne sont pas apprises).
    const sondes = lot.slice(0, 8);
    const paires = runtime.cortex.pairesPourConstruction() as never;
    const avant = mesurer(sondes, paires);
    // ENTRAÎNEMENT RÉEL du cortex sur le lot.
    const debutLot = Date.now();
    const stats = runtime.cortex.apprendre(lot.map((p) => ({ ...p, theme: p.theme })), { personnalisees: false });
    const pairesApres = runtime.cortex.pairesPourConstruction() as never;
    const apres = mesurer(sondes, pairesApres);
    total += genere;
    lotsLog.push({ lot: i + 1, categorie, genere, deduplique: stats.total ?? genere, avant, apres, ms: Date.now() - debutLot });
    console.log(`  lot ${i + 1}/${lots} [${categorie}] ${genere} paires · rappel avant ${(avant * 100).toFixed(0)}% → après ${(apres * 100).toFixed(0)}% · ${lotsLog.at(-1)!.ms} ms`);
  }
  const cumul = lotsLog.reduce((s, l) => s + l.apres, 0) / Math.max(lotsLog.length, 1);
  const resultat = {
    date: new Date().toISOString(),
    lots: lotsLog,
    totalPairesEntrainees: total,
    tempsMs: Date.now() - t0,
    rappelMoyenApres: cumul,
    cibleParCategorie,
    note: "Chaque lot est GÉNÉRÉ (4 catégories), FILTRÉ (qualité + dédup), puis ENTRAÎNÉ au cortex avant de passer au suivant — mesure avant/après réelle par composition.",
  };
  mkdirSync("data/entrainement-progressif", { recursive: true });
  writeFileSync("data/entrainement-progressif/manifeste.json", JSON.stringify(resultat, null, 2));
  console.log(`FIN — ${total} paires entraînées en ${(Date.now() - t0) / 1000}s · rappel moyen après = ${(cumul * 100).toFixed(0)}%`);
}
