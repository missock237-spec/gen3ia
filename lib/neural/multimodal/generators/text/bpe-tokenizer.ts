/**
 * GEN3-LANGUAGE — TOKENIZER BPE (plan §3.1).
 *
 * Byte-Pair Encoding entraînable : apprentissage des fusions sur un
 * corpus (fréquences de paires), encodage/décodage inversibles.
 * Vocabulaire : caractères de base + merges appris + jetons spéciaux.
 */

export const JETON_BOS = "<bos>";
export const JETON_EOS = "<eos>";
export const JETON_PAD = "<pad>";

export interface BpeEntraîne {
  readonly vocabulaire: string[];
  /** Fusion apprise n : [indexGauche, indexDroit] → indexFusion. */
  readonly fusions: Array<[number, number]>;
  readonly tailleVocabulaire: number;
}

/** Collecte les caractères de base du corpus. */
function caracteresDeBase(corpus: readonly string[]): string[] {
  const set = new Set<string>([JETON_BOS, JETON_EOS, JETON_PAD]);
  for (const ligne of corpus) for (const c of ligne) set.add(c);
  return [...set].sort();
}

/** Entraîne les merges BPE : les paires les plus fréquentes fusionnent d'abord. */
export function entrainerBpe(corpus: readonly string[], nombreFusions: number): BpeEntraîne {
  const vocabulaire = caracteresDeBase(corpus);
  const fusions: Array<[number, number]> = [];
  // Séquences courantes (indices de vocabulaire) par ligne.
  let sequences: number[][] = corpus.map((ligne) => {
    const ids: number[] = [vocabulaire.indexOf(JETON_BOS)];
    for (const c of ligne) ids.push(vocabulaire.indexOf(c));
    ids.push(vocabulaire.indexOf(JETON_EOS));
    return ids;
  });

  const speciaux = new Set([vocabulaire.indexOf(JETON_BOS), vocabulaire.indexOf(JETON_EOS), vocabulaire.indexOf(JETON_PAD)]);
  for (let n = 0; n < nombreFusions; n++) {
    // Compter les paires adjacentes (JAMAIS avec un jeton spécial : les
    // fusions <bos>l, l<bos>… rendraient le décodage ambigu).
    const compteur = new Map<string, number>();
    for (const seq of sequences) {
      for (let i = 0; i < seq.length - 1; i++) {
        if (speciaux.has(seq[i]) || speciaux.has(seq[i + 1])) continue;
        const cle = `${seq[i]},${seq[i + 1]}`;
        compteur.set(cle, (compteur.get(cle) ?? 0) + 1);
      }
    }
    let meilleure = "";
    let max = 1;
    for (const [cle, count] of compteur) {
      if (count > max) { max = count; meilleure = cle; }
    }
    if (!meilleure) break; // plus de paires répétées
    const [gauche, droite] = meilleure.split(",").map(Number);
    const nouveauIndex = vocabulaire.length;
    vocabulaire.push(vocabulaire[gauche] + vocabulaire[droite]);
    fusions.push([gauche, droite]);
    // Appliquer la fusion à toutes les séquences.
    sequences = sequences.map((seq) => {
      const sortie: number[] = [];
      let i = 0;
      while (i < seq.length) {
        if (i < seq.length - 1 && seq[i] === gauche && seq[i + 1] === droite) {
          sortie.push(nouveauIndex);
          i += 2;
        } else {
          sortie.push(seq[i]);
          i += 1;
        }
      }
      return sortie;
    });
  }
  return { vocabulaire, fusions, tailleVocabulaire: vocabulaire.length };
}

/** Encode une chaîne en identifiants (application dans l'ordre des fusions). */
export function encoderBpe(bpe: BpeEntraîne, texte: string): number[] {
  let ids: number[] = [bpe.vocabulaire.indexOf(JETON_BOS)];
  for (const c of texte) {
    const index = bpe.vocabulaire.indexOf(c);
    if (index >= 0) ids.push(index);
    // Caractère inconnu : ignoré (corpus fermé, pilote).
  }
  ids.push(bpe.vocabulaire.indexOf(JETON_EOS));
  for (let n = 0; n < bpe.fusions.length; n++) {
    const [gauche, droite] = bpe.fusions[n];
    const fusionIndex = bpe.vocabulaire.indexOf(bpe.vocabulaire[gauche] + bpe.vocabulaire[droite]);
    const sortie: number[] = [];
    let i = 0;
    while (i < ids.length) {
      if (i < ids.length - 1 && ids[i] === gauche && ids[i + 1] === droite) {
        sortie.push(fusionIndex);
        i += 2;
      } else {
        sortie.push(ids[i]);
        i += 1;
      }
    }
    ids = sortie;
  }
  return ids;
}

/** Décode des identifiants vers une chaîne (inversible sauf jetons spéciaux). */
export function decoderBpe(bpe: BpeEntraîne, ids: readonly number[]): string {
  let sortie = "";
  for (const id of ids) {
    const jeton = bpe.vocabulaire[id] ?? "";
    if (jeton === JETON_BOS || jeton === JETON_EOS || jeton === JETON_PAD) continue;
    sortie += jeton;
  }
  return sortie;
}

/** Padding par lots (jusqu'à une longueur commune). */
export function padderLot(bpe: BpeEntraîne, sequences: readonly number[][], longueurCible: number): number[][] {
  const pad = bpe.vocabulaire.indexOf(JETON_PAD);
  return sequences.map((seq) => {
    const copie = [...seq];
    while (copie.length < longueurCible) copie.push(pad);
    return copie.slice(0, longueurCible);
  });
}
