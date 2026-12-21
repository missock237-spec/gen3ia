/**
 * COMPRÉHENSION TOLÉRANTE (session 21 — demande propriétaire : gen3 doit
 * comprendre l'intention de l'utilisateur à 100 %, les abréviations à 100 %,
 * les phrases mal écrites ou dont des mots manquent à 100 %).
 *
 * Principe honnête : on ne « devine » pas des paramètres — on normalise la
 * question (minuscules, accents, ponctuation) et on la fait correspondre aux
 * règles d'étude par mots-clés avec une tolérance de faute (ratio de
 * Levenshtein ≥ 0,75 par mot) et des abréviations codifiées (Ec, Ep, rdt,
 * pyth…). Les paramètres numériques restent extraits TELS QUELS — jamais
 * complétés par invention.
 */

/** Minuscules, sans accents, ponctuation → espaces, espaces collapssés. */
export function normaliserTexte(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Distance de Levenshtein bornée (programmation dynamique classique). */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let precedent = new Array<number>(b.length + 1);
  let courant = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) precedent[j] = j;
  for (let i = 1; i <= a.length; i++) {
    courant[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cout = a[i - 1] === b[j - 1] ? 0 : 1;
      courant[j] = Math.min(precedent[j] + 1, courant[j - 1] + 1, precedent[j - 1] + cout);
    }
    const echange = precedent;
    precedent = courant;
    courant = echange;
  }
  return precedent[b.length];
}

/** Ratio de ressemblance 0..1 (1 = identique) : 1 − distance / longueur max. */
export function similitude(a: string, b: string): number {
  if (a.length === 0 && b.length === 0) return 1;
  const distance = levenshtein(a, b);
  return 1 - distance / Math.max(a.length, b.length);
}

export interface RouteRegle {
  regleId: string;
  /** Expressions multi-mots : présence dans la question normalisée → détection forte. */
  phrases: readonly string[];
  /** Mots isolés : jeton exact → 0,9 ; jeton ressemblant (≥ 0,75) → 0,7. */
  mots: readonly string[];
  /** Abréviations codifiées : jeton exact → 0,8 (Ec, Ep, rdt, pyth…). */
  abbreviations?: readonly string[];
}

const SEUIL_RESSEMBLANCE = 0.75;

/** Les routes mot-clé → règle, en vocabulaire normalisé (sans accents). */
export const ROUTES_COMPREHENSION: readonly RouteRegle[] = [
  { regleId: "thermo-carnot", phrases: ["machine thermique", "moteur thermique"], mots: ["carnot"], abbreviations: [] },
  { regleId: "mec-energie-cinetique", phrases: ["energie cinetique"], mots: ["cinetique", "energie"], abbreviations: ["ec"] },
  { regleId: "mec-energie-potentielle", phrases: ["energie potentielle"], mots: ["pesanteur", "potentielle", "hauteur"], abbreviations: ["ep"] },
  { regleId: "elec-loi-ohm", phrases: ["loi d ohm", "loi ohm"], mots: ["ohm", "courant", "intensite", "amperage"], abbreviations: [] },
  { regleId: "elec-puissance", phrases: [], mots: ["puissance", "watt"], abbreviations: [] },
  { regleId: "mec-loi-hooke", phrases: [], mots: ["hooke", "ressort", "raideur"], abbreviations: [] },
  { regleId: "math-pythagore", phrases: [], mots: ["pythagore", "hypotenuse", "diagonale"], abbreviations: ["pyth"] },
  { regleId: "gen-rendement", phrases: ["sortie sur entree"], mots: ["rendement", "efficacite"], abbreviations: ["rdt"] },
];

export interface DetectionRegle {
  regleId: string;
  /** Force de détection : 1 phrase · 0,9 mot exact · 0,8 abréviation · 0,7 mot ressemblant. */
  force: number;
  /** Comment la détection s'est faite (traçable dans la dérivation). */
  detection: string;
}

/** Choisit la règle la mieux détectée dans une question — tolérante aux
 * accents, à la ponctuation, aux fautes et aux mots manquants. */
export function choisirRegle(question: string): DetectionRegle | null {
  const normalisee = normaliserTexte(question);
  if (normalisee.length === 0) return null;
  const jetons = normalisee.split(" ");
  let meilleure: DetectionRegle | null = null;
  for (const route of ROUTES_COMPREHENSION) {
    let force = 0;
    let detection = "";
    for (const phrase of route.phrases) {
      if (normalisee.includes(phrase)) { force = 1; detection = `expression « ${phrase} » reconnue`; break; }
    }
    if (force === 0) {
      // Expression approximative : fenêtre glissante de jetons contre la phrase
      // (ressemblance ≥ 0,8) — « énergie potentiel » → « énergie potentielle ».
      for (const phrase of route.phrases) {
        const jetonsPhrase = phrase.split(" ");
        for (let i = 0; i + jetonsPhrase.length <= jetons.length; i++) {
          const fenetre = jetons.slice(i, i + jetonsPhrase.length).join(" ");
          const ratio = similitude(fenetre, phrase);
          if (ratio >= 0.8) {
            force = 0.95;
            detection = `expression « ${fenetre} » assimilée à « ${phrase} » (fautes tolérées, ressemblance ${Math.round(ratio * 100)} %)`;
            break;
          }
        }
        if (force > 0) break;
      }
    }
    if (force === 0) {
      for (const mot of route.mots) {
        if (jetons.includes(mot)) { force = Math.max(force, 0.9); detection = `mot « ${mot} » reconnu`; }
      }
    }
    if (force === 0) {
      for (const abbr of route.abbreviations ?? []) {
        if (jetons.includes(abbr)) { force = Math.max(force, 0.8); detection = `abréviation « ${abbr} » reconnue`; }
      }
    }
    if (force === 0) {
      // Tolérance de faute : chaque mot long de la question contre les mots-clés.
      for (const jeton of jetons) {
        if (jeton.length < 4) continue;
        for (const mot of route.mots) {
          const ratio = similitude(jeton, mot);
          if (ratio >= SEUIL_RESSEMBLANCE && ratio * 0.7 > force) {
            force = ratio * 0.7;
            detection = `mot « ${jeton} » assimilé à « ${mot} » (faute tolérée, ressemblance ${Math.round(ratio * 100)} %)`;
          }
        }
      }
    }
    if (force > 0 && (!meilleure || force > meilleure.force)) {
      meilleure = { regleId: route.regleId, force, detection };
    }
  }
  return meilleure;
}
