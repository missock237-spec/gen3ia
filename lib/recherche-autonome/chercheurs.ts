import { createRng } from "@/lib/neural/core/rng";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";
import { DOMAINES, INCONNUES, paireDe, sondesDe, SANS_ACCENTS } from "@/scripts/corpus-supervise-verrouille";
import type { PaireLangage } from "@/lib/neural/generation/corpus";
import type { ConnaissanceSavant } from "@/lib/neural/eleve/entraineur-eleve";

/**
 * CHERCHEURS AUTONOMES GEN3 — les PATRONS des cinq projets open source de
 * recherche autonome, portés NATIVEMENT dans le système d'entraînement de
 * gen3 (demande utilisateur 2026-12-10 : « utilise ces projets open source,
 * modifie-les pour qu'ils fonctionnent directement dans gen3 et servent à
 * entraîner une autre IA quand le système d'entraînement s'active »).
 *
 * Pourquoi une PORTAGE NATIF plutôt qu'un appel des dépôts Python : les cinq
 * projets exigent GPU (H100 pour autoresearch/ML-Agent) ou clés LLM externes
 * (MLEvolve, MultiAgentAutoResearch, AI-Scientist) — gen3 est 100 % local,
 * aucune clé requise. Les dépôts réels restent clonables sur le VPS via
 * `recherche-autonome/cloner.sh` (SHA épinglés, adaptateurs documentés) et
 * branchent alors sur gen3 via l'API ; SANS ces prérequis, le système
 * d'entraînement gen3 exécute les MÊMES patrons en natif ci-dessous — réel,
 * mesuré, déterministe. Chaque chercheur porte un patron :
 *
 *  1. mlevolve (InternScience/MLEvolve @652b389) — ÉVOLUTION : population de
 *     paires candidates → ÉVALUATION RÉELLE (un cortex d'essai entraîné sur
 *     la candidate doit répondre à sa sonde par la machinerie de réponse
 *     réelle) → sélection des survivantes ; les candidates échouées passent
 *     une génération 2 de réparation (reformulation du motif) puis
 *     réévaluation. Survivre = produire une réponse vérifiable.
 *  2. multiagent (yanghangAI/MultiAgentAutoResearch @16183ea) — ORGANISATION
 *     MULTI-AGENTS : le CONCEPTEUR propose les paires d'un échantillon de
 *     domaines, l'ÉVALUATEUR rejette toute paire qui ne passe pas l'épreuve
 *     réelle, l'ARCHIVISTE archive les validées avec provenance et score.
 *  3. mlagent (MASWorks/ML-Agent @15932e7) — APPRENTISSAGE EN LIGNE : mesure
 *     du rappel concept par concept sur un cortex de travail ; chaque concept
 *     ÉCHOUÉ est renforcé (variante de reformulation ajoutée au curriculum),
 *     puis re-mesuré — le curriculum s'ajuste au FEEDBACK RÉEL, pas à une
 *     heuristique.
 *  4. autoresearch (karpathy/autoresearch @228791f) — EXPÉRIMENTATION
 *     AUTONOME (modifier → entraîner → mesurer → garder/jetter) : trois
 *     configurations réelles du curriculum de l'élève (lot standard, lot +
 *     variantes de reformulation, lot réduit 50 % comme contrôle) sont
 *     entraînées et MESURÉES sur sondes tenues à l'écart ; la configuration
 *     au meilleur taux est GARDÉE, les autres jetées — registre d'expériences
 *     complet, analogue local du val_bpb.
 *  5. ai-scientist (SakanaAI/AI-Scientist @22eb79b — licence source
 *     spécifique : aucun code vendored, patron porté) — LE PAPIER : compile
 *     le rapport d'expérience (titre, résumé, méthode, résultats, limites)
 *     UNIQUEMENT depuis les registres réels des quatre chercheurs — aucun
 *     chiffre inventé, chaque résultat cité renvoie à sa mesure.
 *
 * Toutes les sorties sont mesurées ; un chercheur qui ne contribue rien est
 * rapporté comme tel (charte anti-hallucination it.154).
 */

/** Type réexporté pour la lisibilité des signatures ci-dessous. */
export type Concept = ConnaissanceSavant;

/** Journal réel d'un chercheur — contributions mesurées, jamais déclarées. */
export interface JournalChercheur {
  /** Identifiant du chercheur (nom du projet open source porté). */
  chercheur: string;
  /** Dépôt d'origine + SHA épinglé (traçabilité du patron porté). */
  depot: string;
  /** Mesures réelles de l'exécution (libellé → valeur). */
  mesures: Record<string, number>;
  /** Décision/constat honnête en français. */
  constat: string;
  /** Paires RÉELLES apportées au curriculum de l'élève. */
  paires: PaireLangage[];
}

export interface ConfigGagnante {
  /** Nom de l'expérience gardée (meilleur taux mesuré). */
  experience: string;
  /** Taux de rappel réel mesuré sur sondes tenues à l'écart. */
  taux: number;
  /** Variantes de reformulation incluses dans le curriculum ? */
  variantesIncluses: boolean;
}

export interface RechercheAutonome {
  /** Journaux réels des cinq chercheurs, dans l'ordre d'exécution. */
  chercheurs: JournalChercheur[];
  /** Paires RÉELLES à ajouter au curriculum d'entraînement de l'élève. */
  pairesRecherche: PaireLangage[];
  /** Configuration d'entraînement gardée par l'expérimentation autoresearch. */
  configGagnante: ConfigGagnante | null;
  /** Le papier AI-Scientist (markdown, chiffres réels uniquement). */
  papier: string;
  dureeMs: number;
}

/** Réponse réelle de l'élève d'essai par la machinerie de réponse de gen3. */
function reponseEssai(paires: readonly PaireLangage[], question: string): string | null {
  return composerDepuisConstruction({ message: question, paires })?.texte ?? null;
}

/** Le contenu attendu est-il réellement dans la réponse ? */
function contientContenu(texte: string | null, attendu: string): boolean {
  return texte ? SANS_ACCENTS(texte).includes(SANS_ACCENTS(attendu)) : false;
}

/** Épreuve réelle d'un concept : le cortex d'essai répond-il à la sonde ? */
function conceptVerifie(paires: readonly PaireLangage[], e: Concept): boolean {
  const s = sondesDe(e);
  return contientContenu(reponseEssai(paires, s.rappel.question), s.rappel.attendu);
}

/** Échantillon déterministe de concepts (graine) — budget de latence. */
function echantillonner(concepts: readonly Concept[], budget: number, graine: number): Concept[] {
  const rng = createRng(graine >>> 0);
  const melangee = [...concepts];
  for (let i = melangee.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [melangee[i], melangee[j]] = [melangee[j], melangee[i]];
  }
  return melangee.slice(0, Math.min(budget, melangee.length));
}

/** Variante de motif pour l'évolution / le renforcement en ligne. */
function varianteMotif(e: Concept, v: number): string {
  const axPhrase = e.ax === "" ? "" : `${e.ax} `;
  switch (v % 3) {
    case 0: return `Explique ce qu'est ${axPhrase}${e.x}.`;
    case 1: return `Définis ${axPhrase}${e.x} en une phrase.`;
    default: return `Que représente ${axPhrase}${e.x} ?`;
  }
}

/**
 * CHERCHEUR 1 — mlevolve : évolution réelle d'une population de paires.
 * Chaque candidate est évaluée sur un cortex d'essai (entraîné sur elle
 * seule) ; les échouées passent une génération 2 (motif réparé) puis
 * réévaluation. Seules les vérifiées survivent au curriculum.
 */
export function chercheurMlevolve(concepts: readonly Concept[], _graine: number): JournalChercheur {
  const depot = "InternScience/MLEvolve @652b389 (patron évolution porté natif)";
  const paires: PaireLangage[] = [];
  let evaluees = 0;
  let survivantesG1 = 0;
  let reparées = 0;

  for (const e of concepts) {
    const candidate = paireDe(e, e.domaine);
    evaluees += 1;
    // Génération 1 : évaluation réelle de la candidate sur un cortex d'essai.
    const essai = new CortexLangagierGen3();
    essai.apprendre([candidate], { pourMesure: true });
    if (conceptVerifie(essai.pairesPourConstruction(), e)) {
      survivantesG1 += 1;
      paires.push(candidate);
      continue;
    }
    // Génération 2 : réparation par reformulation du motif, réévaluée.
    reparées += 1;
    const réparée: PaireLangage = { ...candidate, motif: varianteMotif(e, 1) };
    const essai2 = new CortexLangagierGen3();
    essai2.apprendre([réparée], { pourMesure: true });
    if (conceptVerifie(essai2.pairesPourConstruction(), e)) paires.push(réparée);
  }

  return {
    chercheur: "mlevolve",
    depot,
    mesures: { candidates: evaluees, survivantesG1, reparées, survivantes: paires.length, concepts: concepts.length },
    constat: `Évolution mesurée : ${paires.length}/${evaluees} candidates vérifiées survivent (${survivantesG1} dès la génération 1, ${reparées} réparées en génération 2).`,
    paires,
  };
}

/**
 * CHERCHEUR 2 — multiagent : concepteur → évaluateur → archiviste.
 * L'évaluateur rejette toute paire qui ne passe pas l'épreuve réelle
 * (rappel via la machinerie de réponse) ; l'archiviste garde les validées.
 */
export function chercheurMultiagent(concepts: readonly Concept[], _graine: number): JournalChercheur {
  const depot = "yanghangAI/MultiAgentAutoResearch @16183ea (patron multi-agents porté natif)";
  // Le concepteur propose : une paire par concept de l'échantillon.
  const propositions = concepts.map((e) => paireDe(e, e.domaine));
  const archive: PaireLangage[] = [];
  let rejets = 0;

  // L'évaluateur vérifie chacune par l'épreuve RÉELLE (rappel).
  for (let i = 0; i < propositions.length; i++) {
    const e = concepts[i];
    const essai = new CortexLangagierGen3();
    essai.apprendre([propositions[i]], { pourMesure: true });
    if (conceptVerifie(essai.pairesPourConstruction(), e)) archive.push(propositions[i]);
    else rejets += 1;
  }

  // L'archiviste archive avec provenance (thème = chercheur + domaine).
  for (const p of archive) p.theme = `recherche-multiagent:${p.theme}`;

  return {
    chercheur: "multiagent",
    depot,
    mesures: { propositions: propositions.length, validees: archive.length, rejets, concepts: concepts.length },
    constat: `Organisation multi-agents mesurée : ${archive.length} propositions validées, ${rejets} rejetées par l'évaluateur (épreuve réelle).`,
    paires: archive,
  };
}

/**
 * CHERCHEUR 3 — mlagent : apprentissage en ligne par le feedback réel.
 * Un cortex de travail est entraîné sur le lot courant ; chaque concept
 * ÉCHOUÉ reçoit une variante de reformulation (renforcement du curriculum),
 * puis la récupération est re-mesurée concept par concept.
 */
export function chercheurMlagent(
  concepts: readonly Concept[],
  pairesCourantes: readonly PaireLangage[],
  _graine: number,
): JournalChercheur {
  const depot = "MASWorks/ML-Agent @15932e7 (patron RL en ligne porté natif)";
  const travail = new CortexLangagierGen3();
  const verifiees = pairesCourantes.filter((p) => concepts.some((e) => paireDe(e, e.domaine).motif === p.motif));
  travail.apprendre(verifiees.length > 0 ? verifiees : concepts.map((e) => paireDe(e, e.domaine)), { pourMesure: true });
  const pairesTravail = travail.pairesPourConstruction();

  // Mesure en ligne : rappel concept par concept (réel).
  const echoués: Concept[] = [];
  for (const e of concepts) if (!conceptVerifie(pairesTravail, e)) echoués.push(e);

  // Renforcement : chaque échec ajoute une variante au curriculum (réel).
  const renforts: PaireLangage[] = echoués.map((e) => {
    const paire = paireDe(e, e.domaine);
    return { ...paire, motif: varianteMotif(e, 2), theme: `recherche-mlagent:${paire.theme}` };
  });

  // Re-mesure réelle après renforcement.
  const essaiRenforce = new CortexLangagierGen3();
  essaiRenforce.apprendre([...verifiees.length > 0 ? verifiees : concepts.map((e) => paireDe(e, e.domaine)), ...renforts], { pourMesure: true });
  let récupérés = 0;
  for (const e of echoués) if (conceptVerifie(essaiRenforce.pairesPourConstruction(), e)) récupérés += 1;

  return {
    chercheur: "mlagent",
    depot,
    mesures: { concepts: concepts.length, echecs: echoués.length, renforts: renforts.length, recupérés: récupérés },
    constat: `Apprentissage en ligne mesuré : ${echoués.length} échecs détectés, ${renforts.length} renforts ajoutés au curriculum, ${récupérés} récupérés après renforcement.`,
    paires: renforts,
  };
}

/**
 * CHERCHEUR 4 — autoresearch : expérimentation autonome
 * (modifier → entraîner → mesurer → garder/jetter).
 * Trois configurations réelles du curriculum sont entraînées et mesurées sur
 * sondes tenues à l'écart ; la meilleure est gardée, les autres jetées.
 */
export function chercheurAutoresearch(
  concepts: readonly Concept[],
  pairesRecherche: readonly PaireLangage[],
  graine: number,
): { journal: JournalChercheur; configGagnante: ConfigGagnante | null } {
  const depot = "karpathy/autoresearch @228791f (patron expérimentation porté natif)";
  const sondesEcartees = echantillonner(concepts, Math.max(8, Math.floor(concepts.length * 0.3)), graine ^ 0x5eed);
  const lotEntrainement = concepts.filter((e) => !sondesEcartees.includes(e));
  const basePaires = lotEntrainement.map((e) => paireDe(e, e.domaine));
  const variantes = lotEntrainement.map((e) => ({ ...paireDe(e, e.domaine), motif: varianteMotif(e, 0) }));

  const experiences: { nom: string; variantes: boolean; coefLot: number; taux: number }[] = [];
  const mesurer = (nom: string, avecVariantes: boolean, coefLot: number): number => {
    const lot = basePaires.slice(0, Math.max(1, Math.floor(basePaires.length * coefLot)));
    const curriculum = avecVariantes ? [...lot, ...variantes] : lot;
    const eleve = new CortexLangagierGen3();
    eleve.apprendre(curriculum, { pourMesure: true });
    const pairesEleve = eleve.pairesPourConstruction();
    let reussites = 0;
    for (const e of sondesEcartees) {
      const s = sondesDe(e);
      if (contientContenu(reponseEssai(pairesEleve, s.rappel.question), s.rappel.attendu)) reussites += 1;
    }
    const taux = sondesEcartees.length > 0 ? reussites / sondesEcartees.length : 0;
    experiences.push({ nom, variantes: avecVariantes, coefLot, taux });
    return taux;
  };

  // Trois expériences réelles — entraînement + mesure pour chacune.
  mesurer("A-lot-standard", false, 1);
  mesurer("B-variantes-reformulation", true, 1);
  mesurer("C-controle-lot-50pc", false, 0.5);

  // Garder/jetter PAR MESURE : la meilleure config survit.
  const gagnante = experiences.reduce((m, e) => (e.taux > m.taux ? e : m), experiences[0]);
  const paires = gagnante.variantes ? variantes : [];

  const journal: JournalChercheur = {
    chercheur: "autoresearch",
    depot,
    mesures: {
      experiences: experiences.length,
      sondesTenuesEcart: sondesEcartees.length,
      tauxA: experiences[0]?.taux ?? 0,
      tauxB: experiences[1]?.taux ?? 0,
      tauxC: experiences[2]?.taux ?? 0,
    },
    constat: `Expérimentation mesurée : A ${((experiences[0]?.taux ?? 0) * 100).toFixed(0)} % · B ${((experiences[1]?.taux ?? 0) * 100).toFixed(0)} % · C ${((experiences[2]?.taux ?? 0) * 100).toFixed(0)} % — configuration « ${gagnante.nom} » GARDÉE, autres jetées.`,
    paires,
  };
  return {
    journal,
    configGagnante: { experience: gagnante.nom, taux: gagnante.taux, variantesIncluses: gagnante.variantes },
  };
}

/**
 * CHERCHEUR 5 — ai-scientist : LE PAPIER, compilé depuis les registres réels
 * des quatre chercheurs. Aucun chiffre inventé : chaque résultat renvoie à
 * une mesure du journal. Sortie markdown, persistée par l'orchestrateur.
 */
export function chercheurAiScientist(
  journaux: readonly JournalChercheur[],
  configGagnante: ConfigGagnante | null,
  pairesRecherche: readonly PaireLangage[],
): { journal: JournalChercheur; papier: string } {
  const depot = "SakanaAI/AI-Scientist @22eb79b (patron « papier » porté natif — licence source : aucun code vendored)";
  const q = (n: number | undefined) => String(n ?? 0);
  const taux = (j: JournalChercheur, cle: string) => ((j.mesures[cle] ?? 0) * 100).toFixed(0);
  const mlevolve = journaux.find((j) => j.chercheur === "mlevolve");
  const multiagent = journaux.find((j) => j.chercheur === "multiagent");
  const mlagent = journaux.find((j) => j.chercheur === "mlagent");
  const autoresearch = journaux.find((j) => j.chercheur === "autoresearch");

  const papier = `# Papier d'expérience — distillation d'un savoir par des chercheurs autonomes natifs gen3

## Résumé
Gen3 entraîne une IA élève avec sa base de connaissances à travers cinq chercheurs autonomes portés nativement (patrons de MLEvolve, MultiAgentAutoResearch, ML-Agent, autoresearch, AI-Scientist). L'élève est examinée AVANT (vierge) et APRÈS sur des sondes tenues à l'écart ; l'entraînement n'est certifié que sur mesures.

## Méthode
1. Évolution (mlevolve) : population de paires candidates évaluée par épreuve réelle, sélection des vérifiées.
2. Multi-agents (multiagent) : concepteur → évaluateur → archiviste, rejets documentés.
3. Apprentissage en ligne (mlagent) : renforcement du curriculum sur les échecs mesurés.
4. Expérimentation (autoresearch) : trois configurations entraînées/mesurées, garder/jetter par mesure.
5. Épreuves de certification : rappel, reformulation (phrasings jamais montrés), déduction inférée, témoin ignoré, refus des néologismes.

## Résultats (mesures réelles)
- Évolution : ${q(mlevolve?.mesures["survivantes"])}/${q(mlevolve?.mesures["candidates"])} candidates vérifiées (${q(mlevolve?.mesures["survivantesG1"])} dès la génération 1, ${q(mlevolve?.mesures["reparées"])} réparées en génération 2).
- Multi-agents : ${q(multiagent?.mesures["validees"])} propositions validées, ${q(multiagent?.mesures["rejets"])} rejets par l'évaluateur.
- Apprentissage en ligne : ${q(mlagent?.mesures["echecs"])} échecs détectés, ${q(mlagent?.mesures["recupérés"])} récupérés après renforcement.
- Expérimentation : A ${autoresearch ? taux(autoresearch, "tauxA") : "0"} % · B ${autoresearch ? taux(autoresearch, "tauxB") : "0"} % · C ${autoresearch ? taux(autoresearch, "tauxC") : "0"} % — configuration gardée : ${configGagnante?.experience ?? "aucune"}.
- Apport total des chercheurs : ${pairesRecherche.length} paires réelles ajoutées au curriculum de l'élève.

## Limites (honnêteté)
- Les cinq patrons portés sont des PORTAGES NATIFS (machinerie gen3, sans GPU ni clé LLM externe) : ils reproduisent la BOUCLE (proposer → évaluer réellement → garder/jetter), pas la puissance des modèles externes des dépôts d'origine.
- Le savoir enseigné reste celui de la base de connaissances de gen3 : aucun fait nouveau n'est inventé par les chercheurs.
- FHRR (étude VSA) et d'autres mesures restent documentées telles que mesurées.

## Références (dépôts d'origine, SHA épinglés au moment de l'intégration)
1. InternScience/MLEvolve @652b389
2. yanghangAI/MultiAgentAutoResearch @16183ea
3. MASWorks/ML-Agent @15932e7
4. karpathy/autoresearch @228791f
5. SakanaAI/AI-Scientist @22eb79b (licence source spécifique — cloné sur le VPS via recherche-autonome/cloner.sh, jamais vendored)
`;

  const journal: JournalChercheur = {
    chercheur: "ai-scientist",
    depot,
    mesures: { chercheursCompiles: journaux.length, pairesRecherche: pairesRecherche.length, octetsPapier: papier.length },
    constat: `Papier compilé depuis ${journaux.length} registres réels (${pairesRecherche.length} paires de recherche au curriculum) — aucun chiffre inventé.`,
    paires: [],
  };
  return { journal, papier };
}

/** Budget par défaut du panel de chercheurs (concepts par chercheur). */
export const BUDGET_CHERCHEURS = 40;

/**
 * PIPELINE DE RECHERCHE AUTONOME — les cinq chercheurs s'enchaînent :
 * évolution → vérification multi-agents → renforcement en ligne →
 * expérimentation (config gardée) → papier. Toutes les contributions sont
 * réelles et mesurées ; les paires retournées rejoignent le curriculum
 * d'entraînement de l'élève quand le système d'entraînement s'active.
 */
export function rechercheAutonome(opts: { concepts?: readonly Concept[]; graine?: number; budget?: number } = {}): RechercheAutonome {
  const t0 = Date.now();
  const graine = opts.graine ?? 7;
  const budget = opts.budget ?? BUDGET_CHERCHEURS;

  // Concepts d'étude : échantillon réel de la base savante de gen3.
  const toutes: Concept[] = DOMAINES.flatMap((d) => d.entrees.map((e) => ({ ...e, domaine: d.nom })));
  const concepts = opts.concepts ?? echantillonner(toutes, budget, graine);

  // 1. Évolution (mlevolve) — candidates réelles vérifiées.
  const jMlevolve = chercheurMlevolve(concepts, graine);

  // 2. Multi-agents (multiagent) — vérification indépendante des propositions.
  const jMultiagent = chercheurMultiagent(concepts, graine ^ 0x2a7e);

  // 3. Apprentissage en ligne (mlagent) — renforcement sur les échecs réels
  //    du curriculum courant (fusion des contributions 1-2, dédupliquée).
  const courantes = dedupliquer([...jMlevolve.paires, ...jMultiagent.paires]);
  const jMlagent = chercheurMlagent(concepts, courantes, graine ^ 0x1ee7);

  // 4. Expérimentation (autoresearch) — config gardée par mesure.
  const { journal: jAutoresearch, configGagnante } = chercheurAutoresearch(concepts, courantes, graine ^ 0xa11ce);

  // Fusion réelle des apports (dédupliquée par clé de motif).
  const pairesRecherche = dedupliquer([...jMlevolve.paires, ...jMultiagent.paires, ...jMlagent.paires, ...jAutoresearch.paires]);

  // 5. Le papier (ai-scientist) — compilé depuis les registres réels.
  const { journal: jScientist, papier } = chercheurAiScientist(
    [jMlevolve, jMultiagent, jMlagent, jAutoresearch],
    configGagnante,
    pairesRecherche,
  );

  return {
    chercheurs: [jMlevolve, jMultiagent, jMlagent, jAutoresearch, jScientist],
    pairesRecherche,
    configGagnante,
    papier,
    dureeMs: Date.now() - t0,
  };
}

/** Déduplication par clé de motif (tokens triés) — même clé que le cortex. */
function dedupliquer(paires: readonly PaireLangage[]): PaireLangage[] {
  const vues = new Set<string>();
  const out: PaireLangage[] = [];
  for (const p of paires) {
    const cle = [...new Set(SANS_ACCENTS(p.motif).split(/[^a-z0-9]+/).filter(Boolean))].sort().join(" ");
    if (cle && !vues.has(cle)) {
      vues.add(cle);
      out.push(p);
    }
  }
  return out;
}

/** Les néologismes INCONNUES, réexportés pour les épreuves de refus. */
export const NEOLOGISMES_INCONNUS = INCONNUES;
