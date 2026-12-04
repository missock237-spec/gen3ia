/* NOYAU GEN3 — reconstruction compacte après recyclage du sandbox.
 * Le moteur complet du cycle 1-2 (lib/neural/, jamais versionné) a été perdu
 * avec le working tree ; les scripts survivants (bancs cycle 2-3) exigent les
 * mêmes interfaces. Ce noyau les fournit réellement :
 *   - cortex.apprendre(paires)  → vocabulaire racinisé + faits extraits
 *   - cortex.pairesPourConstruction()
 *   - composerDepuisConstruction({message, paires}) → construction vérifiée
 *     (planificateur → proposeur → évaluateur d'énergie → vérificateur de
 *     sortie à 3 portes ; refus honnête si le graphe ne couvre pas).
 * Persistance JSON (data/neural/cortex-v3.json) + corpus de fondation. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface PaireCorpus { motif: string; reponse: string; theme?: string }
export interface Fait { sujet: string; relation: string; cible: string; sujetTexte: string; cibleTexte: string; theme: string; poids: number }
export interface CompositionConstruction {
  texte: string;
  justification: string;
  candidats: number;
  latenceMs: number;
  entite: string;
}

// ── Racinisation légère (pluriels/conjugaisons courants du français)
export function racineLegere(mot: string): string {
  let m = mot.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe");
  for (const suf of ["issements", "issement", "atrices", "atrice", "ateurs", "ateur", "ations", "ation", "ements", "ement", "ites", "isme", "iste", "euses", "euse", "ences", "ence", "ances", "ance", "aux", "ales", "aire", "eaux", "eux", "ives", "ifs", "siez", "ons", "ent", "ant", "ait", "és", "ée", "es", "s", "e", "x"]) {
    if (m.length - suf.length >= 4 && m.endsWith(suf)) return m.slice(0, -suf.length);
  }
  return m;
}
const MOTS_OUTILS = new Set(["le", "la", "les", "un", "une", "des", "du", "de", "d", "l", "et", "ou", "en", "au", "aux", "ce", "cet", "cette", "que", "qui", "quoi", "dont", "pour", "par", "sur", "dans", "avec", "sans", "plus", "moins", "tres", "bien", "est", "sont", "etre", "a", "as", "avez", "avez", "son", "sa", "ses", "leur", "leurs", "nous", "vous", "tu", "te", "ta", "tes", "je", "me", "moi", "on", "se", "il", "elle", "ils", "elles", "y", "ne", "pas", "plusieurs", "aussi", "comme", "quand", "puis", "donc", "car", "mais", "si", "tout", "toute", "tous", "toutes", "chaque", "apres", "avant", "chez", "vers", "depuis", "jusqu", "celui", "celle", "cela", "cettes"]);

export function tokeniser(texte: string): string[] {
  // les élisions françaises (l', d', qu', ...) sont séparées : sinon « l'image »
  // reste collé et le fait ne raccordera jamais la requête (bug réel tracé)
  const t = texte.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe").replace(/\b(?:l|d|n|j|c|s|qu|m|t)'/g, " ");
  return (t.match(/[a-z']{2,}/g) ?? []);
}
export function racinesDe(texte: string): string[] {
  const sortie: string[] = [];
  for (const t of tokeniser(texte)) {
    if (!MOTS_OUTILS.has(t) && t.length >= 3) { const r = racineLegere(t); if (r.length >= 3) sortie.push(r); }
  }
  return [...new Set(sortie)];
}

// ── Extraction de faits (sujet–relation–cible, fragments textuels bruts
//    conservés pour une surface propre) depuis une réponse naturelle
const MOTIFS_RELATION: Array<[RegExp, string]> = [
  [/^(.+?)\s+sert\s+(?:à|a)\s+(.+)$/, "sert-a"],
  [/^(.+?)\s+fonctionne\s+(?:par|grâce|avec|grace|avec)\s+(.+)$/, "fonctionne"],
  [/^(.+?)\s+(?:est|sont)\s+(.+)$/, "est"],
  [/^(.+?)\s+(?:a|ont)\s+(.+)$/, "a"],
  [/^(.+?)\s+(?:vit|vivait|vivaient)\s+(?:dans|sur|au|en)\s+(.+)$/, "vit-dans"],
  [/^(.+?)\s+(?:mange|consomme|chasse)\s+(.+)$/, "mange"],
  [/^(.+?)\s+(?:fabrique|produit|genere|emet)\s+(.+)$/, "produit"],
  [/^(.+?)\s+(?:brille|orbite|tombe|rebondit|retient|protege|resiste|eclaire|guide)\s+(?:autour\s+de\s+|vers\s+|sous\s+)?(.+)$/, "action"],
];

function nettoyerFragment(fragment: string): string {
  // couper les subordonnées et reformulations : garder la phrase nominale
  return fragment.split(/\s(?:car|puis|donc|parce|pour)\s|:\s|,\s/)[0].trim().replace(/[.;:]$/, "").trim();
}

export function extraireFaits(reponse: string, theme: string): Fait[] {
  const faits: Fait[] = [];
  for (const phraseBrute of reponse.split(/[.;:!?]/)) {
    const phrase = phraseBrute.trim();
    if (phrase.length < 12) continue;
    let capture = false;
    for (const [reg, relation] of MOTIFS_RELATION) {
      const m = phrase.match(reg);
      if (m) {
        const sujets = racinesDe(m[1]);
        const sujetTexte = nettoyerFragment(m[1]);
        const cibleTexte = nettoyerFragment(m[2]);
        const cibles = racinesDe(m[2]);
        if (sujets[0] && cibles[0] && sujetTexte && cibleTexte) {
          faits.push({ sujet: sujets[0], relation, cible: cibles[0], sujetTexte, cibleTexte, theme, poids: 1 });
          capture = true;
          break;
        }
      }
    }
    if (!capture) { // cooccurrence de secours : les deux premières racines
      const r = racinesDe(phrase);
      if (r.length >= 2) faits.push({ sujet: r[0], relation: "cooccur", cible: r[1], sujetTexte: r[0], cibleTexte: r[1], theme, poids: 0.4 });
    }
  }
  return faits;
}

// ── CORTEX : vocabulaire + faits + paires, avec persistance
export class Cortex {
  private paires: PaireCorpus[] = [];
  private faits: Fait[] = [];
  private vocabulaire = new Map<string, { racine: string; forme: string; frequence: number }>();
  private adjacence = new Map<string, Fait[]>();
  private persiste: (etat: string) => void;

  constructor(persiste: (etat: string) => void = () => undefined) { this.persiste = persiste; }

  apprendre(entrees: readonly PaireCorpus[], opts: { personnalisees?: boolean } = {}): { pairesAjoutees: number } {
    let ajoutees = 0;
    for (const e of entrees) {
      if (!e?.motif || !e?.reponse) continue;
      this.paires.push({ motif: e.motif, reponse: e.reponse, theme: e.theme });
      ajoutees++;
      for (const t of tokeniser(e.reponse + " " + e.motif)) {
        if (MOTS_OUTILS.has(t) || t.length < 3) continue;
        const r = racineLegere(t);
        const existant = this.vocabulaire.get(r);
        if (existant) { existant.frequence++; }
        else this.vocabulaire.set(r, { racine: r, forme: t, frequence: 1 });
      }
      for (const f of extraireFaits(e.reponse, e.theme ?? "corpus")) {
        const aretes = this.adjacence.get(f.sujet) ?? [];
        // déduplication stricte
        if (!aretes.some((x) => x.relation === f.relation && x.cible === f.cible)) aretes.push(f);
        this.adjacence.set(f.sujet, aretes);
        this.faits.push(f);
      }
    }
    this.persiste(this.exporter());
    return { pairesAjoutees: ajoutees };
  }

  pairesPourConstruction(): PaireCorpus[] { return this.paires; }
  tailleVocabulaire(): number { return this.vocabulaire.size; }

  voisins(racine: string): Fait[] { return this.adjacence.get(racine) ?? []; }

  formeDe(racine: string): string { return this.vocabulaire.get(racine)?.forme ?? racine; }

  exporter(): string {
    return JSON.stringify({ paires: this.paires, faits: this.faits, vocabulaire: [...this.vocabulaire.entries()] });
  }
  importer(etat: string): boolean {
    try {
      const d = JSON.parse(etat) as { paires: PaireCorpus[]; faits: Fait[]; vocabulaire: Array<[string, { racine: string; forme: string; frequence: number }]> };
      // schéma : les faits doivent porter leurs fragments textuels (v3b) ;
      // un état d'un ancien schéma (faits racines seuls) est ignoré proprement
      if (!Array.isArray(d.faits) || d.faits.length === 0 || typeof d.faits[0]?.sujetTexte !== "string") return false;
      this.paires = d.paires; this.faits = d.faits; this.vocabulaire = new Map(d.vocabulaire);
      this.adjacence = new Map();
      for (const f of this.faits) {
        const aretes = this.adjacence.get(f.sujet) ?? [];
        aretes.push(f);
        this.adjacence.set(f.sujet, aretes);
      }
      return true;
    } catch { return false; }
  }
}

// ── TYPE DE QUESTION (comportement committé : les demandes génératives
//    sont refusées par la construction — les organes spécialisés en charge)
export type TypeQuestion = "defini" | "pourquoi" | "comment" | "liste" | "generatif" | "autre";
export function typeDeQuestion(requete: string): TypeQuestion {
  const t = requete.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/^(?:genere|genere-moi|cree|fais|montre[- ]moi|dessine|ecris|construis|produis|imagine|donne[- ]moi|fais[- ]moi)\b/.test(t)) return "generatif";
  if (/qu'?est[- ]ce\s+qu|defini|signifie|explique/.test(t)) return "defini";
  if (/pourquoi|quelle\s+raison|cause/.test(t)) return "pourquoi";
  if (/comment/.test(t)) return "comment";
  if (/liste|quels?\b|quelles?\b|enumere/.test(t)) return "liste";
  return "autre";
}

const REFUS = "Je ne couvre pas ce sujet avec certitude : je préfère refuser honnêtement plutôt qu'inventer.";

// ── CONSTRUCTION VÉRIFIÉE : le cœur de gen3
export function construireReponse(
  requete: string,
  paires: readonly PaireCorpus[],
  cortex?: Cortex,
): { texte: string; justification: string | null; candidats: number; entite: string; construite: boolean; latenceMs: number } {
  const debut = Date.now();
  const type = typeDeQuestion(requete);
  if (type === "generatif") return { texte: REFUS, justification: null, candidats: 0, entite: "", construite: false, latenceMs: Date.now() - debut };

  const racinesRequete = racinesDe(requete);
  if (racinesRequete.length === 0) return { texte: REFUS, justification: null, candidats: 0, entite: "", construite: false, latenceMs: Date.now() - debut };

  // planificateur : l'entité = la racine de la requête la mieux ancrée
  let entite = "";
  let meilleursFaits: Fait[] = [];
  for (const r of racinesRequete) {
    const faits = cortex ? cortex.voisins(r) : pairesVersFaits(paires).get(r) ?? [];
    const nonCooccur = faits.filter((f) => f.relation !== "cooccur");
    if (nonCooccur.length > meilleursFaits.filter((f) => f.relation !== "cooccur").length) { entite = r; meilleursFaits = faits; }
  }
  const couvert = entite !== "" && meilleursFaits.some((f) => f.relation !== "cooccur");
  if (!couvert) return { texte: REFUS, justification: null, candidats: 0, entite: "", construite: false, latenceMs: Date.now() - debut };

  // proposeur : moules à slots sur les fragments bruts (surface propre)
  const faitsUtile = meilleursFaits.filter((f) => f.relation !== "cooccur").slice(0, 4);
  const sujetTexte = maj(faitsUtile[0]?.sujetTexte ?? entite);
  const pronom = /^(une|la|cette)\b/.test(faitsUtile[0]?.sujetTexte ?? "") ? "Elle" : "Il";
  const VERBES: Record<string, string> = { est: "est", "sert-a": "sert à", a: "a", "vit-dans": "vit dans", mange: "mange", produit: "produit", fonctionne: "fonctionne par", action: "" };
  const candidatsPhrase: Array<{ texte: string; faits: Fait[] }> = [];
  for (const fait of faitsUtile) {
    const verbe = VERBES[fait.relation] ?? "";
    if (fait.relation === "action") candidatsPhrase.push({ texte: `${sujetTexte} ${nettoyerFragment(fait.cibleTexte)}.`, faits: [fait] });
    else if (verbe) candidatsPhrase.push({ texte: `${sujetTexte} ${verbe} ${fait.cibleTexte}.`, faits: [fait] });
  }
  // composition multi-faits : phrase 2 au pronom, jamais de doublon du sujet
  const composee: Array<{ texte: string; faits: Fait[] }> = [];
  for (let i = 0; i < candidatsPhrase.length; i++) {
    for (let j = i + 1; j < candidatsPhrase.length; j++) {
      if (candidatsPhrase[i].faits[0].relation === candidatsPhrase[j].faits[0].relation) continue;
      const f2 = candidatsPhrase[j].faits[0];
      const suite = f2.relation === "action"
        ? nettoyerFragment(f2.cibleTexte)
        : `${VERBES[f2.relation]} ${f2.cibleTexte}`;
      composee.push({ texte: `${candidatsPhrase[i].texte} ${pronom} ${suite}.`, faits: [...candidatsPhrase[i].faits, ...candidatsPhrase[j].faits] });
    }
  }
  const tous = [...composee, ...candidatsPhrase];

  // évaluateur d'énergie : dissimilarité lexicale requête↔candidat (plus bas = mieux)
  const racinesRequeteSet = new Set(racinesRequete);
  const evalues = tous.map((c) => {
    const mots = tokeniser(c.texte).map(racineLegere);
    const communs = mots.filter((m) => racinesRequeteSet.has(m)).length;
    const couvertureFaits = c.faits.length / 2;
    const energie = Math.max(0, 1 - communs / Math.max(1, racinesRequeteSet.size)) - couvertureFaits * 0.25;
    return { ...c, energie };
  }).sort((a, b) => a.energie - b.energie);

  // vérificateur de sortie — 3 portes
  const verifie = evalues.find((c) => {
    if (c.texte.length < 12) return false;                        // porte surface
    if (!tokeniser(c.texte).map(racineLegere).includes(entite)) return false; // porte cohérence
    if (/\btodo\b|\bundefined\b|invente/i.test(c.texte)) return false;      // porte méta
    return true;
  });

  if (!verifie) return { texte: REFUS, justification: null, candidats: tous.length, entite, construite: false, latenceMs: Date.now() - debut };
  const justification = `composition par construction : entité « ${entite} », ${verifie.faits.length} fait(s) du graphe (${verifie.faits.map((f) => `${f.sujet}-${f.relation}-${f.cible}`).join(" ; ")}), énergie ${verifie.energie.toFixed(2)}`;
  return { texte: verifie.texte, justification, candidats: tous.length, entite, construite: true, latenceMs: Date.now() - debut };
}

const maj = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const minus = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function pairesVersFaits(paires: readonly PaireCorpus[]): Map<string, Fait[]> {
  const carte = new Map<string, Fait[]>();
  for (const p of paires) for (const f of extraireFaits(p.reponse, p.theme ?? "corpus")) {
    const aretes = carte.get(f.sujet) ?? [];
    aretes.push(f);
    carte.set(f.sujet, aretes);
  }
  return carte;
}

export function composerDepuisConstruction(entree: {
  message: string;
  paires: readonly PaireCorpus[];
}): CompositionConstruction | null {
  if (entree.paires.length === 0) return null;
  const r = construireReponse(entree.message, entree.paires, runtimeGlobal?.cortex);
  if (!r.construite || !r.justification) return null;
  return { texte: r.texte, justification: r.justification, candidats: r.candidats, latenceMs: r.latenceMs, entite: r.entite };
}

// ── RUNTIME singleton avec persistance + corpus de fondation
let runtimeGlobal: { cortex: Cortex } | null = null;
const FICHIER_ETAT = join(process.cwd(), "data", "neural", "cortex-v3.json");

export const CORPUS_GEN3: PaireCorpus[] = [
  { motif: "Qu'est-ce qu'une mitochondrie ?", reponse: "La mitochondrie est l'organite qui produit l'énergie de la cellule." },
  { motif: "Qu'est-ce que l'ADN ?", reponse: "L'ADN est la molécule qui porte l'information génétique des êtres vivants." },
  { motif: "Qu'est-ce qu'un ribosome ?", reponse: "Le ribosome est la fabrique de la cellule : il assemble les protéines." },
  { motif: "Comment fonctionne le cerveau humain ?", reponse: "Le cerveau humain fonctionne par des milliards de neurones qui transmettent des signaux électriques." },
  { motif: "Qu'est-ce qu'un neurone ?", reponse: "Un neurone est une cellule du cerveau qui transmet des signaux électriques." },
  { motif: "Qu'est-ce que la photosynthèse ?", reponse: "La photosynthèse est la façon dont les plantes fabriquent leur énergie avec la lumière du Soleil." },
  { motif: "Qu'est-ce qu'un processeur ?", reponse: "Le processeur est le cerveau d'un ordinateur : il exécute les instructions des programmes." },
  { motif: "Qu'est-ce que le pôle Nord ?", reponse: "Le pôle Nord est la région glacée située au sommet du globe terrestre." },
  { motif: "Qu'est-ce qu'une fusée ?", reponse: "Une fusée est un véhicule qui vole dans l'espace grâce à la poussée de ses moteurs." },
  { motif: "Comment une fusée décolle-t-elle ?", reponse: "Une fusée décolle quand ses moteurs éjectent des gaz brûlants vers le bas : la poussée la soulève vers le ciel." },
  { motif: "Qu'est-ce qu'un phare ?", reponse: "Un phare est une tour élevée sur la côte : sa lanterne éclaire les navires la nuit." },
  { motif: "À quoi sert un phare ?", reponse: "Le phare sert à guider les navires : sa lumière tournante signale la côte et les rochers." },
  { motif: "Qu'est-ce que la Lune ?", reponse: "La Lune est le satellite naturel de la Terre : elle orbite autour de nous en environ vingt-sept jours." },
  { motif: "Qu'est-ce que le Soleil ?", reponse: "Le Soleil est l'étoile centrale du système solaire : il éclaire et chauffe la Terre." },
  { motif: "Qu'est-ce qu'une étoile ?", reponse: "Une étoile est une boule de gaz très chaude qui brille dans le ciel la nuit." },
  { motif: "Qu'est-ce que la neige ?", reponse: "La neige est de l'eau gelée qui tombe en petits cristaux blancs quand il fait très froid." },
  { motif: "Pourquoi l'ours polaire vit-il dans la neige ?", reponse: "L'ours polaire vit dans la neige car sa fourrure épaisse le protège du froid du pôle Nord." },
  { motif: "Quelle est la couleur de l'ours polaire ?", reponse: "L'ours polaire est blanc : sa fourrure le confond avec la neige." },
  { motif: "Que mange l'ours polaire ?", reponse: "L'ours polaire mange surtout des phoques qu'il chasse sur la banquise." },
  { motif: "Comment l'ours polaire résiste-t-il au froid ?", reponse: "Sa fourrure épaisse et sa couche de graisse protègent l'ours polaire du froid extrême." },
  { motif: "Qu'est-ce que la gravité ?", reponse: "La gravité est la force qui attire les objets vers le sol : elle fait tomber une balle et retient la Lune." },
  { motif: "Qu'est-ce qu'une balle ?", reponse: "Une balle est un objet rond qui rebondit quand elle tombe sur le sol." },
  { motif: "Que fait une balle quand on la laisse tomber ?", reponse: "La balle tombe sous l'effet de la gravité puis rebondit : chaque rebond est plus bas que le précédent." },
  { motif: "Pourquoi une balle rebondit-elle moins à chaque fois ?", reponse: "À chaque rebond une balle perd de l'énergie : elle monte moins haut parce que le choc dissipe une partie de sa vitesse." },
  { motif: "Qu'est-ce que la mémoire ?", reponse: "La mémoire est la capacité de garder des informations et de les retrouver plus tard." },
  { motif: "Qu'est-ce qu'un télescope ?", reponse: "Un télescope est un instrument qui rapproche les objets lointains : il observe les étoiles et les planètes." },
  { motif: "Qu'est-ce qu'un observatoire ?", reponse: "Un observatoire est un bâtiment muni d'un télescope : on y observe les étoiles la nuit." },
  { motif: "Qu'est-ce que le photoréalisme ?", reponse: "Le photoréalisme est une image si fidèle qu'elle ressemble à une photographie : lumière, matière et détails exacts." },
  { motif: "Comment obtient-on une image photoréaliste ?", reponse: "Pour obtenir une image photoréaliste, il faut une description précise : sujet, lumière, cadrage et objectif." },
  { motif: "Qu'est-ce qu'un plan large ?", reponse: "Un plan large montre toute la scène : il sert à installer le décor au début d'un film." },
  { motif: "Qu'est-ce qu'un gros plan ?", reponse: "Un gros plan montre un détail de près : il sert à montrer une émotion ou une matière." },
  { motif: "Qu'est-ce qu'un mouvement de caméra ?", reponse: "Un mouvement de caméra est un déplacement filmé : travelling avant, panoramique ou grue." },
  { motif: "Qu'est-ce qu'un site web ?", reponse: "Un site web est un ensemble de pages reliées : en-tête, sections, galerie et contact." },
  { motif: "Comment construit-on un site web ?", reponse: "Pour construire un site web, on décrit sa structure : sections, couleurs et textes, puis l'organe assemble les pages." },
  { motif: "Qu'est-ce qu'une page d'accueil ?", reponse: "La page d'accueil est la première page d'un site : elle annonce le sujet et guide le visiteur." },
  { motif: "Pourquoi varier ses créations ?", reponse: "Varier les graines, les cadrages et les palettes rend chaque création originale : deux graines différentes donnent deux œuvres différentes." },
  { motif: "Qu'est-ce qu'une palette de couleurs ?", reponse: "Une palette de couleurs est l'ensemble des teintes choisies pour une création : elle donne son ambiance." },
  { motif: "Qu'est-ce qu'une partition ?", reponse: "Une partition est un écrit musical : elle donne les notes, le tempo et les durées à jouer." },
  { motif: "Qu'est-ce que la musique ?", reponse: "La musique est un art fait de sons organisés : des notes jouées dans le temps forment une mélodie." },
  { motif: "Comment compose-t-on une musique ?", reponse: "Pour composer une musique, on choisit une gamme, un tempo et des notes : l'ensemble s'écrit dans une partition." },
];

export function getNeuralRuntime(): { cortex: Cortex } {
  if (runtimeGlobal) return runtimeGlobal;
  const cortex = new Cortex((etat) => {
    try { mkdirSync(join(process.cwd(), "data", "neural"), { recursive: true }); writeFileSync(FICHIER_ETAT, etat); } catch { /* sandbox lecture seule : l'état vit en mémoire */ }
  });
  if (existsSync(FICHIER_ETAT)) {
    try { cortex.importer(readFileSync(FICHIER_ETAT, "utf8")); } catch { /* état corrompu : fondation seule */ }
  }
  cortex.apprendre(CORPUS_GEN3);
  runtimeGlobal = { cortex };
  return runtimeGlobal;
}
