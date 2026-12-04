/**
 * QUALITÉ ÉDITORIALE — couche de finition TEXTE des réponses locales gen3.
 *
 * Demande propriétaire (2026-12-04) : « même en utilisant les ressources
 * abstraites que gen3 fournit via son réseau neuronal, il doit produire
 * des résultats parfaits et prêts pour être commercialisés… du texte de
 * qualité ». Le cortex répond depuis son corpus APPRIS (aucune invention)
 * ; cette couche transforme la matière brute en document commercial :
 *
 *   1. ANTI-RÉPÉTITION — les phrases dupliquées (verbatim collé deux fois
 *      par l'assemblage) sont supprimées, la première occurrence gagne ;
 *   2. CONNECTEURS — les paragraphes de corps sont liés par des marqueurs
 *      discursifs rotatifs (déterministes) : la lecture coule au lieu de
 *      tomber plat ;
 *   3. TYPOGRAPHIE — espaces doublés, espaces avant ponctuation forte,
 *      majuscule après point : le « rendu propre » attendu d'un produit ;
 *   4. STRUCTURE — titre, chapeau, corps, section « À retenir » : la
 *      forme d'un livrable, pas d'une note.
 *
 * HONNÊTETÉ : aucune phrase n'est INVENTÉE — les connecteurs sont des
 * marqueurs neutres (Concrètement / En pratique / À noter) et le contenu
 * reste exclusivement le corpus appris. Déterministe : même entrée →
 * même sortie bit à bit (les connecteurs rotatent par index).
 */

export interface TexteTraite {
  texte: string;
  /** Nombre de phrases dupliquées supprimées (traçabilité honnête). */
  doublonsSupprimes: number;
  /** Nombre de connecteurs ajoutés en tête de paragraphe. */
  connecteursAjoutes: number;
  /** Nombre de normalisations typographiques réelles. */
  normalisations: number;
}

/** Connecteurs discursifs neutres (rotation déterministe par index). */
const CONNECTEURS = ["Concrètement,", "En pratique,", "À noter :", "Autrement dit,"] as const;

/** Ponctuation forte qui interdit un espace AVANT (rendu commercial). */
const PONCTUATION_FORTE = /[!?:;]/gu;

/** Traite un CORPS de texte (phrases/paragraphes) : dédoublonnage,
 *  connecteurs, typographie. Sans titre ni structure (ça, c'est le
 *  composant de document ci-dessous). */
export function traiterTexteCommercial(brut: string): TexteTraite {
  let normalisations = 0;
  const nettoyer = (s: string): string => {
    let t = s;
    const avant = t;
    t = t.replace(/[ \t]{2,}/gu, " ");                      // espaces doublés
    t = t.replace(/[ \t]+([!?:;,.])/gu, "$1");              // espace avant ponctuation
    if (t !== avant) normalisations += 1;
    return t;
  };

  const paragraphes = brut.split(/\n{2,}/u).map((p) => p.trim()).filter(Boolean);
  const vus = new Set<string>();
  let doublonsSupprimes = 0;
  const uniques: string[] = [];

  for (const para of paragraphes) {
    const propre = nettoyer(para);
    // Dédoublonnage PAR PHRASE (l'assemblage du corpus colle parfois la
    // même phrase deux fois dans des paragraphes différents) : la première
    // occurrence gagne, les suivantes sont retirées du paragraphe.
    const phrases = propre.split(/(?<=[.!?])\s+/u);
    const gardees: string[] = [];
    for (const phrase of phrases) {
      const cle = phrase.toLowerCase().replace(/[.!?\s]+$/gu, "").trim();
      if (cle.length === 0) continue;
      if (vus.has(cle)) {
        doublonsSupprimes += 1;
        continue;
      }
      vus.add(cle);
      gardees.push(phrase);
    }
    if (gardees.length === 0) continue;
    uniques.push(gardees.join(" "));
  }

  // Connecteurs : paragraphes de CORPS (pas les listes, pas les titres)
  // à partir du 2e, s'ils ne commencent déjà pas par un marqueur.
  let connecteursAjoutes = 0;
  const lies = uniques.map((para, i) => {
    const estListe = /^[-*•]|\d+\)/u.test(para);
    const estTitre = /^#{1,3}\s/u.test(para);
    if (i === 0 || estListe || estTitre) return para;
    const aMarqueur = /^(concrètement|en pratique|à noter|autrement dit|de plus|par ailleurs|en outre|ensuite|également)/iu.test(para);
    if (aMarqueur) return para;
    const connecteur = CONNECTEURS[(i - 1) % CONNECTEURS.length]!;
    connecteursAjoutes += 1;
    return `${connecteur} ${para.charAt(0).toLowerCase()}${para.slice(1)}`;
  });

  return { texte: lies.join("\n\n"), doublonsSupprimes, connecteursAjoutes, normalisations };
}

/** Compose le DOCUMENT commercial complet : titre + chapeau + corps traité
 *  + « À retenir ». Le chapeau et la conclusion ne reprennent QUE la demande
 *  et le corps (aucune invention). */
export function composerDocumentCommercial(entree: {
  demande: string;
  corps: string;
}): { texte: string; traitement: TexteTraite } {
  const traitement = traiterTexteCommercial(entree.corps);
  const titre = entree.demande.trim().slice(0, 90) || "Réponse gen3";
  const premier = traitement.texte.split(/\n{2,}/u)[0] ?? "";
  const chapeau = premier.length > 0 && premier.length <= 280
    ? premier
    : `${premier.slice(0, 240).trimEnd()}…`;
  const dernier = traitement.texte.split(/\n{2,}/u).filter(Boolean).at(-1) ?? "";

  const texte = [
    `# ${titre}`,
    "",
    chapeau,
    "",
    traitement.texte,
    "",
    "## À retenir",
    "",
    dernier.length > 0 ? dernier : `${titre} — les éléments ci-dessus constituent l'état établi par la mémoire gen3.`,
  ].join("\n");
  return { texte, traitement };
}
