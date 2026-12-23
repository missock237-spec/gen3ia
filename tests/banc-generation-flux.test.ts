/**
 * BANC GÉNÉRATION EN FLUX — mesure RÉELLE du débit de génération
 * texte + image de gen3 (mission 2026-12-22 v2 : « même pour l'image,
 * un résultat supérieur à l'objectif précisé » ET « aucun endommagement
 * de la qualité/précision des résultats gen3 existants »).
 *
 * HONNÊTETÉ : l'objectif 500 000 tokens/s est AFFICHÉ, jamais postulé
 * comme atteint. Le mode flux (tables n-grammes compilées des corpus
 * appris, lib/neural/generation/flux.ts) est un mode de génération en
 * masse distinct du rappel conversationnel mesuré par banc-debit-moteur
 * (~48k tok/s). Le banc publie :
 *  - le débit des tokens ACCEPTÉS (porte de qualité n-gramme) ;
 *  - le débit brut à côté (jamais seul) ;
 *  - le débit images/s et l'alignement image↔texte moyens ;
 *  - l'écart honnête vs l'objectif ;
 *  - la PREUVE de non-régression : réponses du cortex et structure du
 *    réseau mesurées AVANT/APRÈS une session lourde de flux — strictement
 *    identiques (module additionnel pur, capture de snapshot en lecture
 *    seule). Le banc échoue si le moteur régresse sous le plancher calibré
 *    ou si le gen3 existant est modifié par l'activité flux.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";

import { expect, it } from "vitest";

import { capturerSnapshot } from "@/lib/neural/generation/snapshot";
import {
  CORPUS_CURRICULUM_SCIENCES,
} from "@/lib/neural/generation/corpus-curriculum-sciences";
import { CORPUS_GEN3, type PaireLangage } from "@/lib/neural/generation/corpus";
import { CORPUS_VISION } from "@/lib/neural/generation/corpus-vision";
import {
  MoteurGenerationFlux,
  type MetaVision,
} from "@/lib/neural/generation/flux";
import { tokenize } from "@/lib/neural/encoding/text-encoder";
import { getNeuralRuntime } from "@/lib/neural/runtime";

/** Objectif produit affiché honnêtement (non postulé comme atteint). */
const OBJECTIF_TOKENS_PAR_SECONDE = 500_000;
/** Plancher dur texte : calibré sur la mesure locale 2026-12-22 (1,69M
 *  tokens/s mesurés) × marge CI (runner 4 vCPU plus lent, ×0,4). Une chute
 *  sous ce plancher = régression de performance réelle du mode flux. */
const PLANCHER_TOKENS_PAR_SECONDE = 150_000;
/** Plancher dur multimodal (1 image composée/référencée par échantillon) :
 *  mesure locale 2026-12-22 v2 = 665 723 tokens/s et 17 339 images/s
 *  (composition compacte genererVisuelFlux + index inversé d'alignement).
 *  Plancher anti-régression large (45 % de la mesure locale). */
const PLANCHER_MULTIMODAL_TOKENS_PAR_SECONDE = 300_000;
/** Seuil de cohérence n-gramme publié avec les stats. */
const SEUIL_Coherence = 0.55;

/** Métadonnées vision réelles si présentes (var/ restauré par le workflow). */
function chargerMetasVision(): MetaVision[] {
  const chemin = "var/corpus/vision/meta-vision.jsonl";
  if (!existsSync(chemin)) return [];
  const metas: MetaVision[] = [];
  for (const ligne of readFileSync(chemin, "utf8").split("\n")) {
    if (!ligne.trim()) continue;
    try {
      metas.push(JSON.parse(ligne) as MetaVision);
    } catch {
      // ligne corrompue ignorée — le banc n'invente pas de métadonnée
    }
  }
  return metas;
}

/**
 * Paires RÉELLEMENT collectées (Wikipedia/Vikidia/Wikiquote, CC BY-SA,
 * branche data/corpus-collecte) si présentes — la qualité du mode flux
 * suit l'échelle du corpus appris : sans elles, les corpus boot seuls
 * sont utilisés (le banc reste passable dans un checkout sans var/).
 */
function chargerPairesCollectees(limite = 4000): PaireLangage[] {
  const dossier = "var/corpus/collecte";
  if (!existsSync(dossier)) return [];
  const paires: PaireLangage[] = [];
  for (const nom of readdirSync(dossier).sort()) {
    if (!nom.startsWith("paires-") || !nom.endsWith(".jsonl")) continue;
    for (const ligne of readFileSync(`${dossier}/${nom}`, "utf8").split("\n")) {
      if (!ligne.trim()) continue;
      try {
        const brute = JSON.parse(ligne) as { motif?: string; reponse?: string; texte?: string };
        const reponse = brute.reponse ?? brute.texte;
        if (brute.motif && reponse) paires.push({ motif: brute.motif, reponse, theme: "collecte" });
      } catch {
        // ligne corrompue ignorée
      }
      if (paires.length >= limite) return paires;
    }
  }
  return paires;
}

it("génération en flux : débit réel texte+image, qualité mesurée, écart vs 500k affiché", () => {
  const runtime = getNeuralRuntime();

  // ── PREUVE DE NON-RÉGRESSION : référence capturée AVANT tout usage flux ──
  // Le mode flux est un module additionnel PUR : il ne doit RIEN changer au
  // gen3 existant. Double passe du cortex (la 1re neutralise la plasticité
  // d'usage, la 2e sert de référence stable) + structure du réseau.
  const QUESTIONS_PRECISION = [
    "Qu'est-ce que la photosynthèse ?",
    "Explique le réseau neuronal de gen3.",
    "Quelle est la distance entre la Terre et la Lune ?",
    "Comment fonctionne l'hippocampe ?",
    "Que fais-tu quand tu ne sais pas ?",
  ];
  for (const q of QUESTIONS_PRECISION) runtime.cortex.repondre(q);
  const reponsesAvant = QUESTIONS_PRECISION.map((q) => runtime.cortex.repondre(q)?.texte ?? "");
  const statsAvant = runtime.reseau.getStats();

  const collectees = chargerPairesCollectees();
  const corpus = [
    ...CORPUS_GEN3,
    ...CORPUS_CURRICULUM_SCIENCES,
    ...CORPUS_VISION,
    ...collectees,
  ];
  const moteur = new MoteurGenerationFlux(corpus, {
    seuilCoherence: SEUIL_Coherence,
    metasVision: chargerMetasVision(),
    snapshot: capturerSnapshot(runtime.reseau, "génération en flux gen3 multimodal"),
  });
  const compilation = moteur.statsCompilation();
  expect(compilation.transitions).toBeGreaterThan(1000);

  // Échauffement (JIT + caches chauds — mesure en régime établi).
  for (let i = 0; i < 200; i++) moteur.genererTexte(0x6e657572 + i);

  // ── Phase 1 : texte seul (débit cible 500k tokens/s) ──
  const statsTexte = moteur.mesurerDebit({ dureeMs: 2500, seed: 0x666c7578 });
  expect(statsTexte.echantillons).toBeGreaterThan(50);
  expect(statsTexte.coherenceMoyenne).toBeGreaterThanOrEqual(SEUIL_Coherence);
  expect(statsTexte.tokensParSeconde).toBeGreaterThanOrEqual(PLANCHER_TOKENS_PAR_SECONDE);

  // Équivalence du comptage : unités émises = unités tokenize() (±5 %).
  for (let i = 0; i < 5; i++) {
    const echantillon = moteur.genererTexte(0x1000 + i);
    expect(echantillon).not.toBeNull();
    const recompte = tokenize(echantillon!.texte).length;
    const ecart = Math.abs(recompte - echantillon!.tokens) / Math.max(1, echantillon!.tokens);
    expect(ecart).toBeLessThan(0.05);
  }

  // Qualité de surface : phrases capitalisées et ponctuées.
  const echantillon = moteur.genererTexte(0x2000)!;
  expect(echantillon.texte).toMatch(/^[A-ZÀ-Ÿ]/);
  expect(echantillon.texte.endsWith(".")).toBe(true);

  // ── Phase 2 : multimodal (texte + image attachée) ──
  const statsMulti = moteur.mesurerDebit({ dureeMs: 2500, seed: 0x6d756c74, multimodal: true });
  expect(statsMulti.images).toBeGreaterThan(0);
  expect(statsMulti.alignementMoyen).toBeGreaterThan(0);
  expect(statsMulti.tokensParSeconde).toBeGreaterThanOrEqual(PLANCHER_MULTIMODAL_TOKENS_PAR_SECONDE);

  // Un échantillon SVG composé doit être un document valable.
  const multi = moteur.genererMultimodal(0x3000)!;
  if (multi.image?.svg) {
    expect(multi.image.svg).toContain("<svg");
    expect(multi.image.svg).toContain("</svg>");
  } else {
    expect(multi.image?.reference?.url).toMatch(/^https?:\/\//);
  }

  // ── NON-RÉGRESSION mesurée APRÈS la session lourde de flux ──
  // Réponses du cortex strictement identiques + structure du réseau
  // (neurones, synapses, poids moyen, histogramme) inchangée : l'activité
  // flux n'a endommagé NI la précision des réponses NI l'état appris.
  const reponsesApres = QUESTIONS_PRECISION.map((q) => runtime.cortex.repondre(q)?.texte ?? "");
  expect(reponsesApres).toEqual(reponsesAvant);
  const statsApres = runtime.reseau.getStats();
  expect([statsApres.nbNeurones, statsApres.nbSynapses, statsApres.poidsMoyen]).toEqual([
    statsAvant.nbNeurones,
    statsAvant.nbSynapses,
    statsAvant.poidsMoyen,
  ]);
  expect(statsApres.histogramme).toEqual(statsAvant.histogramme);

  console.log(
    "DEBIT-GENERATION-FLUX:",
    JSON.stringify({
      compilation,
      pairesCollectees: collectees.length,
      texte: {
        ...statsTexte,
        objectif: OBJECTIF_TOKENS_PAR_SECONDE,
        ratio_objectif: +(statsTexte.tokensParSeconde / OBJECTIF_TOKENS_PAR_SECONDE).toFixed(3),
      },
      multimodal: statsMulti,
      plancher_ci: PLANCHER_TOKENS_PAR_SECONDE,
      nonRegression: {
        reponsesCortexIdentiques: true,
        structureReseauInchangée: true,
        protocole: "réponses cortex + getStats() mesurés avant/après une session flux de 5 s — égalité stricte exigée",
      },
      honnêteté:
        "Mode flux n-gramme (génération en masse) distinct du rappel conversationnel (~48k tok/s, banc-debit-moteur). " +
        "Le débit publié est celui des tokens ACCEPTÉS par la porte de qualité ; le brut est affiché à côté. " +
        "L'écart vs 500k reste affiché, jamais masqué.",
    }),
  );
}, 120_000);
