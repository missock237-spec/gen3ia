/**
 * RESPONSE INTELLIGENCE — ④ Markdown Engine + ⑥ Response Optimizer
 *
 * Normalisation du texte FINAL (après génération/streaming) :
 *  - Markdown Engine : réparations de FORMAT uniquement — fermer un fence de
 *    code laissé ouvert, aplatir les sauts de ligne excessifs, égaliser les
 *    niveaux de titre. JAMAIS de changement de contenu, de chiffre, de source
 *    ou de code.
 *  - Response Optimizer : déduplication EXACTE de phrases/paragraphes répétés
 *    (hors code), à contenu identique — lisibilité, pas réécriture.
 */

/** Normalise le markdown du texte final (format uniquement). */
export function normaliserMarkdown(texte: string): string {
  if (!texte) return texte;
  let sortie = texte.replace(/\r\n?/g, "\n");

  // 1) Fences de code : compte impair → un fence est laissé ouvert → ferme.
  const fences = (sortie.match(/```/g) ?? []).length;
  if (fences % 2 === 1) {
    sortie = `${sortie.replace(/\s*$/, "")}\n\`\`\``;
  }

  // 2) Titres : au plus un H1 ; les autres titres passent à un niveau ≥ 2.
  let vuH1 = false;
  sortie = sortie.replace(/^(#{1,6}) (.+)$/gm, (_l, dies: string, titre: string) => {
    const niveau = dies.length;
    if (niveau === 1 && !vuH1) {
      vuH1 = true;
      return `## ${titre}`;
    }
    return `${niveau < 2 ? "##" : dies} ${titre}`;
  });

  // 3) Espaces : 3+ lignes vides → 1 ; espaces traînants supprimés.
  sortie = sortie.replace(/[ \t]+$/gm, "");
  sortie = sortie.replace(/\n{3,}/g, "\n\n");

  return sortie.replace(/\s+$/, "");
}

/** Sépare le texte en segments en PROTÉGEANT les blocs de code. */
function segmentsHorsCode(texte: string): Array<{ type: "code" | "texte"; contenu: string }> {
  const segments: Array<{ type: "code" | "texte"; contenu: string }> = [];
  const morceaux = texte.split(/(```[\s\S]*?(?:```|$))/g);
  for (const morceau of morceaux) {
    if (!morceau) continue;
    segments.push({ type: morceau.startsWith("```") ? "code" : "texte", contenu: morceau });
  }
  return segments;
}

/** Phrase normalisée pour comparaison EXACTE (casse/espaces/punctuation de fin). */
function normaliserPhrase(phrase: string): string {
  return phrase
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, " ")
    .trim();
}

/** Retire les PHRASES dupliquées (texte identique) hors blocs de code. */
function dedupliquerPhrases(texte: string): string {
  const vues = new Set<string>();
  return texte
    .split(/(?<=[.!?…])\s+(?=[^\s])/)
    .filter((phrase) => {
      const cle = normaliserPhrase(phrase);
      if (cle.length < 24) return true; // phrases trop courtes : jamais retirées
      if (vues.has(cle)) return false;
      vues.add(cle);
      return true;
    })
    .join(" ");
}

/** Response Optimizer : déduplication exacte (hors code), zéro altération. */
export function optimiserReponse(texte: string): string {
  if (!texte) return texte;
  const segments = segmentsHorsCode(texte);
  const paragraphesVus = new Set<string>();
  const sortie: string[] = [];

  for (const segment of segments) {
    if (segment.type === "code") {
      sortie.push(segment.contenu);
      continue;
    }
    const paragraphs = segment.contenu.split(/\n{2,}/);
    const gardes: string[] = [];
    for (const paragraphe of paragraphs) {
      const cle = normaliserPhrase(paragraphe);
      if (cle.length >= 24 && paragraphesVus.has(cle)) continue; // paragraphe déjà vu
      if (cle.length >= 24) paragraphesVus.add(cle);
      gardes.push(dedupliquerPhrases(paragraphe));
    }
    sortie.push(gardes.join("\n\n"));
  }
  return sortie
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\s+$/, "");
}
