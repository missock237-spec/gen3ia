import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import type { PaireLangage } from "./corpus";

/**
 * CHARGEUR DU CORPUS COLLECTÉ — grande échelle (it.158, mission
 * 2026-12-22 « récolte constante »).
 *
 * Les documents collectés (Wikipedia/Vikidia/Wikiquote via
 * scripts/collecte-corpus/collecteur.mjs, licence CC BY-SA, provenance
 * tracée) sont convertis en paires motif/réponse par
 * convertisseur-paires.mjs puis stockés en JSONL dans
 * var/corpus/collecte/paires-*.jsonl.
 *
 * CHARGEMENT GATED : uniquement quand GEN3IA_CORPUS_COLLECTE=1
 * (production VPS, banc dédié). Jamais en CI/tests — le corpus boot
 * canonique reste figé et les seuils calibrés des bancs restent stables.
 *
 * Volume : jusqu'à GEN3IA_CORPUS_COLLECTE_LIMITE paires (défaut 20 000) —
 * au-delà, le cortex score par sélection lexicale : la croissance des
 * paires ne dégrade pas la latence de rappel (index inversé).
 */

/** Paire telle que sérialisée par le convertisseur. */
interface PaireCollecteBrute {
  motif: string;
  reponse: string;
  theme: string;
  source?: string;
  url?: string;
  date?: string;
}

/** Lit tous les paires-*.jsonl du dossier, déduplique, borne le volume. */
export function chargerPairesCollecte(
  dossier: string,
  limite = 20_000,
): PaireLangage[] {
  if (!existsSync(dossier)) return [];
  const fichiers = readdirSync(dossier)
    .filter((f) => f.startsWith("paires-") && f.endsWith(".jsonl"))
    .sort();
  const parMotif = new Map<string, PaireLangage>();
  for (const fichier of fichiers) {
    const lignes = readFileSync(path.join(dossier, fichier), "utf8").split("\n").filter(Boolean);
    for (const ligne of lignes) {
      if (parMotif.size >= limite) break;
      let brute: PaireCollecteBrute;
      try { brute = JSON.parse(ligne) as PaireCollecteBrute; } catch { continue; }
      if (!brute.motif || !brute.reponse) continue;
      const motif = brute.motif.trim();
      const reponse = brute.reponse.trim();
      if (motif.length < 8 || reponse.length < 60) continue;
      if (parMotif.has(motif)) continue; // dédoublonnage inter-sessions
      parMotif.set(motif, {
        motif,
        reponse,
        theme: brute.theme?.startsWith("collecte:") ? brute.theme : "collecte:divers",
      });
    }
    if (parMotif.size >= limite) break;
  }
  return [...parMotif.values()];
}
