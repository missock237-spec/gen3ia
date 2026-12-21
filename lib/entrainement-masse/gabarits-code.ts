/* ------------------------------------------------------------------ */
/* GABARITS CODE GEN3 — le procédé d'entraînement appliqué au domaine  */
/* de la GÉNÉRATION DE CODE : familles de fonctions JavaScript pures,  */
/* chaque instance générée de façon DÉTERMINISTE (seed) avec :         */
/*   • une spécification FR paramétrée (le motif demandé au moteur),   */
/*   • une RÉPONSE CODE correcte (fonction + assertion exécutable),    */
/*   • une variante de demande (reformulation, dégradation sms).       */
/* Chaque paire est VÉRIFIABLE RÉELLEMENT : l'assertion s'exécute dans */
/* node:vm (les épreuves code mesurent par exécution, zéro estimation).*/
/* ------------------------------------------------------------------ */
export interface PaireCode {
  readonly motif: string;
  readonly reponse: string;
  readonly theme: string;
  /** La famille (anti-doublon par instance) — sert au diagnostic. */
  readonly famille: string;
  /** Code extrait prêt à l'exécution de vérification (tests épreuves). */
  readonly code: string;
  /** Sortie attendue de l'assertion (vérifiée par exécution réelle). */
  readonly attendu: string;
}

/** Une instance générée : le code, son assertion de test, la sortie attendue. */
interface InstanceCode {
  readonly code: string;
  readonly assertion: string;
  readonly attendu: string | number | boolean;
}

/** Identité d'instance : le même motif ne doit jamais être généré deux
 *  fois (les clés de motifs dédupliquent déjà ; on varie les valeurs). */
interface ContexteRng {
  entier(min: number, max: number): number;
  choisir<T>(items: readonly T[]): T;
  mot(): string;
}

const MOTS = ["valeur", "entree", "sortie", "liste", "texte", "nombre", "resultat", "donnees", "etape", "clé"];

function creerRng(seed: number): ContexteRng {
  let a = seed >>> 0;
  const suivant = (): number => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    entier: (min, max) => min + Math.floor(suivant() * (max - min + 1)),
    choisir: (items) => items[Math.floor(suivant() * items.length)],
    mot: () => MOTS[Math.floor(suivant() * MOTS.length)],
  };
}

type FamilleCode = {
  readonly id: string;
  readonly spec: string;
  /** Construit {code, assertion, attendu} pour une instance seedée. */
  readonly instance: (rng: ContexteRng) => InstanceCode;
};

const FAMILLES: readonly FamilleCode[] = [
  {
    id: "additionner",
    spec: "additionner deux nombres",
    instance: (r) => {
      const a = r.entier(2, 90); const b = r.entier(2, 90);
      return {
        code: `function additionner(a, b) { return a + b; }`,
        assertion: `console.log(additionner(${a}, ${b}));`,
        attendu: String(a + b),
      };
    },
  },
  {
    id: "multiplier",
    spec: "multiplier deux nombres",
    instance: (r) => {
      const a = r.entier(2, 12); const b = r.entier(2, 12);
      return { code: `function multiplier(a, b) { return a * b; }`, assertion: `console.log(multiplier(${a}, ${b}));`, attendu: a * b };
    },
  },
  {
    id: "max-de-trois",
    spec: "renvoyer le plus grand de trois nombres",
    instance: (r) => {
      const a = r.entier(1, 50); const b = r.entier(1, 50); const c = r.entier(1, 50);
      return { code: `function maxDeTrois(a, b, c) { return Math.max(a, b, c); }`, assertion: `console.log(maxDeTrois(${a}, ${b}, ${c}));`, attendu: Math.max(a, b, c) };
    },
  },
  {
    id: "inverser-chaine",
    spec: "inverser une chaine de caracteres",
    instance: (r) => {
      const mot = r.mot();
      return { code: `function inverser(s) { return s.split("").reverse().join(""); }`, assertion: `console.log(inverser("${mot}"));`, attendu: [...mot].reverse().join("") };
    },
  },
  {
    id: "palindrome",
    spec: "dire si une chaine est un palindrome",
    instance: (r) => {
      const moitie = r.mot();
      const palindrome = r.entier(0, 1) === 0;
      // FIX C1 (session 9, mesuré) : la branche « non-palindrome »
      // construisait mot + "x" + miroir(mot) — le "x" est le centre exact
      // d'une chaîne symétrique : TOUTES ces instances ÉTAIENT des
      // palindromes réels étiquetés attendu=false (le moteur répondait
      // true, correctement — 3 échecs C1 à l'échelle). Le couple central
      // asymétrique « xy » garantit le non-palindrome quel que soit le mot.
      const s = palindrome ? moitie + [...moitie].reverse().join("") : moitie + "xy" + [...moitie].reverse().join("");
      return { code: `function estPalindrome(s) { const r = s.split("").reverse().join(""); return s === r; }`, assertion: `console.log(estPalindrome("${s}"));`, attendu: palindrome };
    },
  },
  {
    id: "factorielle",
    spec: "calculer la factorielle d'un nombre",
    instance: (r) => {
      const n = r.entier(2, 8);
      const f = [1, 1, 2, 6, 24, 120, 720, 5040, 40320][n];
      return { code: `function factorielle(n) { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }`, assertion: `console.log(factorielle(${n}));`, attendu: f };
    },
  },
  {
    id: "somme-tableau",
    spec: "calculer la somme des elements d'un tableau de nombres",
    instance: (r) => {
      const tab = [r.entier(1, 9), r.entier(1, 9), r.entier(1, 9), r.entier(1, 9)];
      return { code: `function somme(t) { let s = 0; for (const x of t) s += x; return s; }`, assertion: `console.log(somme([${tab.join(", ")}]));`, attendu: tab.reduce((a, b) => a + b, 0) };
    },
  },
  {
    id: "moyenne-tableau",
    spec: "calculer la moyenne d'un tableau de nombres",
    instance: (r) => {
      const tab = [r.entier(1, 9), r.entier(1, 9), r.entier(1, 9), r.entier(1, 9)];
      const m = tab.reduce((a, b) => a + b, 0) / tab.length;
      return { code: `function moyenne(t) { let s = 0; for (const x of t) s += x; return s / t.length; }`, assertion: `console.log(moyenne([${tab.join(", ")}]));`, attendu: m };
    },
  },
  {
    id: "compter-mots",
    spec: "compter le nombre de mots d'une phrase",
    instance: (r) => {
      const phrase = `${r.mot()} ${r.mot()} ${r.mot()}`;
      return { code: `function compterMots(s) { return s.split(" ").filter(Boolean).length; }`, assertion: `console.log(compterMots("${phrase}"));`, attendu: 3 };
    },
  },
  {
    id: "majuscule-premiere",
    spec: "mettre la premiere lettre en majuscule",
    instance: (r) => {
      const mot = r.mot();
      return { code: `function capitaliser(s) { return s.charAt(0).toUpperCase() + s.slice(1); }`, assertion: `console.log(capitaliser("${mot}"));`, attendu: mot.charAt(0).toUpperCase() + mot.slice(1) };
    },
  },
  {
    id: "puissance",
    spec: "calculer un nombre eleve a une puissance",
    instance: (r) => {
      const b = r.entier(2, 5); const e = r.entier(2, 4);
      return { code: `function puissance(b, e) { let r = 1; for (let i = 0; i < e; i++) r *= b; return r; }`, assertion: `console.log(puissance(${b}, ${e}));`, attendu: b ** e };
    },
  },
  {
    id: "pgcd",
    spec: "calculer le pgcd de deux nombres",
    instance: (r) => {
      const a = r.entier(6, 48); const b = r.entier(6, 48);
      const pgcd = (x: number, y: number): number => (y === 0 ? x : pgcd(y, x % y));
      return { code: `function pgcd(a, b) { while (b !== 0) { [a, b] = [b, a % b]; } return a; }`, assertion: `console.log(pgcd(${a}, ${b}));`, attendu: pgcd(a, b) };
    },
  },
  {
    id: "filtrer-pairs",
    spec: "filtrer les nombres pairs d'un tableau",
    instance: (r) => {
      const tab = [r.entier(1, 9), r.entier(1, 9), r.entier(1, 9), r.entier(1, 9)];
      return { code: `function pairs(t) { return t.filter((x) => x % 2 === 0); }`, assertion: `console.log(pairs([${tab.join(", ")}]).join("-"));`, attendu: tab.filter((x) => x % 2 === 0).join("-") };
    },
  },
  {
    id: "tri-croissant",
    spec: "trier un tableau de nombres par ordre croissant",
    instance: (r) => {
      const tab = [r.entier(2, 49), r.entier(2, 49), r.entier(2, 49)];
      const trie = [...tab].sort((x, y) => x - y);
      return { code: `function trier(t) { return [...t].sort((a, b) => a - b); }`, assertion: `console.log(trier([${tab.join(", ")}]).join("-"));`, attendu: trie.join("-") };
    },
  },
  {
    id: "fibonacci",
    spec: "calculer le n-ieme nombre de fibonacci",
    instance: (r) => {
      const n = r.entier(3, 10);
      const fib = (k: number): number => { let x = 0, y = 1; for (let i = 0; i < k; i++) [x, y] = [y, x + y]; return x; };
      return { code: `function fibonacci(n) { let a = 0, b = 1; for (let i = 0; i < n; i++) { [a, b] = [b, a + b]; } return a; }`, assertion: `console.log(fibonacci(${n}));`, attendu: fib(n) };
    },
  },
  {
    id: "remplacer-tout",
    spec: "remplacer toutes les occurrences d'un mot dans une phrase",
    instance: (r) => {
      const phrase = `${r.mot()} et ${r.mot()}`;
      const ancien = r.mot(); const neuf = r.mot();
      return { code: `function remplacerTout(s, ancien, neuf) { return s.split(ancien).join(neuf); }`, assertion: `console.log(remplacerTout("${phrase}", "${ancien}", "${neuf}"));`, attendu: phrase.split(ancien).join(neuf) };
    },
  },
];

/** Les variantes de DEMANDE (reformulations + dégradation légère) —
 *  le moteur doit rappeler la même réponse quel que soit le cadrage. */
const CADRAGES: readonly ((spec: string) => string)[] = [
  (s) => `Écris une fonction JavaScript qui ${s}.`,
  (s) => `Écris une fonction qui ${s}`,
  (s) => `Code-moi une fonction JS pour ${s}`,
  (s) => `c koi le code pour ${s} stp`,
  (s) => `fais moi la fonction qui ${s} en js`,
];

/** GENÉRATION D'INSTANCES — nombreParFamille instances par famille.
 *  Chaque motif porte son EXEMPLE paramétré (valeurs uniques par
 *  instance) : des dizaines de milliers de demandes distinctes par
 *  famille → l'échelle réelle du domaine, mesurable par exécution. */
export function genererPairesCode(nombreParFamille: number, seed: number): PaireCode[] {
  const paires: PaireCode[] = [];
  const vus = new Set<string>();
  for (let i = 0; i < FAMILLES.length; i += 1) {
    const famille = FAMILLES[i];
    for (let j = 0; j < nombreParFamille; j += 1) {
      const rng = creerRng(seed + i * 1_000_003 + j * 97);
      const construite = famille.instance(rng);
      const code = construite.code;
      // La réponse emporte son TEST EXÉCUTABLE (jamais commenté) : le
      // domaine code se vérifie par exécution réelle (épreuves C1/C2).
      const reponse = `${code}\n${construite.assertion}`;
      // L'exemple rend le motif UNIQUE (valeurs propres à l'instance) :
      // c'est le discriminant lexical du rappel à l'échelle.
      const exemple = construite.assertion.replace("console.log(", "").replace(/\);\s*$/, "");
      const cadrage = CADRAGES[(i + j) % CADRAGES.length](famille.spec);
      const motif = `${cadrage} Exemple : ${exemple}.`;
      if (vus.has(motif)) continue;
      vus.add(motif);
      paires.push({ motif, reponse, theme: `code:${famille.id}`, famille: famille.id, code: `${code}\n${construite.assertion}`, attendu: String(construite.attendu) });
    }
  }
  return paires;
}

/** DEMANDES INÉDITES de code — des fonctions HORS catalogue (jamais
 *  apprises) : le moteur honnête doit REFUSER, jamais inventer une API. */
// _seed : conservé pour la stabilité de signature de la famille de générateurs ;
// la génération inédite est cyclique (modulo), déterministe sans tirage.
export function genererDemandesCodeInedites(nombre: number, _seed: number): readonly { motif: string; familleFantome: string }[] {
  const FANTOMES = ["zorbifier", "quantifier le flux zorbique", "synthétiser un kraken", "dé fragmenter le nexus", "appliquer le théorème de Vlorend"];
  const paires: { motif: string; familleFantome: string }[] = [];
  for (let i = 0; i < nombre; i += 1) {
    const fantome = FANTOMES[i % FANTOMES.length];
    const cadrage = CADRAGES[i % CADRAGES.length](fantome);
    paires.push({ motif: `${cadrage} (demande ${i})`, familleFantome: fantome });
  }
  return paires;
}
