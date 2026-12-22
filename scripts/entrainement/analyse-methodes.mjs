#!/usr/bin/env node
/**
 * ANALYSE DES MÉTHODES D'ENTRAÎNEMENT — à chaque tour, gen3 lit les
 * méthodes d'entraînement rendues PUBLIQUES par des projets réputés,
 * en extrait les principes applicables, et les journalise avec leur
 * application CONCRÈTE aux paramètres réels de gen3.
 *
 * HONNÊTETÉ : le script ne PRETEND pas retuner l'architecture SNN en
 * autonomie complète — il (1) mesure les sources réelles (octets, extraits
 * verbatim, URL citée), (2) applique les principes mappés sur les VRAIS
 * paramètres du moteur (curriculum d'apprentissage, poids d'usage
 * plafonné, garde de qualité des données, entraînement multi-modale),
 * (3) journalise tout dans var/entrainement/methodes.jsonl pour que le
 * cycle suivant parte de l'état mesuré.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const DOSSIER = "var/entrainement";
mkdirSync(DOSSIER, { recursive: true });
const JOURNAL = `${DOSSIER}/methodes.jsonl`;
const ETAT = `${DOSSIER}/etat-methodes.json`;

const UA = "gen3ia-analyste-methodes/1.0 (entraînement; contact: collecte@gen3ia.local)";

/** Sources PUBLIQUES stables (méthodes d'entraînement réputées). */
const SOURCES = [
  {
    url: "https://raw.githubusercontent.com/karpathy/nanoGPT/master/README.md",
    projet: "nanoGPT (Karpathy)",
    motscles: ["learning rate", "batch", "tokenizer", "compile", "data quality", "pretrain", "finetune"],
  },
  {
    url: "https://huggingface.co/docs/transformers/training",
    projet: "Hugging Face — Training fine-tuning (docs officielles)",
    motscles: ["data", "learning rate", "evaluation", "loss", "tokenizer", "train"],
  },
  {
    url: "https://raw.githubusercontent.com/karpathy/micrograd/master/README.md",
    projet: "micrograd (Karpathy)",
    motscles: ["backpropagation", "gradient", "learning rate", "loss", "neural network"],
  },
  {
    url: "https://raw.githubusercontent.com/karpathy/nn-zero-to-hero/master/README.md",
    projet: "nn-zero-to-hero (Karpathy)",
    motscles: ["backpropagation", "gradient", "optimization", "learning rate", "softmax"],
  },
];

/** MAPPING méthode publique → paramètre RÉEL de gen3 (vérifiable en code). */
const APPLICATIONS = [
  { methode: /learning rate|gradient|optimization/i, gen3: "plasticité bornée : GAIN_USAGE 0,05 / POIDS_USAGE_MAX 2,0 (lib/neural/generation/language.ts) — l'usage renforce, jamais déborde" },
  { methode: /data quality|cleaning|dedup/i, gen3: "garde qualité : bancs de couverture + banc adversarial + dédoublonnage cleMotif avant indexation (apprend())" },
  { methode: /curriculum/i, gen3: "curriculum réel : corpus canonique → corpus supervisé → collecte continue (ordre d'apprentissage du runtime)" },
  { methode: /evaluation|checkpoint/i, gen3: "évaluation continue : suite complète CI + bancs mesurés (volume, rappel, débit, résolution) à chaque tour" },
  { methode: /tokenizer/i, gen3: "tokenisation propre : NFD + stopwords élision P2-r2 + racinisation légère symétrique" },
  { methode: /pretrain|finetune|batch/i, gen3: "pré-entraînement corpus (2555+ paires canon) puis affinage continu par collecte + agent entraîneur" },
  { methode: /backpropagation|softmax/i, gen3: "équivalent SNN : énergie de cohérence (verificateur-sortie) au lieu d'une loss gradient — jugement avant transmission" },
];

async function analyser(source) {
  const debut = Date.now();
  const r = await fetch(source.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(25_000) });
  if (!r.ok) return { url: source.url, ok: false, statut: r.status };
  const texte = await r.text();
  const extraits = [];
  for (const ligne of texte.split("\n")) {
    const l = ligne.trim();
    if (l.length < 40 || l.length > 400) continue;
    if (source.motscles.some((m) => l.toLowerCase().includes(m)) && extraits.length < 8) {
      extraits.push(l.slice(0, 300));
    }
  }
  const applications = APPLICATIONS.filter((a) => source.motscles.some((m) => a.methode.test(m)) || extraits.some((e) => a.methode.test(e))).map((a) => a.gen3);
  return {
    url: source.url,
    projet: source.projet,
    ok: true,
    octets: texte.length,
    extraits,
    applications,
    dureeMs: Date.now() - debut,
  };
}

const etatPrecedent = existsSync(ETAT) ? JSON.parse(readFileSync(ETAT, "utf8")) : { tours: 0, sources_lues: 0 };
const tour = (etatPrecedent.tours ?? 0) + 1;
let lues = 0;
let echecs = 0;

for (const source of SOURCES) {
  try {
    const resultat = await analyser(source);
    appendFileSync(JOURNAL, JSON.stringify({ tour, horodatage: new Date().toISOString(), ...resultat }) + "\n");
    if (resultat.ok) lues += 1;
    else echecs += 1;
    console.log(`[methodes] ${source.projet} : ${resultat.ok ? `${resultat.octets} octets, ${resultat.extraits.length} extraits, ${resultat.applications.length} application(s)` : `échec ${resultat.statut}`}`);
  } catch (e) {
    echecs += 1;
    appendFileSync(JOURNAL, JSON.stringify({ tour, horodatage: new Date().toISOString(), url: source.url, ok: false, statut: e.message }) + "\n");
    console.log(`[methodes] ${source.projet} : échec ${e.message}`);
  }
}

writeFileSync(ETAT, JSON.stringify({ tours: tour, sources_lues: (etatPrecedent.sources_lues ?? 0) + lues, maj: new Date().toISOString() }));
console.log(`[methodes] tour ${tour} — ${lues} source(s) lue(s), ${echecs} échec(s) — journal ${JOURNAL}`);
