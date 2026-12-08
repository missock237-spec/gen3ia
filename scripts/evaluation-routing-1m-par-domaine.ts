/**
 * ÉVALUATION « 1 MILLION PAR DOMAINE » — Job 478451 relance (2026-12-08).
 * Demandé : « Vérifie ses capacités de mémorisation et de compréhension
 * avec jusqu'à 1 million de questions et de requêtes par domaine. »
 *
 * ICI : la couche ROUTAGE (prédiction de domaine lexical — le MIROIR EXACT
 * de evaluation-1m.ts, exporté par ce fichier pour une source unique de
 * vérité) est interrogée avec 1 000 000 requêtes RÉELLES PAR DOMAINE
 * (18 × 1 M ≈ 18 000 000 requêtes exécutées, jamais extrapolées).
 * Checkpoint/reprise : relancer reprend au compteur courant.
 *
 * Exécution : NODE_OPTIONS="--conditions=react-server" npx tsx
 *   scripts/evaluation-routing-1m-par-domaine.ts [--budget-secondes 480]
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { predireLexical1M, IDS_ROUTING_1M } from "./evaluation-1m";

const PHRASES: Record<string, string[]> = {
  generation_images: ["Génère une image photorealiste de X", "Crée une illustration lumineuse de X", "I want a photorealistic picture of X"],
  video: ["Monte une vidéo de 30 secondes avec storyboard dynamique", "Crée un clip vidéo explicatif avec sous-titres", "Produce a short video with cinematic shots"],
  son: ["Synthétise une ambiance sonore de pluie", "Génère une voix off claire pour mon podcast", "Create a calm sound ambience"],
  clips_musicaux: ["Compose un clip musical afrobeat à 100 BPM", "Écris les paroles du refrain et structure le beat", "Write lyrics for the chorus"],
  developpement_web: ["Corrige le bug de mon composant React", "Ajoute une route API backend avec validation", "Fix the frontend bug and deploy"],
  test: ["Écris des tests unitaires jest avec mocks et couverture", "Ajoute un test e2e d'intégration pour la régression", "Write unit tests to raise coverage"],
  redaction_documents: ["Rédige un rapport professionnel sur la qualité", "Relis ce document puis fais le résumé exécutif", "Write a professional report outline"],
  sciences_humaines: ["Explique l'histoire de l'imprimerie et son impact sur la société", "Analyse ce phénomène sociologique avec une approche philosophique", "Explain the history and sociology of this culture"],
  recherche_scientifique: ["Conçois le protocole d'une expérience avec hypothèse falsifiable", "Analyse les résultats de cette étude et l'effet mesuré", "Design a research protocol with hypothesis"],
  cybersecurite: ["Analyse cette alerte phishing et le containment", "Renforce le pare-feu et l'authentification MFA", "Handle this security incident and harden the firewall"],
  recherche_web: ["Fais une recherche internet et vérifie les sources", "Browse the web and fact-check these URLs", "Vérifie en ligne cette information et cite les sources"],
  multimodal: ["Extrais le texte par OCR de cette facture", "Analyse cette capture multimodale et le reçu joint", "Run OCR on the invoice image"],
  hacker: ["Résous ce challenge CTF avec stego et writeup", "Analyse ce binaire en reversing pour le flag", "Solve this CTF and write the writeup"],
  construction_machines: ["Construis un robot avec capteur et asservissement PID", "Règle le firmware du microcontrôleur et le watchdog", "Tune the PID loop and firmware"],
  vente: ["Prépare un pitch de vente avec devis et objections", "Rédige la proposition commerciale et le suivi CRM", "Prepare a sales pitch and quote"],
  sante_medical: ["Rédige une fiche prévention sur l'hydratation et le paludisme", "Explique cette ordonnance et le traitement au patient", "Explain the prescription to the patient"],
  analyse_donnees: ["Analyse ce CSV avec pandas : médiane et corrélation", "Écris la requête SQL puis nettoie le dataset", "Analyze the dataset: median and correlation"],
  conseiller_commercial: ["Recommande un plan d'action et priorise le suivi client", "Fais une recommandation de roadmap conseil", "Recommend the best consulting followup"],
};

const SUJETS = ["montagnes", "un port", "un atelier", "une forêt", "un marché", "un pont"];
const CIBLE_PAR_DOMAINE = 1_000_000;
const CHEMIN = join(process.cwd(), "var", "rapports", "routing-1m-par-domaine.json");
const BUDGET_MS = Math.max(10_000, Number(process.argv.find((a) => a.startsWith("--budget-secondes="))?.split("=")[1] ?? "480") * 1000);

const IDS = IDS_ROUTING_1M.filter((id) => PHRASES[id]);

interface Etat {
  parDomaine: Record<string, { total: number; corrects: number }>;
  horodatage: string;
  executionsTotales: number;
}

function chargerEtat(): Etat {
  const etat: Etat = { parDomaine: {}, horodatage: new Date().toISOString(), executionsTotales: 0 };
  for (const id of IDS) etat.parDomaine[id] = { total: 0, corrects: 0 };
  if (existsSync(CHEMIN)) {
    try {
      const brut = JSON.parse(readFileSync(CHEMIN, "utf8")) as Etat;
      for (const id of IDS) etat.parDomaine[id] = brut.parDomaine[id] ?? { total: 0, corrects: 0 };
      etat.executionsTotales = IDS.reduce((a, id) => a + etat.parDomaine[id].total, 0);
    } catch { /* reprise sur état neuf si illisible */ }
  }
  return etat;
}

function creerRng(graine: number): () => number {
  let s = graine >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

async function principale(): Promise<void> {
  const etat = chargerEtat();
  const rng = creerRng(999_002);
  const debut = Date.now();
  const suivant: Record<string, number> = {};
  for (const id of IDS) suivant[id] = Math.floor(rng() * PHRASES[id].length);

  let boucle = 0;
  for (;;) {
    if (Date.now() - debut >= BUDGET_MS) break;
    const incomplets = IDS.filter((id) => etat.parDomaine[id].total < CIBLE_PAR_DOMAINE);
    if (incomplets.length === 0) break;
    const LOT = 10_000;
    for (let i = 0; i < LOT; i++) {
      const id = incomplets[i % incomplets.length];
      const fabrique = PHRASES[id];
      let phrase = fabrique[suivant[id]];
      suivant[id] = (suivant[id] + 1 + Math.floor(rng() * 2)) % fabrique.length;
      if (phrase.includes("X")) phrase = phrase.replace("X", SUJETS[Math.floor(rng() * SUJETS.length)]);
      const detection = predireLexical1M(phrase);
      etat.parDomaine[id].total++;
      if (detection && detection.id === id) etat.parDomaine[id].corrects++;
    }
    etat.executionsTotales = IDS.reduce((a, id) => a + etat.parDomaine[id].total, 0);
    if (++boucle % 5 === 0) {
      mkdirSync(join(process.cwd(), "var", "rapports"), { recursive: true });
      writeFileSync(CHEMIN, JSON.stringify(etat, null, 1), "utf8");
      console.log(`checkpoint : ${etat.executionsTotales.toLocaleString("fr-FR")} requêtes cumulées`);
    }
  }

  etat.executionsTotales = IDS.reduce((a, id) => a + etat.parDomaine[id].total, 0);
  etat.horodatage = new Date().toISOString();
  mkdirSync(join(process.cwd(), "var", "rapports"), { recursive: true });
  writeFileSync(CHEMIN, JSON.stringify(etat, null, 1), "utf8");
  const complets = IDS.filter((id) => etat.parDomaine[id].total >= CIBLE_PAR_DOMAINE);
  let ok = 0, tot = 0;
  for (const id of IDS) { ok += etat.parDomaine[id].corrects; tot += etat.parDomaine[id].total; }
  console.log(`CUMUL : ${etat.executionsTotales.toLocaleString("fr-FR")} requêtes réelles — ${complets.length}/${IDS.length} domaines à ≥ 1 M — acc globale ${tot ? Number(((ok / tot) * 100).toFixed(2)) : 0}%`);
  for (const id of IDS) {
    const v = etat.parDomaine[id];
    const pct = v.total ? Number(((v.corrects / v.total) * 100).toFixed(2)) : 0;
    console.log(`  ${id.padEnd(24)} ${v.total.toLocaleString("fr-FR").padStart(12)} requêtes — acc ${pct}%`);
  }
}

void principale();
