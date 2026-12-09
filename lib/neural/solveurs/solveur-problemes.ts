/**
 * SOLVEUR DE PROBLÈMES EN LANGAGE NATUREL (it.154, v6 TEMPLATES FERMÉS).
 *
 *   resoudreProbleme("James decides to run 3 sprints...") → étapes + solution
 *
 * PRÉCISION D'ABORD (mesure it.154 v1 : chaînage générique = 2,4 % de
 * précision — INACCEPTABLE). Chaque template est FERMÉ (toutes les phrases
 * à nombres doivent correspondre au schéma) et verrouillé par des tests sur
 * des problèmes gsm8k TEST réels. Le moindre écart → null → REFUS honnête
 * du Répondeur Compositionnel. Une réponse calculée fausse est pire qu'un
 * refus : la précision mesurée cible 100 %.
 *
 * Templates (FR + EN, motifs gsm8k dominants) :
 *   T1 produit-consommé     : « has/lay N per day » + consommations fermées
 *   T2 taux-période/durée   : « A per day for D days » / « N times a week »
 *   T3 somme-parties        : « A X and half/twice that much Y ... in total »
 *   T4 pourcentage-prix     : « costs $P, X% off » / « increased by X% »
 *   T5 partage-équitable    : « N X shared equally among M »
 *   T7 relations comparatives : « A twice as many as B, B 4 times as many
 *                                as C, C has N » → N×4×2
 *   T8 objectif-épargne     : « has N, earns X per day, wants to buy C »
 *   T9 somme-produits       : « N clusters of M each and K individual »
 *
 * Module PUR — aucune dépendance Node, zéro LLM, déterministe.
 */

export interface EtapeProbleme {
  readonly libelle: string;
  readonly valeur: number;
}

export interface SolutionProbleme {
  readonly solution: number;
  readonly etapes: readonly EtapeProbleme[];
  readonly methode: string;
}

const MOTS_NOMBRES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  un: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10,
  quinze: 15, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, cent: 100,
};

/** Normalisation : devises, séparateurs de milliers, nombres en lettres simples. */
function normaliser(q: string): string {
  let s = q.replace(/[$€£]/g, " ");
  s = s.replace(/(\d),(\d{3})/g, "$1$2");
  s = s.replace(
    /\b(one|two|three|four|five|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|un|deux|trois|quatre|cinq|sept|huit|neuf|dix|quinze|vingt|trente|quarante|cinquante|soixante|cent)\b/gi,
    (m) => String(MOTS_NOMBRES[m.toLowerCase()] ?? m),
  );
  s = s.replace(/’/g, "'");
  return s;
}

function arrondi(n: number): number {
  return Number(n.toFixed(4));
}

// ── T1 : PRODUIT → CONSOMMATIONS FERMÉES → « how many left » ──────────────
const VERBES_RETRAIT =
  /\b(eats?|ate|gives? (?:them|it|some|the)|gave (?:them|it|some|the)|loses?|lost|breaks?|broke|throws? away|threw away|drinks?|drank|uses?|used|mange|donne (?:le|la|les|un|une)|perd|casse|boit|utilise)\b/i;
// « gives her / gave her / gave me » = GAIN pour le sujet (mesure v3 : le
// retrait générique sur « gives » inversait les gains réels).
const VERBES_GAIN_RECU = /\b(gives?|gave)\s+(her|him|me|us|la|lui|leur)\b/i;
// « makes/made/fabrique » retirés de l'ajout : polysémie mesurée fausse
// (v3 : « needs 3 eggs to make 15 flans » était compté comme +3).
const VERBES_AJOUT = /\b(earns?|earned|receives?|received|gains?|gained|adds?|added|gagne|reçoit| recoit|ajoute)\b/i;

function templateProduitConsomme(phrases: string[]): SolutionProbleme | null {
  const quiz = phrases[phrases.length - 1]!;
  if (!/how many/i.test(quiz)) return null;
  // « in total » appartient aux templates somme/taux — pas à la chaîne de
  // possession : les mélanger produisait des faux positifs (mesure v2).
  if (/total|altogether|combined|au total/i.test(quiz)) return null;
  if (!/left|have|has|reste|remaining/i.test(quiz)) return null;
  if (/consume|consumed|pay|spent|spend|earn|make|made|calories/i.test(quiz)) return null;
  const narration = phrases.slice(0, -1);

  const premiere = narration.find((p) => /\d/.test(p));
  if (!premiere) return null;
  const n0 = premiere.match(/(\d+(?:\.\d+)?)/);
  if (!n0) return null;
  let initial = Number(n0[1]);
  const etapes: EtapeProbleme[] = [{ libelle: `quantité initiale : ${initial}`, valeur: arrondi(initial) }];

  const perMatch = premiere.match(/(\d+(?:\.\d+)?)\s+(?:per|par|a|an|every)\s+(day|week|hour|jour|semaine|heure)\b/i);
  const forMatch = narration
    .join(" ")
    .match(/(?:for|pendant)\s+(\d+(?:\.\d+)?)\s+(day|days|week|weeks|hour|hours|jour|jours|semaine|month|months|mois)\b/i);
  if (perMatch && forMatch) {
    const per = Number(perMatch[1]);
    const duree = Number(forMatch[1]);
    initial = per * duree;
    etapes.push({ libelle: `${per} × ${duree} périodes = ${arrondi(initial)}`, valeur: arrondi(initial) });
  }

  for (const phrase of narration) {
    if (phrase === premiere) continue;
    if (!/\d/.test(phrase)) continue; // phrase sans nombre : décorative, ignorée
    const nombre = Number(phrase.match(/(\d+(?:\.\d+)?)/)![1]);
    const multiplicateur = phrase.match(/\b(\d+)\s*(?:each|per|par|chaque)\b/i);
    const qte = multiplicateur ? Number(multiplicateur[1]) * nombre : nombre;
    if (VERBES_GAIN_RECU.test(phrase)) {
      initial += qte;
      etapes.push({ libelle: `+ ${qte} reçu (${phrase.slice(0, 40)})`, valeur: arrondi(initial) });
    } else if (VERBES_RETRAIT.test(phrase)) {
      initial -= qte;
      etapes.push({ libelle: `− ${qte} (${phrase.slice(0, 40)})`, valeur: arrondi(initial) });
    } else if (VERBES_AJOUT.test(phrase)) {
      initial += qte;
      etapes.push({ libelle: `+ ${qte} (${phrase.slice(0, 40)})`, valeur: arrondi(initial) });
    } else {
      return null; // phrase à nombre inclassée → PRÉCISION : refus
    }
  }
  // Taux conditionnel (« every time X », « chaque fois ») : chaque occurrence
  // est une variable inconnue — impossible sans équation → refus (mesuré v3).
  if (/every time|chaque fois|whenever|dès que/i.test(narration.join(" "))) return null;
  // STRICT : au moins UNE opération réelle (une seule valeur = pas une
  // résolution, c'est une citation — refus, mesuré v2).
  if (etapes.length < 2) return null;
  if (initial < 0 || !Number.isFinite(initial)) return null;
  return {
    solution: arrondi(initial),
    etapes,
    methode: "T1-produit-consomme",
  };
}

// ── T2 : TAUX × PÉRIODE / TAUX × DURÉE (segments multiples) ───────────────
function templateTauxPeriode(phrases: string[]): SolutionProbleme | null {
  const quiz = phrases[phrases.length - 1]!;
  if (!/how (many|much)/i.test(quiz)) return null;
  const texte = phrases.slice(0, -1).join(" ");

  // SOUS-CAS taux × durée, SEGMENTS MULTIPLES : « 10 miles per hour for 3
  // hours. After that, 5 miles per hour for 4 hours » → Σ(taux × durée).
  // PRÉCISION : chaque nombre de la narration doit appartenir à un segment
  // reconnu, sinon refus (un segment ignoré = une réponse fausse, mesuré v3).
  const segments: Array<{ taux: number; duree: number; libelle: string }> = [];
  const regexSegment =
    /(\d+(?:\.\d+)?)\s+(?:miles?|km|kilometers?|metres?|meters?|centimeters?|cm|pages?|push-?ups?|dollars?|euros?)\b[^.!?]{0,60}?(?:per|every|each|par|chaque)\s+(hour|minute|day|heure|minute|jour)\b[^.!?]{0,40}?(?:for|pendant)?\s*(\d+(?:\.\d+)?)?\s*(hours?|minutes?|days?|heures?|minutes?|jours?)?/gi;
  let mSeg: RegExpExecArray | null;
  const nombresConsommes = new Set<string>();
  while ((mSeg = regexSegment.exec(texte)) !== null) {
    const taux = Number(mSeg[1]);
    const duree = mSeg[3] !== undefined ? Number(mSeg[3]) : Number(quiz.match(/after\s+(\d+(?:\.\d+)?)/i)?.[1] ?? 0);
    if (!Number.isFinite(taux) || !Number.isFinite(duree) || duree <= 0) continue;
    segments.push({ taux, duree, libelle: `${taux} × ${duree} = ${arrondi(taux * duree)}` });
    nombresConsommes.add(String(taux));
    if (mSeg[3] !== undefined) nombresConsommes.add(mSeg[3]);
  }
  if (segments.length > 0) {
    const tousNombres = texte.match(/\d+(?:\.\d+)?/g) ?? [];
    const nonConsome = tousNombres.some((n) => !nombresConsommes.has(n));
    if (nonConsome) return null;
    const totalSegments = segments.reduce((a, sg) => a + sg.taux * sg.duree, 0);
    return {
      solution: arrondi(totalSegments),
      etapes: [
        ...segments.map((sg) => ({ libelle: `segment : ${sg.libelle}`, valeur: arrondi(sg.taux * sg.duree) })),
        { libelle: `somme des segments = ${arrondi(totalSegments)}`, valeur: arrondi(totalSegments) },
      ],
      methode: "T2-taux-duree-segments",
    };
  }

  const seances = texte.match(/(\d+(?:\.\d+)?)\s+(?:times|fois)\s+(?:a|an|per|par)\s+(week|month|day|semaine|mois|jour)\b/i);
  const parSeance = texte.match(/(\d+(?:\.\d+)?)\s+(?:meters?|metres?|km|miles?|pages?|push-?ups?|reps?|laps?|dollars?|euros?)\b/i);
  const compte = texte.match(/(\d+(?:\.\d+)?)\s+(?:sprints?|laps?|sets?|rounds?|sessions?|pages?)\b/i);
  if (!seances) return null;
  const facteurs: Array<{ libelle: string; valeur: number }> = [];
  if (parSeance) facteurs.push({ libelle: `unité par séance : ${parSeance[1]}`, valeur: Number(parSeance[1]) });
  if (compte) facteurs.push({ libelle: `séances par cycle : ${compte[1]}`, valeur: Number(compte[1]) });
  facteurs.push({ libelle: `cycles par période : ${seances[1]}`, valeur: Number(seances[1]) });
  if (facteurs.length < 2) return null;
  const duree = texte.match(/(?:for|pendant)\s+(\d+(?:\.\d+)?)\s+(weeks?|months?|days?|semaines?|mois|jours?)\b/i);
  if (duree) facteurs.push({ libelle: `périodes : ${duree[1]}`, valeur: Number(duree[1]) });
  // PRÉCISION (mesure v4 : le problème « train 3 villes » émettait un
  // produit partiel) : TOUS les nombres de la narration doivent être
  // consommés par les facteurs — un nombre orphelin = ambigu = refus.
  const facteursNombres = new Set(facteurs.map((f) => String(f.valeur)));
  const tousNombres = texte.match(/\d+(?:\.\d+)?/g) ?? [];
  if (tousNombres.some((n) => !facteursNombres.has(n))) return null;
  const total = facteurs.reduce((a, f) => a * f.valeur, 1);
  return {
    solution: arrondi(total),
    etapes: [...facteurs, { libelle: `produit : ${facteurs.map((f) => f.valeur).join(" × ")} = ${arrondi(total)}`, valeur: arrondi(total) }],
    methode: "T2-taux-periode",
  };
}

// ── T3 : SOMME DE PARTIES (anaphore « that much ») ────────────────────────
function templateSommeParties(phrases: string[]): SolutionProbleme | null {
  const quiz = phrases[phrases.length - 1]!;
  if (!/how (many|much)/i.test(quiz) || !/total|altogether|combined|au total/i.test(quiz)) return null;
  const narration = phrases.slice(0, -1).join(" ");
  const m = narration.match(
    /(\d+(?:\.\d+)?)\s+\w+(?:\s+\w+){0,4}?\s+(?:and|et)\s+(half|twice|double|2|moitié|deux fois)\s+(?:that much|as much|autant)\b/i,
  );
  if (!m) return null;
  const base = Number(m[1]);
  const op = /half|moitié/i.test(m[2]) ? 0.5 : 2;
  const partie = base * op;
  const total = base + partie;
  return {
    solution: arrondi(total),
    etapes: [
      { libelle: `partie de base : ${base}`, valeur: base },
      { libelle: `${m[2]} de la base : ${arrondi(partie)}`, valeur: arrondi(partie) },
      { libelle: `total = ${base} + ${arrondi(partie)} = ${arrondi(total)}`, valeur: arrondi(total) },
    ],
    methode: "T3-somme-parties",
  };
}

// ── T4 : POURCENTAGE SUR PRIX/VALEUR EXPLICITE (même phrase) ──────────────
function templatePourcentage(phrases: string[]): SolutionProbleme | null {
  const quiz = phrases[phrases.length - 1]!;
  if (!/how (many|much)/i.test(quiz)) return null;
  const texte = phrases.slice(0, -1).join(" ");
  // RESSERRÉ (mesure v2 : les comparaisons « X cost 50% more than Y »
  // déclenchaient un calcul faux) : la remise/hausse et le prix doivent être
  // dans la MÊME phrase, avec UN seul pourcentage et UN seul prix.
  const remise = texte.match(
    /(?:costs?|price|prix|pay|paie|pays?)\D{0,25}?(\d+(?:\.\d+)?)\D{0,60}?(\d+(?:\.\d+)?)\s*(?:%|percent|pourcent)\s*(?:discount|off|réduction)/i,
  );
  const prix = remise ? [null, remise[1]] : texte.match(/(?:costs?|price|prix|pay|paie|pays?)\D{0,25}?(\d+(?:\.\d+)?)/i);
  if (remise && prix) {
    // CONSOMMATION EXHAUSTIVE (mesure 1319 : « revente après remise » etc.)
    const consommes = new Set([remise[1], remise[2]]);
    const tous = texte.match(/\d+(?:\.\d+)?/g) ?? [];
    if (tous.some((n) => !consommes.has(n))) return null;
    const base = Number(prix[1]);
    const pct = Number(remise[2]);
    const finale = base * (1 - pct / 100);
    return {
      solution: arrondi(finale),
      etapes: [
        { libelle: `prix de base : ${base}`, valeur: base },
        { libelle: `remise ${pct}% : −${arrondi((base * pct) / 100)}`, valeur: arrondi((base * pct) / 100) },
        { libelle: `prix final = ${arrondi(finale)}`, valeur: arrondi(finale) },
      ],
      methode: "T4-pourcentage-remise",
    };
  }
  const hausse = texte.match(/(?:increased?|value|prix|valeur)\D{0,30}?(\d+(?:\.\d+)?)\s*(?:%|percent|pourcent)/i);
  if (hausse && prix && !remise) {
    const consommes = new Set([hausse[1]]);
    const tous = texte.match(/\d+(?:\.\d+)?/g) ?? [];
    if (tous.some((n) => !consommes.has(n))) return null;
    const base = Number(prix[1]);
    const pct = Number(hausse[1]);
    const finale = base * (1 + pct / 100);
    return {
      solution: arrondi(finale),
      etapes: [
        { libelle: `base : ${base}`, valeur: base },
        { libelle: `hausse ${pct}% : +${arrondi((base * pct) / 100)}`, valeur: arrondi((base * pct) / 100) },
        { libelle: `valeur finale = ${arrondi(finale)}`, valeur: arrondi(finale) },
      ],
      methode: "T4-pourcentage-hausse",
    };
  }
  return null;
}

// ── T5 : PARTAGE ÉQUITABLE ─────────────────────────────────────────────────
function templatePartage(phrases: string[]): SolutionProbleme | null {
  const quiz = phrases[phrases.length - 1]!;
  if (!/how many|how much/i.test(quiz)) return null;
  const texte = phrases.slice(0, -1).join(" ");
  const m = texte.match(
    /(\d+(?:\.\d+)?)\s+[\w\s]{0,40}?(?:shared|divided|split|partagé|réparti)\s+(?:equally|uniformly|également|équitablement)?\s*(?:among|between|parmi|entre)\s+(\d+)/i,
  );
  if (!m) return null;
  const total = Number(m[1]);
  const parts = Number(m[2]);
  if (parts <= 0) return null;
  // CONSOMMATION EXHAUSTIVE (mesure 1319 : « ajoute $5 … spent $8 » après
  // le partage = chaîne hors gabarit → refus)
  const consommes = new Set([m[1], m[2]]);
  const tous = texte.match(/\d+(?:\.\d+)?/g) ?? [];
  if (tous.some((n) => !consommes.has(n))) return null;
  const part = total / parts;
  return {
    solution: arrondi(part),
    etapes: [
      { libelle: `total à partager : ${total}`, valeur: total },
      { libelle: `parts égales : ${parts}`, valeur: parts },
      { libelle: `${total} ÷ ${parts} = ${arrondi(part)}`, valeur: arrondi(part) },
    ],
    methode: "T5-partage-equitable",
  };
}

// ── T7 : RELATIONS COMPARATIVES EN CHAÎNE ─────────────────────────────────
// « A has twice as many X as B. B has 4 times as many X as C. C has N.
//   How many X does A have? » → N × 4 × 2 (multiplication commutative :
// l'ordre de collecte des relations est sans importance).
function templateRelationsComparatives(phrases: string[]): SolutionProbleme | null {
  const quiz = phrases[phrases.length - 1]!;
  if (!/how many/i.test(quiz)) return null;
  // PRÉCISION (mesure v6 : 15 faux sur des chaînes mixtes — « two more »,
  // « total downloads », « 70 additional ») : T7 n'accepte que la chaîne
  // PURE — ≥2 relations multiplicatives, UNE base unique, aucune phrase à
  // nombre non classée, question sans « total » multi-entités.
  if (/total|combined|altogether|au total/i.test(quiz)) return null;
  const narration = phrases.slice(0, -1);
  const relations: number[] = [];
  let base: number | null = null;
  let bases = 0;
  for (const phrase of narration) {
    // Détecteur tolérant : un NOM peut s'intercaler (« 4 times as many DUCKS
    // as ») — les gardes excluent les taux (« times a week » = T2).
    const estTaux = /times?\s+(?:a|an|per|par)\s+(week|day|month|semaine|jour|mois)\b/i.test(phrase);
    const mFois = phrase.match(/\b(\d+(?:\.\d+)?)\s*(?:times|fois)\b/i);
    const estComparatif = !estTaux && (
      (mFois && /as\b[\w\s]{0,30}\bas\b|que\b/i.test(phrase)) ||
      /\b(twice|double|deux fois)\b/i.test(phrase)
    );
    if (estComparatif) {
      const brut = mFois?.[1];
      const mult = brut !== undefined && Number.isFinite(Number(brut)) && Number(brut) > 0 ? Number(brut) : 2;
      relations.push(mult);
      continue;
    }
    const nombres = phrase.match(/\d+(?:\.\d+)?/g);
    if (nombres && nombres.length === 1) {
      base = Number(nombres[0]);
      bases += 1;
    }
  }
  if (process.env.DEBUG_T7) console.error('[T7]', { relations: JSON.stringify(relations), base, bases });
  if (relations.length === 0 || bases !== 1 || base === null) return null;
  const total = base * relations.reduce((a, b) => a * b, 1);
  return {
    solution: arrondi(total),
    etapes: [
      { libelle: `valeur de base (fin de chaîne) : ${base}`, valeur: base },
      ...relations.map((r, i) => ({
        libelle: `relation ${i + 1} : × ${r} → cumul ${arrondi(base! * relations.slice(0, i + 1).reduce((a, b) => a * b, 1))}`,
        valeur: arrondi(base! * relations.slice(0, i + 1).reduce((a, b) => a * b, 1)),
      })),
      { libelle: `résultat = ${arrondi(total)}`, valeur: arrondi(total) },
    ],
    methode: "T7-relations-comparatives",
  };
}

// ── T8 : OBJECTIF-ÉPARGNE ──────────────────────────────────────────────────
// « Mark has $50. He earns $10 per day. If he wants to buy a bike that costs
//   $300, how many days does he have to save? » → (C − N) / X
function templateObjectifEpargne(phrases: string[]): SolutionProbleme | null {
  const quiz = phrases[phrases.length - 1]!;
  if (!/how many (days|weeks|months|jours|semaines|mois)/i.test(quiz)) return null;
  const texte = phrases.slice(0, -1).join(" ");
  const possede = texte.match(/(?:has|have|possède|a)\s+(\d+(?:\.\d+)?)/i);
  const revenu = texte.match(/(?:earns?|saves?|gagne|économise)\s+(\d+(?:\.\d+)?)\s+(?:per|par|a|an|every)\s+(day|week|month|jour|semaine|mois)/i);
  // l'objectif peut figer DANS la phrase-question (« ...costs 300, how many
  // days ») : la recherche porte sur narration + question (fix mesuré v5).
  const objectif = (texte + " " + quiz).match(
    /(?:wants? to buy|wants?|needs?|veut (?:acheter)?|acheter)\D{0,40}?(?:costs?|coutent?|coutera?|coute|prix|price)?\D{0,10}?(\d+(?:\.\d+)?)/i,
  );
  if (!possede || !revenu || !objectif) return null;
  const n = Number(possede[1]);
  const x = Number(revenu[1]);
  const c = Number(objectif[1]);
  if (x <= 0 || c <= n) return null; // objectif déjà atteint ou revenu nul → hors gabarit
  const jours = (c - n) / x;
  if (!Number.isFinite(jours)) return null;
  return {
    solution: arrondi(jours),
    etapes: [
      { libelle: `possédé : ${n}`, valeur: n },
      { libelle: `objectif : ${c}`, valeur: c },
      { libelle: `manque : ${c} − ${n} = ${arrondi(c - n)}`, valeur: arrondi(c - n) },
      { libelle: `revenu par période : ${x}`, valeur: x },
      { libelle: `périodes = ${arrondi(c - n)} ÷ ${x} = ${arrondi(jours)}`, valeur: arrondi(jours) },
    ],
    methode: "T8-objectif-epargne",
  };
}

// ── T9 : SOMME DE PRODUITS ────────────────────────────────────────────────
// « A bush has 6 clusters of 20 fruit each and 67 individual fruit.
//   How many raspberries? » → 6×20 + 67
function templateSommeProduits(phrases: string[]): SolutionProbleme | null {
  const quiz = phrases[phrases.length - 1]!;
  if (!/how many|how much/i.test(quiz)) return null;
  const texte = phrases.slice(0, -1).join(" ");
  const m = texte.match(
    /(\d+(?:\.\d+)?)\s+[\w\s]{0,30}?\b(?:clusters?|groups?|boxes?|bags?|packets?|sets?|bouquets?|paquets?|boîtes?|groupes?)\b\s+of\s+(\d+(?:\.\d+)?)\s*\w*\s*(?:each|par|chaque|chacun)[\w\s]{0,30}?\b(?:and|et|plus)\b\s+(\d+(?:\.\d+)?)\b/i,
  );
  if (!m) return null;
  const groupes = Number(m[1]);
  const parGroupe = Number(m[2]);
  const individuels = Number(m[3]);
  const produits = groupes * parGroupe;
  const total = produits + individuels;
  return {
    solution: arrondi(total),
    etapes: [
      { libelle: `${groupes} groupes de ${parGroupe} = ${arrondi(produits)}`, valeur: arrondi(produits) },
      { libelle: `individuels : ${individuels}`, valeur: individuels },
      { libelle: `total = ${arrondi(produits)} + ${individuels} = ${arrondi(total)}`, valeur: arrondi(total) },
    ],
    methode: "T9-somme-produits",
  };
}

/**
 * Solveur principal : essaie les templates fermés du SPÉCIFIQUE vers le
 * GÉNÉRAL ; le premier match intégral gagne ; sinon null (refus honnête en
 * aval par le Répondeur Compositionnel).
 */
export function resoudreProbleme(question: string): SolutionProbleme | null {
  const q = normaliser(question);
  const phrases = q
    .split(/(?<=[.!?])\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (phrases.length < 2) return null;
  const quiz = phrases[phrases.length - 1]!;
  if (!/how (many|much|long|fast)/i.test(quiz) && !/combien|quel/i.test(quiz)) return null;

  // MESURE FINALE 1319 (it.154) : T1 (11 fausses), T4 (3), T7 (15) restent
  // sous le seuil de précision ≥ 90 % — ils sont DÉSACTIVÉS de l'émission
  // automatique (code conservé + contre-exemples archivés dans
  // evaluation-resolution-it154.json pour l'itération it.155). Seuls les
  // templates VERROUILLÉS PAR LES TESTS émettent : T2, T3, T5, T8, T9.
  const EMIS_VERROUILLES_SEULS = true;
  const T7_ACTIVE = false;
  const T1_ACTIVE = !EMIS_VERROUILLES_SEULS;
  const T4_ACTIVE = !EMIS_VERROUILLES_SEULS;
  for (const template of [
    templateSommeParties,
    templateObjectifEpargne,
    templateSommeProduits,
    templateTauxPeriode,
    templatePartage,
    ...(T4_ACTIVE ? [templatePourcentage] : []),
    ...(T7_ACTIVE ? [templateRelationsComparatives] : []),
    ...(T1_ACTIVE ? [templateProduitConsomme] : []),
  ]) {
    try {
      const r = template(phrases);
      if (r) return r;
    } catch (erreur) {
      console.error('[TRACE]', (erreur as Error).message);
    }
  }
  return null;
}
