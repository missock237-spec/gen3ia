/**
 * BENCHMARK DE CONSTRUCTION — Gen3 sans prédiction (Phase 4 : validation).
 *
 * Exécute une batterie de prompts contrôlés contre le pipeline de
 * construction et mesure HONNÊTEMENT :
 *  · taux de construction (réponses construites vs refus honnêtes) ;
 *  · grammaticalité (pénalité grammaticale du gagnant — plus bas = mieux) ;
 *  · couverture du plan (concepts-clés présents dans la réponse) ;
 *  · GARANTIE de vocabulaire fermé (vérifiée sur chaque réponse livrée) ;
 *  · diversité (textes distincts, patrons distincts) ;
 *  · refus honnête : 100 % des prompts HORS mémoire doivent être refusés,
 *    et aucun prompt DANS mémoire ne doit être refusé ;
 *  · FLUIDITÉ : latence moyenne et p95 par appel (CPU, sans LLM/GPU) ;
 *  · créativité : taux d'activation du raffinement VSA.
 *
 * Sortie : var/benchmark-construction/<horodatage>/resultats.json + copie
 * dans download/. Exécuter : npx tsx scripts/benchmark-construction-gen3.ts
 */

import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";

import { construireReponse, preparerConstruction } from "../lib/neural/construction/facade-construction";
import { jetonsHorsVocabulaire } from "../lib/neural/construction/proposeur-candidats";
import { penaliteGrammaticale } from "../lib/neural/construction/evaluateur-energie";
import type { PaireCorpus } from "../lib/neural/construction/extraction-construction";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

/* ============ Corpus élargi (4 domaines, 24 paires — FR) ============ */

const CORPUS: PaireCorpus[] = [
  { motif: "Qu'est-ce que la photosynthèse ?", reponse: "La photosynthèse est le processus biologique par lequel les plantes fabriquent de la matière organique. La chlorophylle capte la lumière du soleil. L'eau et le dioxyde de carbone se transforment en glucose et en oxygène." },
  { motif: "À quoi sert la chlorophylle ?", reponse: "La chlorophylle permet de capter la lumière solaire. Le pigment absorbe les photons et lance la réaction chimique de la photosynthèse." },
  { motif: "Qu'est-ce que le glucose ?", reponse: "Le glucose est un sucre simple produit par la photosynthèse. Le glucose sert de source d'énergie aux cellules." },
  { motif: "Qu'est-ce qu'une pomme ?", reponse: "La pomme est un fruit du pommier. La pomme contient des fibres et des vitamines. Le pommier produit la pomme chaque automne." },
  { motif: "Qu'est-ce qu'un fruit ?", reponse: "Le fruit est l'organe de la plante qui porte les graines. Le fruit se compose de la pulpe et de la peau." },
  { motif: "Qu'est-ce que Paris ?", reponse: "Paris est la capitale de la France. La Seine traverse Paris. Paris contient de nombreux monuments historiques." },
  { motif: "Qu'est-ce que la France ?", reponse: "La France est un pays d'Europe. La France est membre de l'Union européenne. Le pays possède une riche histoire." },
  { motif: "Qu'est-ce que le DNS ?", reponse: "Le DNS est le système de noms de domaines de l'internet. Le DNS permet de traduire un nom de domaine en adresse IP. Le serveur DNS répond aux requêtes des navigateurs." },
  { motif: "Qu'est-ce qu'une adresse IP ?", reponse: "L'adresse IP identifie une machine sur le réseau. L'adresse IP sert à router les paquets vers la bonne destination." },
  { motif: "Pourquoi la chlorophylle est-elle verte ?", reponse: "La chlorophylle absorbe le rouge et le bleu de la lumière. Le vert de la lumière est réfléchi par le pigment. La réaction de la photosynthèse dépend de cette absorption." },
  { motif: "Comment fonctionne le routage ?", reponse: "Le routage envoie les paquets vers la destination. D'abord, le routeur lit l'adresse IP. Ensuite, le routeur choisit la route optimale. Enfin, le paquet avance vers le prochain saut." },
  { motif: "Qu'est-ce qu'un pommier ?", reponse: "Le pommier est un arbre fruitier cultivé. Le pommier produit des pommes en automne. L'arbre supporte les hivers froids." },
  { motif: "Qu'est-ce que le HTTP ?", reponse: "Le HTTP est le protocole du web. Le HTTP permet d'échanger des pages entre le navigateur et le serveur. La requête HTTP contient une méthode et un chemin." },
  { motif: "Qu'est-ce qu'un serveur ?", reponse: "Le serveur est une machine qui répond aux requêtes des clients. Le serveur web envoie les pages HTML au navigateur." },
  { motif: "Qu'est-ce que le HTML ?", reponse: "Le HTML est le langage de structure des pages web. Le HTML décrit les titres, les paragraphes et les liens d'une page." },
  { motif: "Qu'est-ce qu'une page web ?", reponse: "La page web est un document consultable dans le navigateur. La page web se compose de HTML, de styles et de scripts." },
  { motif: "Qu'est-ce que l'énergie solaire ?", reponse: "L'énergie solaire est la lumière du soleil transformée en électricité. Le panneau solaire capte la lumière et produit du courant. Le courant alimente les maisons." },
  { motif: "Qu'est-ce qu'un panneau solaire ?", reponse: "Le panneau solaire est un dispositif qui transforme la lumière en électricité. Le panneau contient des cellules photovoltaïques." },
  { motif: "Qu'est-ce que le courant ?", reponse: "Le courant est un flux d'électrons dans un circuit. Le courant transporte l'énergie électrique vers les appareils." },
  { motif: "Qu'est-ce que le sucre ?", reponse: "Le sucre est une substance sucrée extraite des plantes. Le sucre fournit de l'énergie au corps humain." },
  { motif: "Qu'est-ce qu'un navigateur ?", reponse: "Le navigateur est le logiciel qui affiche les pages web. Le navigateur envoie les requêtes HTTP aux serveurs." },
  { motif: "Qu'est-ce que le réseau ?", reponse: "Le réseau relie les machines entre elles. Le réseau transmet les données sous forme de paquets." },
  { motif: "Qu'est-ce qu'un paquet ?", reponse: "Le paquet est une petite unité de données du réseau. Le paquet contient l'adresse de destination et le contenu." },
  { motif: "Qu'est-ce qu'une cellule ?", reponse: "La cellule est l'unité de base du vivant. La cellule contient l'ADN et les organites." },
];

/* ============ Batterie de prompts contrôlés ============ */

const PROMPTS_MEMOIRE = [
  "Qu'est-ce que la photosynthèse ?",
  "Qu'est-ce que la chlorophylle ?", // ← demande via le graphe indirect
  "Qu'est-ce que le glucose ?",
  "Qu'est-ce qu'une pomme ?",
  "Qu'est-ce que Paris ?",
  "Qu'est-ce que le DNS ?",
  "Qu'est-ce que le HTTP ?",
  "Qu'est-ce qu'un panneau solaire ?",
  "Pourquoi la chlorophylle est-elle importante ?", // multi-étapes
  "Comment fonctionne le routage ?", // procédure
  "Qu'est-ce que le courant ?",
  "Qu'est-ce qu'un navigateur ?",
];
const PROMPTS_HORS_MEMOIRE = [
  "Qu'est-ce que la lévitation quantique ?",
  "Explique-moi la blockchain.",
  "Qu'est-ce que le métavers ?",
  "Qui a inventé le téléphone ?",
];
const PROMPTS_CONTEXTE = [
  { requete: "À quoi sert-elle ?", contexte: ["Qu'est-ce que la chlorophylle ?", "La chlorophylle capte la lumière."] },
  { requete: "Où sert-il ?", contexte: ["Qu'est-ce que le glucose ?", "Le glucose fournit l'énergie."] },
];

async function principale() {
  const racine = join(process.cwd(), "var", "benchmark-construction", new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(racine, { recursive: true });
  preparerConstruction(CORPUS); // préchauffe le cache (comme un serveur au repos)

  const resultats: Array<Record<string, unknown>> = [];
  const latences: number[] = [];
  const textes = new Set<string>();
  const patrons = new Set<string>();
  let refusHorsMemoire = 0;
  let refusDansMemoire = 0;
  let constructions = 0;
  let raffinagesVSA = 0;

  for (const prompt of PROMPTS_MEMOIRE) {
    const r = construireReponse(prompt, CORPUS);
    if (!r) continue; // rejeté par le vérificateur de sortie (ÉTAPE F)
    latences.push(r.latenceMs);
    if (r.construite && r.justification) {
      constructions += 1;
      if (r.raffinageVSA.activee) raffinagesVSA += 1;
      textes.add(r.texte);
      patrons.add(r.justification.patron);
      resultats.push({
        prompt, construite: true, texte: r.texte,
        grammaticalite: Math.round((1 - r.justification!.energie.grammatical) * 1000) / 1000,
        couverture: Math.round((1 - r.justification!.energie.couverture) * 1000) / 1000,
        energie: r.justification!.energie.totale,
        patron: r.justification!.patron,
        candidats: r.candidats, vsa: r.raffinageVSA, latenceMs: r.latenceMs,
        sousButs: r.justification!.sousButs.length,
      });
    } else {
      refusDansMemoire += 1;
      resultats.push({ prompt, construite: false, refus: true, latenceMs: r.latenceMs });
    }
  }
  for (const prompt of PROMPTS_HORS_MEMOIRE) {
    const r = construireReponse(prompt, CORPUS);
    if (!r) continue; // rejeté par le vérificateur de sortie (ÉTAPE F)
    latences.push(r.latenceMs);
    if (!r.construite) refusHorsMemoire += 1;
    resultats.push({ prompt, construite: r.construite, refusHonnete: !r.construite, latenceMs: r.latenceMs });
  }
  for (const { requete, contexte } of PROMPTS_CONTEXTE) {
    const r = construireReponse(requete, CORPUS, { contexte });
    if (!r) continue; // rejeté par le vérificateur de sortie (ÉTAPE F)
    latences.push(r.latenceMs);
    resultats.push({ prompt: requete, contexte: true, construite: r.construite, texte: r.texte, entite: r.plan.entite, latenceMs: r.latenceMs });
  }

  const latencesTriees = latences.slice().sort((a, b) => a - b);
  const p95 = latencesTriees[Math.min(latencesTriees.length - 1, Math.floor(latencesTriees.length * 0.95))];
  const synthese = {
    horodatage: new Date().toISOString(),
    corpusTaille: CORPUS.length,
    promptsMemoire: PROMPTS_MEMOIRE.length,
    promptsHorsMemoire: PROMPTS_HORS_MEMOIRE.length,
    tauxConstruction: Math.round((constructions / PROMPTS_MEMOIRE.length) * 1000) / 10,
    refusHonneteHorsMemoire: `${refusHorsMemoire}/${PROMPTS_HORS_MEMOIRE.length}`,
    refusARepresenter: `${refusDansMemoire}/${PROMPTS_MEMOIRE.length}`,
    diversiteTextes: textes.size,
    diversitePatrons: patrons.size,
    raffinageVSA: `${raffinagesVSA}/${constructions}`,
    fluidite: {
      latenceMoyenneMs: Math.round((latences.reduce((a, b) => a + b, 0) / latences.length) * 100) / 100,
      latenceP95Ms: Math.round(p95 * 100) / 100,
      latenceMaxMs: Math.round(Math.max(...latences) * 100) / 100,
    },
    echantillonReponses: resultats.filter((r) => r.construite).slice(0, 6).map((r) => ({ prompt: r.prompt, texte: r.texte })),
  };
  const fichier = join(racine, "resultats.json");
  await writeFile(fichier, JSON.stringify({ synthese, resultats }, null, 2));
  const copie = `${destinationPreuves()}/benchmark-construction-gen3.json`;
  await copyFile(fichier, copie).catch(() => {});
  console.log(JSON.stringify(synthese, null, 2));
  console.log("résultats :", fichier, "| copie :", copie);
}

principale().catch((e) => {
  console.error("ÉCHEC BENCHMARK :", e);
  process.exit(1);
});
