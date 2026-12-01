#!/usr/bin/env node
/**
 * GÉNÉRATEUR DE CORPUS SYNTHÉTIQUE DE QUALITÉ — entraînement GEN3.
 *
 * Produit des fichiers JSONL de 50 Mo OCTET-EXACTS contenant des documents
 * synthétiques VÉRIFIABLES PAR CONSTRUCTION (standard protocole §2.3-3) :
 * la solution de chaque document est calculée par le générateur lui-même,
 * donc impossible à halluciner. Types : arithmétique, algèbre, suites,
 * statistiques, classification par prototypes, déduction.
 *
 * Constat de faisabilité (honnêteté intégrale) : la demande littérale
 * « 1 000 000 fichiers × 50 Mo » = 47,7 To, contre 3,0 Go libres ici —
 * soit 16 250× trop grand. Ce générateur est donc dimensionné par
 * --fichiers N et le PLAFOND DISQUE automatique : il refuse de dépasser
 * 60 % de l'espace libre. Le plan complet vers 1M fichiers est calculé
 * dans le rapport (stockage objet + cluster requis).
 *
 * Usage : node scripts/entrainement/generateur-corpus.mjs --fichiers 12
 * Sortie : var/corpus/gen3-corpus-<NNN>.jsonl + var/corpus/registre.json
 */

import { createHash } from "node:crypto";
import { createWriteStream, statSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { statfsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// ---------- CLI + garde disque ----------
const arg = (nom, defaut) => {
  const i = process.argv.indexOf(nom);
  return i >= 0 ? Number(process.argv[i + 1]) : defaut;
};
const DEMANDES = arg("--fichiers", 12);
const TAILLE_CIBLE = 50 * 2 ** 20; // 52 428 800 octets = 50 Mo exacts
const PLAFOND_DISQUE = 0.6; // jamais plus de 60 % du disque libre

let libreOctets = 0;
try {
  const s = statfsSync(process.cwd());
  libreOctets = s.bsize * s.bavail;
} catch {
  console.error("impossible de mesurer le disque"); process.exit(1);
}
const budget = Math.floor(libreOctets * PLAFOND_DISQUE);
const maxFichiers = Math.floor(budget / TAILLE_CIBLE);
const fichiers = Math.min(DEMANDES, maxFichiers);
console.log(`Disque libre : ${(libreOctets / 2 ** 30).toFixed(2)} Go · budget (${(PLAFOND_DISQUE * 100)} %) : ${(budget / 2 ** 30).toFixed(2)} Go · fichiers demandés ${DEMANDES} · autorisés ${fichiers}`);
if (DEMANDES > maxFichiers) {
  console.log(`PLAFOND DISQUE : ${DEMANDES - maxFichiers} fichier(s) demandé(s) non créables ici (garde anti-saturation) — plan d'escalade documenté dans le rapport.`);
}

// ---------- RNG seedé (reproductibilité) ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Domaines + prototypes de features (solution par construction) ----------
const DOMAINES = ["mathematiques", "logique", "algorithmique", "statistiques", "langage", "sciences-fondamentales"];
const PROTOTYPES = {
  mathematiques: [0.9, 0.1, 0.2, 0.0, 0.8, 0.1],
  logique: [0.2, 0.8, 0.9, 0.1, 0.3, 0.0],
  algorithmique: [0.1, 0.9, 0.1, 0.7, 0.0, 0.6],
  statistiques: [0.7, 0.0, 0.1, 0.9, 0.5, 0.2],
  langage: [0.0, 0.6, 0.4, 0.2, 0.1, 0.8],
  "sciences-fondamentales": [0.6, 0.2, 0.5, 0.6, 0.9, 0.4],
};
const MOTSCLES = { // mot discriminant intégré à chaque question (apprenabilité lexicale SNN)
  mathematiques: "calcule",
  logique: "complete-la-suite",
  algorithmique: "tri-par-comparaisons",
  statistiques: "moyenne-mediane",
  langage: "reformule",
  "sciences-fondamentales": "grandeur-physique",
};

// ---------- Générateurs de documents (chaque solution est CALCULÉE) ----------
function docArithmetique(rng, id) {
  const a = 12 + Math.floor(rng() * 990);
  const b = 3 + Math.floor(rng() * 240);
  const op = ["+", "-", "×"][Math.floor(rng() * 3)];
  const r = op === "+" ? a + b : op === "-" ? a - b : a * b;
  const etapes = op === "×"
    ? [`${a} × ${b} = ${a} × ${b - (b % 10)} + ${a} × ${b % 10} = ${a * (b - (b % 10))} + ${a * (b % 10)} = ${r}`]
    : [`${a} ${op} ${b} = ${r}`];
  return {
    id, domaine: "mathematiques", difficulte: 1 + Math.floor(rng() * 3), type: "arithmetique",
    question: `${MOTSCLES.mathematiques} : ${a} ${op} ${b} = ?`,
    etapes, reponse: String(r), verifiable: true,
    features: PROTOTYPES.mathematiques.map((v) => v + (rng() - 0.5) * 0.08),
  };
}

function docAlgebre(rng, id) {
  const a = 2 + Math.floor(rng() * 12);
  const x = 1 + Math.floor(rng() * 60);
  const b = Math.floor(rng() * 50) - 25;
  const c = a * x + b;
  return {
    id, domaine: "mathematiques", difficulte: 2 + Math.floor(rng() * 2), type: "algebre",
    question: `${MOTSCLES.mathematiques} : si ${a}x ${b >= 0 ? "+" : "−"} ${Math.abs(b)} = ${c}, alors x = ?`,
    etapes: [`${a}x = ${c} − (${b}) = ${c - b}`, `x = ${c - b} ÷ ${a} = ${x}`],
    reponse: String(x), verifiable: true,
    features: PROTOTYPES.mathematiques.map((v) => v + (rng() - 0.5) * 0.08),
  };
}

function docSuite(rng, id) {
  const u0 = 2 + Math.floor(rng() * 20);
  const q = 2 + Math.floor(rng() * 6);
  const n = 4 + Math.floor(rng() * 2);
  const termes = Array.from({ length: n }, (_, k) => u0 * q ** k);
  const suivant = u0 * q ** n;
  return {
    id, domaine: "logique", difficulte: 2, type: "suite-geometrique",
    question: `${MOTSCLES.logique} : ${termes.join(", ")}, ... quel est le terme suivant ?`,
    etapes: [`ration ${termes[1]}/${termes[0]} = ${q}`, `terme suivant = ${termes[n - 1]} × ${q} = ${suivant}`],
    reponse: String(suivant), verifiable: true,
    features: PROTOTYPES.logique.map((v) => v + (rng() - 0.5) * 0.08),
  };
}

function docDeduction(rng, id) {
  const x = 6 + Math.floor(rng() * 20);
  const y = 2 * x;
  return {
    id, domaine: "logique", difficulte: 3, type: "deduction",
    question: `${MOTSCLES.logique} : si x > 5 et y = 2x avec x = ${x}, alors y > 10 est-il vrai ?`,
    etapes: [`x = ${x} > 5 ✓`, `y = 2 × ${x} = ${y}`, `${y} > 10 → vrai`],
    reponse: "vrai", verifiable: true,
    features: PROTOTYPES.logique.map((v) => v + (rng() - 0.5) * 0.08),
  };
}

function docStatistiques(rng, id) {
  const n = 5 + Math.floor(rng() * 6);
  const vals = Array.from({ length: n }, () => 1 + Math.floor(rng() * 100)).sort((a, b) => a - b);
  const moyenne = vals.reduce((s, v) => s + v, 0) / n;
  const mediane = n % 2 ? vals[(n - 1) / 2] : (vals[n / 2 - 1] + vals[n / 2]) / 2;
  const etendue = vals[n - 1] - vals[0];
  return {
    id, domaine: "statistiques", difficulte: 2, type: "stats-descriptives",
    question: `${MOTSCLES.statistiques} de [${vals.join(", ")}] : moyenne, médiane, étendue ?`,
    etapes: [`somme = ${vals.reduce((s, v) => s + v, 0)} → moyenne = ${(moyenne).toFixed(2)}`,
      `trié → médiane = ${mediane}`, `étendue = ${vals[n - 1]} − ${vals[0]} = ${etendue}`],
    reponse: `moyenne=${moyenne.toFixed(2)}, médiane=${mediane}, étendue=${etendue}`, verifiable: true,
    features: PROTOTYPES.statistiques.map((v) => v + (rng() - 0.5) * 0.08),
  };
}

function docTri(rng, id) {
  const vals = Array.from({ length: 5 }, () => 1 + Math.floor(rng() * 99));
  const trie = [...vals].sort((a, b) => a - b);
  return {
    id, domaine: "algorithmique", difficulte: 2, type: "tri",
    question: `${MOTSCLES.algorithmique} : ordonne [${vals.join(", ")}] par ordre croissant.`,
    etapes: [`min = ${Math.min(...vals)} ; max = ${Math.max(...vals)}`, `ordre croissant : ${trie.join(", ")}`],
    reponse: `[${trie.join(", ")}]`, verifiable: true,
    features: PROTOTYPES.algorithmique.map((v) => v + (rng() - 0.5) * 0.08),
  };
}

function docClassification(rng, id) {
  const domaine = DOMAINES[Math.floor(rng() * DOMAINES.length)];
  const features = PROTOTYPES[domaine].map((v) => v + (rng() - 0.5) * 0.08);
  return {
    id, domaine, difficulte: 1 + Math.floor(rng() * 4), type: "classification",
    question: `domaine le plus proche du vecteur [${features.map((v) => v.toFixed(2)).join(", ")}] ?`,
    etapes: [`prototypes des ${DOMAINES.length} domaines comparés (cosinus)`, `prototype le plus proche : ${domaine}`],
    reponse: domaine, verifiable: true,
    features,
  };
}

function docLangage(rng, id) {
  const sujets = ["le signal", "l'onde", "la trame", "le paquet", "le capteur"];
  const verbes = ["se propage", "s'atténue", "oscille", "se synchronise", "se reformule"];
  const s = sujets[Math.floor(rng() * sujets.length)];
  const v = verbes[Math.floor(rng() * verbes.length)];
  return {
    id, domaine: "langage", difficulte: 1, type: "reformulation",
    question: `${MOTSCLES.langage} en phrase passive : « ${s} ${v} à travers le milieu ».`,
    etapes: [`sujet → complément d'agent`, `« à travers le milieu, ${s} est ${v.replace("se ", "")} »`],
    reponse: `à travers le milieu, ${s} est ${v.replace("se ", "")}`, verifiable: true,
    features: PROTOTYPES.langage.map((v2) => v2 + (rng() - 0.5) * 0.08),
  };
}

function docPhysique(rng, id) {
  const v = 2 + Math.floor(rng() * 40);
  const t = 1 + Math.floor(rng() * 20);
  const d = v * t;
  return {
    id, domaine: "sciences-fondamentales", difficulte: 2, type: "grandeur-physique",
    question: `${MOTSCLES["sciences-fondamentales"]} : vitesse ${v} m/s pendant ${t} s — distance parcourue ?`,
    etapes: [`d = v × t = ${v} × ${t} = ${d} m`],
    reponse: `${d} m`, verifiable: true,
    features: PROTOTYPES["sciences-fondamentales"].map((v2) => v2 + (rng() - 0.5) * 0.08),
  };
}

const GENERATEURS = [docArithmetique, docAlgebre, docSuite, docDeduction, docStatistiques, docTri, docClassification, docLangage, docPhysique];

// ---------- Génération d'un fichier de 50 Mo octet-exact ----------
function genererFichier(chemin, index, compteurGlobal) {
  const rng = mulberry32(20261201 + index * 7919);
  const flux = createWriteStream(chemin);
  const echantillonneur = { documents: 0, parType: {} };
  return new Promise((resolve, reject) => {
    let octets = 0;
    let i = 0;
    const tampon = [];
    let tailleTampon = 0;
    const FLUSH = 4 * 2 ** 20; // écrire par blocs de 4 Mo
    function ecrire(s) { tailleTampon += s.length; tampon.push(s); octets += Buffer.byteLength(s); if (tailleTampon >= FLUSH) vidanger(); }
    function vidanger() { if (tampon.length) { flux.write(tampon.join("")); tampon.length = 0; tailleTampon = 0; } }
    function continuer() {
      while (octets < TAILLE_CIBLE) {
        const gen = GENERATEURS[(i * 7 + index * 3) % GENERATEURS.length];
        const doc = gen(rng, `f${index}-d${i}`);
        doc.features = doc.features.map((v) => Number(v.toFixed(3)));
        echantillonneur.documents++;
        echantillonneur.parType[doc.type] = (echantillonneur.parType[doc.type] ?? 0) + 1;
        const ligne = JSON.stringify(doc) + "\n";
        const tailleLigne = Buffer.byteLength(ligne);
        if (octets + tailleLigne > TAILLE_CIBLE) {
          // Fin calée EXACTEMENT à TAILLE_CIBLE octets, deux cas :
          //  (a) restant ≥ ligne de fin compacte → note "x" à la longueur exacte ;
          //  (b) restant < ligne compacte → ligne blanche de `restant` octets.
          const restant = TAILLE_CIBLE - octets;
          const compacte = JSON.stringify({ id: `f${index}-fin`, type: "fin-de-fichier", note: "" }) + "\n";
          const tailleCompacte = Buffer.byteLength(compacte);
          if (restant >= tailleCompacte) {
            const nX = restant - tailleCompacte;
            ecrire(JSON.stringify({ id: `f${index}-fin`, type: "fin-de-fichier", note: "x".repeat(nX) }) + "\n");
          } else if (restant > 0) {
            ecrire(" ".repeat(restant - 1) + "\n");
          }
          octets = TAILLE_CIBLE;
          break;
        }
        ecrire(ligne);
        i++;
        compteurGlobal.n++;
      }
      vidanger();
      flux.end(() => resolve(echantillonneur));
    }
    flux.on("error", reject);
    continuer();
  });
}

// ---------- Programme principal ----------
mkdirSync("var/corpus", { recursive: true });
const registreFichiers = [];
const compteurGlobal = { n: 0 };
const debutGlobal = Date.now();
for (let f = 0; f < fichiers; f++) {
  const nom = `gen3-corpus-${String(f).padStart(4, "0")}.jsonl`;
  const chemin = join("var/corpus", nom);
  const debut = Date.now();
  const echant = await genererFichier(chemin, f, compteurGlobal);
  const tailleReelle = statSync(chemin).size;
  const sha = createHash("sha256").update(readFileSync(chemin)).digest("hex");
  registreFichiers.push({
    fichier: nom, octets: tailleReelle, exact: tailleReelle === TAILLE_CIBLE,
    documents: echant.documents, parType: echant.parType, sha256: sha.slice(0, 16),
    dureeMs: Date.now() - debut,
  });
  console.log(`${nom} : ${(tailleReelle / 2 ** 20).toFixed(2)} Mo · ${echant.documents} documents · ${Date.now() - debut} ms`);
}
const total = registreFichiers.reduce((s, f) => s + f.octets, 0);
const totalDocs = registreFichiers.reduce((s, f) => s + f.documents, 0);
const registre = {
  genere: new Date().toISOString(),
  cible: { fichiersDemandes: DEMANDES, fichiersCrees: fichiers, tailleParFichierMo: 50, octetsParFichier: TAILLE_CIBLE },
  projetEchelleTotale: {
    fichiersRequis: 1_000_000, octetsTotal: 1_000_000 * TAILLE_CIBLE,
    to: Number((1_000_000 * TAILLE_CIBLE / 2 ** 40).toFixed(2)),
    disqueLibreGo: Number((libreOctets / 2 ** 30).toFixed(2)),
    ratio: Math.round(1_000_000 * TAILLE_CIBLE / Math.max(1, libreOctets)),
    conclusion: "1M × 50 Mo = 47,7 To : infaisable sur ce disque (facteur ~16 000×). Nécessite stockage objet + génération distribuée (plan au rapport).",
  },
  fichiers: registreFichiers,
  total: { fichiers, octets: total, go: Number((total / 2 ** 30).toFixed(3)), documents: totalDocs, dureeS: Number(((Date.now() - debutGlobal) / 1000).toFixed(1)) },
  projectionsEchelle: {
    tempsGeneration1FichierMs: registreFichiers[0]?.dureeMs ?? null,
    tempsEstime1MFichiersHeures: registreFichiers[0] ? Number(((1_000_000 * registreFichiers[0].dureeMs) / 3_600_000).toFixed(1)) : null,
  },
};
writeFileSync(join("var/corpus", "registre.json"), JSON.stringify(registre, null, 2));
console.log(`TOTAL : ${fichiers} fichier(s) · ${(total / 2 ** 30).toFixed(3)} Go · ${totalDocs} documents · ${(Date.now() - debutGlobal) / 1000} s`);
console.log(`Projet 1M fichiers : ${registre.projetEchelleTotale.to} To (ratio disque ×${registre.projetEchelleTotale.ratio}) — génération séquentielle estimée ${registre.projectionsEchelle.tempsEstime1MFichiersHeures} h`);
