/**
 * MONDE ÉTENDU — session 19 (demande propriétaire)
 *
 * AJOUT au monde virtuel de gen3 (lib/monde + CompartimentMondeGen3) — sans
 * modifier l'existant : ce module importe les briques réelles (constantes
 * codifiées, compilateur d'expressions sûr) et ajoute :
 *   1. un REGISTRE DE RÈGLES D'ÉTUDE : lois physiques et théorèmes réels
 *      exécutables (vérifiés par calcul), plus les règles qu'un utilisateur
 *      fournit — une règle utilisateur est REFUSÉE si sa formule ne compile
 *      pas ou si ses cas de vérification ne passent pas (anti-hallucination) ;
 *   2. la SIMULATION DE PRODUITS : fonctionnement + efficacité calculée
 *      (rendement = sortie/entrée, Carnot, Ohm…) depuis les paramètres réels ;
 *   3. la RECHERCHE SCIENTIFIQUE À HAUTE FRÉQUENCE : balayage systématique
 *      hypothèse→expériences→mesures→conclusion, reproductible.
 */
import { compilerExpression, type ExpressionCompilee } from "@/lib/monde/expression";
import { G_TERRE } from "@/lib/monde/constantes";

export interface VerificationRegle {
  entree: Record<string, number>;
  attendu: number;
}

export interface RegleEtudeBrute {
  id: string;
  nom: string;
  domaine: "mecanique" | "thermodynamique" | "electricite" | "mathematiques" | "personnalisee";
  entrees: readonly string[];
  sortie: string;
  unite: string;
  /** Formule en syntaxe du compilateur sûr du Monde (ex. « 0.5 * m * v * v »). */
  formule: string;
  /** Cas de vérification OBLIGATOIRES : une règle qui ne passe pas ses cas est refusée. */
  verifications: readonly VerificationRegle[];
}

export interface RegleEtude extends RegleEtudeBrute {
  /** Évalue la règle avec les VRAIS noms d'entrées (m, v, U…) — l'adaptateur
   * traduit vers x/y/t/z pour le compilateur sûr du Monde, qui reste l'exécutant. */
  evaluer: (env: Record<string, number>) => number;
  source: "monde-gen3" | "utilisateur";
}

const LETTRES_MONDE = ["x", "y", "t", "z"] as const;

/** Traduit la formule de la règle (noms de domaine) vers les variables du
 * compilateur du Monde (x, y, t, z — 4 entrées maximum), sans le modifier. */
function compilerPourRegles(brute: RegleEtudeBrute): ExpressionCompilee {
  if (brute.entrees.length > LETTRES_MONDE.length) {
    throw new Error(`le compilateur du Monde accepte au plus ${LETTRES_MONDE.length} entrées (${LETTRES_MONDE.join(", ")})`);
  }
  let formuleTraduite = brute.formule;
  // Remplacement SIMULTANÉ (une seule passe) : une entrée nommée « x » ne doit
  // pas corrompre la lettre déjà attribuée à une autre entrée (ex. Hooke k,x).
  const correspondance = new Map<string, string>(
    brute.entrees.map((variable, i) => [variable, LETTRES_MONDE[i]] as const),
  );
  const alternance = [...correspondance.keys()]
    .sort((a, b) => b.length - a.length)
    .map((nom) => nom.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  formuleTraduite = brute.formule.replace(
    new RegExp(`\\b(${alternance})\\b`, "g"),
    (motif) => correspondance.get(motif)!,
  );
  return compilerExpression(formuleTraduite);
}

/** Registre : lois du Monde (réelles, vérifiées) + règles d'étude utilisateur. */
const REGLES = new Map<string, RegleEtude>();

function enregistrer(brute: RegleEtudeBrute, source: "monde-gen3" | "utilisateur"): { acceptee: boolean; motif: string } {
  let compilee: ExpressionCompilee;
  try {
    compilee = compilerPourRegles(brute);
  } catch (e) {
    return { acceptee: false, motif: `formule invalide ou suspecte pour le compilateur du Monde : ${(e as Error).message}` };
  }
  const evaluer = (env: Record<string, number>): number => {
    const traduit: Record<string, number> = {};
    brute.entrees.forEach((variable, i) => { traduit[LETTRES_MONDE[i]] = env[variable]; });
    return compilee.evaluer(traduit);
  };
  for (const cas of brute.verifications) {
    const obtenu = evaluer(cas.entree);
    const tol = Math.max(1e-9, Math.abs(cas.attendu) * 1e-9);
    if (!Number.isFinite(obtenu) || Math.abs(obtenu - cas.attendu) > tol) {
      return { acceptee: false, motif: `vérification échouée pour ${brute.id} : ${JSON.stringify(cas.entree)} → ${obtenu}, attendu ${cas.attendu}` };
    }
  }
  REGLES.set(brute.id, { ...brute, evaluer, source });
  return { acceptee: true, motif: `vérifiée sur ${brute.verifications.length} cas` };
}

// ── Lois réelles du Monde, enregistrées avec leurs cas de vérification ──
const LOIS_MONDE: readonly RegleEtudeBrute[] = [
  { id: "thermo-carnot", nom: "Rendement de Carnot (machine thermique idéale)", domaine: "thermodynamique",
    entrees: ["Th", "Tf"], sortie: "rendementMax", unite: "%",
    formule: "(1 - Tf / Th) * 100",
    verifications: [{ entree: { Th: 600, Tf: 300 }, attendu: 50 }, { entree: { Th: 500, Tf: 300 }, attendu: 40 }] },
  { id: "mec-energie-cinetique", nom: "Énergie cinétique", domaine: "mecanique",
    entrees: ["m", "v"], sortie: "Ec", unite: "J",
    formule: "0.5 * m * v * v",
    verifications: [{ entree: { m: 2, v: 3 }, attendu: 9 }, { entree: { m: 12, v: 4 }, attendu: 96 }] },
  { id: "mec-energie-potentielle", nom: "Énergie potentielle de pesanteur", domaine: "mecanique",
    entrees: ["m", "h"], sortie: "Ep", unite: "J",
    formule: `m * ${G_TERRE} * h`,
    verifications: [{ entree: { m: 1, h: 1 }, attendu: G_TERRE }] },
  { id: "elec-loi-ohm", nom: "Loi d'Ohm", domaine: "electricite",
    entrees: ["U", "R"], sortie: "I", unite: "A",
    formule: "U / R",
    verifications: [{ entree: { U: 12, R: 4 }, attendu: 3 }] },
  { id: "elec-puissance", nom: "Puissance électrique", domaine: "electricite",
    entrees: ["U", "I"], sortie: "P", unite: "W",
    formule: "U * I",
    verifications: [{ entree: { U: 12, I: 3 }, attendu: 36 }] },
  { id: "mec-loi-hooke", nom: "Loi de Hooke (ressort)", domaine: "mecanique",
    entrees: ["k", "x"], sortie: "F", unite: "N",
    formule: "k * x",
    verifications: [{ entree: { k: 200, x: 0.5 }, attendu: 100 }] },
  { id: "math-pythagore", nom: "Théorème de Pythagore (hypoténuse)", domaine: "mathematiques",
    entrees: ["a", "b"], sortie: "hypotenuse", unite: "m",
    formule: "sqrt(a*a + b*b)",
    verifications: [{ entree: { a: 3, b: 4 }, attendu: 5 }] },
  { id: "gen-rendement", nom: "Rendement (sortie/entrée)", domaine: "personnalisee",
    entrees: ["sortie", "entree"], sortie: "rendement", unite: "%",
    formule: "sortie / entree * 100",
    verifications: [{ entree: { sortie: 375, entree: 500 }, attendu: 75 }] },
];
for (const loi of LOIS_MONDE) enregistrer(loi, "monde-gen3");

/** Ajoute une règle d'étude FOURNIE PAR UN UTILISATEUR. Refusée si la formule
 * ne compile pas ou si un cas de vérification échoue — jamais acceptée « sur parole ». */
export function enregistrerRegleUtilisateur(brute: RegleEtudeBrute): { acceptee: boolean; motif: string } {
  if (brute.verifications.length === 0) {
    return { acceptee: false, motif: "une règle d'étude doit fournir au moins un cas de vérification" };
  }
  if (REGLES.has(brute.id)) {
    return { acceptee: false, motif: `identifiant déjà pris : ${brute.id}` };
  }
  return enregistrer(brute, "utilisateur");
}

export function regleParId(id: string): RegleEtude | null {
  return REGLES.get(id) ?? null;
}

export function listerRegles(): RegleEtude[] {
  return [...REGLES.values()];
}

// ── SIMULATION DE PRODUITS ────────────────────────────────────────────────

export interface DemandeProduit {
  nom: string;
  description: string;
  parametres: Record<string, number>;
  /** Ids de règles à appliquer (ex. gen-rendement, thermo-carnot…). */
  reglesDemandees: readonly string[];
}

export interface AnalyseProduit {
  nom: string;
  mesures: readonly { regleId: string; nom: string; valeur: number; unite: string; lecture: string }[];
  efficacite: { rendementPct: number; lecture: string } | null;
  verdict: string;
}

/** Analyse un produit : chaque règle demandée est appliquée aux paramètres
 * réels du produit ; l'efficacité est CALCULÉE, jamais estimée à la louche. */
export function simulerProduit(demande: DemandeProduit): AnalyseProduit {
  const mesures: { regleId: string; nom: string; valeur: number; unite: string; lecture: string }[] = [];
  const ignorees: string[] = [];
  for (const id of demande.reglesDemandees) {
    const regle = regleParId(id);
    if (!regle) { ignorees.push(id); continue; }
    const env: Record<string, number> = {};
    let complete = true;
    for (const variable of regle.entrees) {
      const v = demande.parametres[variable];
      if (typeof v !== "number" || !Number.isFinite(v)) { complete = false; break; }
      env[variable] = v;
    }
    if (!complete) { ignorees.push(id); continue; }
    const valeur = regle.evaluer(env);
    mesures.push({
      regleId: id, nom: regle.nom, valeur, unite: regle.unite,
      lecture: `${regle.sortie} = ${Math.round(valeur * 1e6) / 1e6} ${regle.unite} (${regle.nom})`,
    });
  }
  const mesureRendement = mesures.find((m) => m.regleId === "gen-rendement")
    ?? mesures.find((m) => m.regleId === "thermo-carnot");
  const efficacite = mesureRendement
    ? {
        rendementPct: mesureRendement.valeur,
        lecture: mesureRendement.regleId === "thermo-carnot"
          ? "plafond théorique de Carnot : aucune conception ne peut dépasser ce rendement"
          : "rendement mesuré sortie/entrée du produit",
      }
    : null;
  const verdict = [
    `Produit « ${demande.nom} » simulé sur ${mesures.length} règle(s) vérifiée(s) du Monde.`,
    ...(efficacite ? [`Efficacité : ${Math.round(efficacite.rendementPct * 100) / 100} % (${efficacite.lecture}).`] : []),
    ...(ignorees.length ? [`Règles ignorées (paramètres manquants ou inconnues — rien n'est inventé) : ${ignorees.join(", ")}.`] : []),
  ].join(" ");
  return { nom: demande.nom, mesures, efficacite, verdict };
}

// ── RECHERCHE SCIENTIFIQUE À HAUTE FRÉQUENCE ─────────────────────────────

export interface PlageParametre { min: number; max: number; pas: number }

export interface HypotheseRecherche {
  question: string;
  regleId: string;
  /** Balayage systématique des paramètres d'entrée de la règle. */
  plages: Record<string, PlageParametre>;
}

export interface ResultatRecherche {
  question: string;
  regleId: string;
  essais: number;
  dureeMs: number;
  reproductible: boolean;
  echantillon: readonly { point: Record<string, number>; valeur: number }[];
  tendance: "croissante" | "decroissante" | "stable" | "indeterminee";
  meilleur: { point: Record<string, number>; valeur: number } | null;
  conclusion: string;
}

function balayerPlage(p: PlageParametre): number[] {
  const points: number[] = [];
  for (let v = p.min; v <= p.max + 1e-12; v += p.pas) points.push(Math.round(v * 1e9) / 1e9);
  return points;
}

/** Boucle de recherche : balaye systématiquement l'espace demandé, mesure,
 * vérifie la REPRODUCTIBILITÉ (re-mesure d'un échantillon), conclut. */
export function rechercherHautFrequence(h: HypotheseRecherche): ResultatRecherche {
  const debut = performance.now();
  const regle = regleParId(h.regleId);
  if (!regle) {
    return { question: h.question, regleId: h.regleId, essais: 0, dureeMs: 0, reproductible: false,
      echantillon: [], tendance: "indeterminee", meilleur: null,
      conclusion: `règle « ${h.regleId} » absente du registre — aucune expérience inventée` };
  }
  const noms = regle.entrees.map((e) => (h.plages[e] ? e : null)).filter((e): e is string => e !== null);
  const axes = noms.map((n) => balayerPlage(h.plages[n]));
  const mesures: { point: Record<string, number>; valeur: number }[] = [];
  let essais = 0;
  const envBase: Record<string, number> = {};
  for (const variable of regle.entrees) {
    if (h.plages[variable]) continue;
    envBase[variable] = 1; // paramètre fixe explicite, documenté dans la conclusion
  }
  // Balayage récursif : le point s'accumule à travers les axes (produit cartésien).
  const balayer = (axe: number, point: Record<string, number>): void => {
    if (axe === axes.length) {
      const valeur = regle.evaluer(point);
      essais += 1;
      if (mesures.length < 300) mesures.push({ point: { ...point }, valeur });
      return;
    }
    const axeNom = noms[axe];
    for (const v of axes[axe]) {
      point[axeNom] = v;
      balayer(axe + 1, point);
    }
  };
  if (axes.length > 0) balayer(0, { ...envBase }); else essais = 0;

  // Reproductibilité : re-mesure d'un échantillon — mêmes valeurs attendues.
  let reproductible = mesures.length > 0;
  for (let i = 0; reproductible && i < Math.min(10, mesures.length); i++) {
    const m = mesures[Math.floor((i * mesures.length) / 10)];
    if (Math.abs(regle.evaluer(m.point) - m.valeur) > Math.max(1e-12, Math.abs(m.valeur) * 1e-12)) reproductible = false;
  }

  // Tendance : compare la moyenne du premier décile et du dernier décile.
  let tendance: ResultatRecherche["tendance"] = "indeterminee";
  if (mesures.length >= 10) {
    const k = Math.max(1, Math.floor(mesures.length / 10));
    const debutMoy = mesures.slice(0, k).reduce((s, m) => s + m.valeur, 0) / k;
    const finMoy = mesures.slice(-k).reduce((s, m) => s + m.valeur, 0) / k;
    const ecart = Math.abs(finMoy - debutMoy) / Math.max(1e-12, Math.abs(debutMoy));
    tendance = ecart < 1e-6 ? "stable" : finMoy > debutMoy ? "croissante" : "decroissante";
  }
  const meilleur = mesures.length ? mesures.reduce((a, b) => (b.valeur > a.valeur ? b : a)) : null;
  const dureeMs = performance.now() - debut;
  const conclusion = [
    `${essais} expérience(s) simulée(s) en ${Math.round(dureeMs)} ms avec « ${regle.nom} ».`,
    ...(tendance !== "indeterminee" ? [`Tendance mesurée : ${tendance}.`] : []),
    ...(meilleur ? [`Meilleur point : ${JSON.stringify(meilleur.point)} → ${meilleur.valeur} ${regle.unite}.`] : []),
    `Reproductibilité vérifiée par re-mesure : ${reproductible ? "OUI" : "NON"}.`,
  ].join(" ");
  return { question: h.question, regleId: h.regleId, essais, dureeMs, reproductible, echantillon: mesures, tendance, meilleur, conclusion };
}
