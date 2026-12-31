/**
 * CONVERSION DOMAINE KAGGLE → CORPUS GEN3 (texte).
 *
 * Lit les données réelles téléchargées de Kaggle, tokenise avec le tokenizer
 * GEN3 EXACT (lib/neural/encoding/text-encoder), produit :
 *  - var/corpus/domaines/<slug>-paires.jsonl  → nourrit le moteur flux + l'entraînement
 *  - var/entrainement/priors/<slug>-texte.json → prior statistique du domaine
 *
 * Budget horloge réelle (défaut 30 min = le même contrat que les noyaux TPU).
 * Aucune donnée inventée : tout ce qui est écrit vient des fichiers lus.
 *
 * Usage: npx tsx scripts/entrainement/convertir-domaine-texte.mts <slug> <dossierSource> [budgetMin]
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { tokenize } from "../../lib/neural/encoding/text-encoder";

const RACINE = "/home/z/my-project";

interface PaireDomaine {
  motif: string;
  reponse: string;
  theme: string;
  source: string;
}

function main(): void {
  const [slug, dossierSource, budgetArg] = process.argv.slice(2);
  if (!slug || !dossierSource) {
    console.error("usage: convertir-domaine-texte.mts <slug> <dossierSource> [budgetMin]");
    process.exit(1);
  }
  const budgetMin = Number(budgetArg ?? 30);
  const budgetMs = budgetMin * 60_000;
  const t0 = Date.now();

  const fichiers: string[] = [];
  const collecter = (d: string): void => {
    for (const nom of readdirSync(d).sort()) {
      const p = join(d, nom);
      if (nom.endsWith(".csv") || nom.endsWith(".jsonl") || nom.endsWith(".txt")) fichiers.push(p);
    }
  };
  collecter(dossierSource);
  console.log(`fichiers texte trouvés: ${fichiers.length}`);

  const paires: PaireDomaine[] = [];
  const freq = new Map<string, number>();
  const bigrammes = new Map<string, number>();
  let lignes = 0;
  let budgetAtteint = false;

  for (const chemin of fichiers) {
    if (budgetAtteint) break;
    const contenu = readFileSync(chemin, "utf8");
    const lignesF = contenu.split("\n");
    let idxTexte = 1; // CSV million-headlines: publish_date, headline_text
    for (const [i, ligne] of lignesF.entries()) {
      if (Date.now() - t0 > budgetMs) { budgetAtteint = true; break; }
      if (i === 0 && ligne.includes(",")) {
        idxTexte = ligne.includes("headline_text") ? 1 : ligne.split(",").length - 1;
        continue;
      }
      const colonnes = ligne.split(",");
      const texte = (colonnes[idxTexte] ?? "").trim();
      if (texte.length < 12) continue;
      const toks = tokenize(texte);
      if (toks.length < 4) continue;
      paires.push({
        motif: `actualite ${slug} ${toks.slice(0, 3).join(" ")}`,
        reponse: texte,
        theme: slug,
        source: `kaggle:${chemin.split("/").pop()}`,
      });
      for (const t of toks) freq.set(t, (freq.get(t) ?? 0) + 1);
      for (let k = 0; k + 1 < toks.length; k++) {
        const cle = `${toks[k]} ${toks[k + 1]}`;
        bigrammes.set(cle, (bigrammes.get(cle) ?? 0) + 1);
      }
      lignes++;
      if (paires.length >= 150_000) { budgetAtteint = true; break; }
    }
  }

  const dossierSortie = join(RACINE, "gen3ia", "var", "corpus", "domaines");
  const dossierPriors = join(RACINE, "gen3ia", "var", "entrainement", "priors");
  mkdirSync(dossierSortie, { recursive: true });
  mkdirSync(dossierPriors, { recursive: true });

  const fichierPaires = join(dossierSortie, `${slug}-paires.jsonl`);
  writeFileSync(
    fichierPaires,
    paires.map((p) => JSON.stringify(p)).join("\n") + "\n",
    "utf8",
  );

  const top = (m: Map<string, number>, n: number): Array<[string, number]> =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

  const prior = {
    domaine: slug,
    modalite: "texte",
    lignes: lignes,
    paires: paires.length,
    secondes: Math.round((Date.now() - t0) / 1000),
    budget_min: budgetMin,
    budget_atteint: budgetAtteint,
    tokens_top: top(freq, 200).map(([t, c]) => ({ t, c })),
    bigrammes_top: top(bigrammes, 200).map(([t, c]) => ({ t, c })),
  };
  writeFileSync(join(dossierPriors, `${slug}-texte.json`), JSON.stringify(prior), "utf8");
  console.log(
    `CONVERTI ${slug}: ${paires.length} paires, ${lignes} lignes, ${prior.secondes}s (budget ${budgetMin}min, atteint=${budgetAtteint})`,
  );
}

main();
