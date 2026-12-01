/** CONTRÔLE : trainDomaines sur les phrases canoniques du harnais. */
import { enregistrerPoolsDIntention, enregistrerPoolsDomaines, NeuralTrainer } from "../../lib/neural/training/trainer";
import { ReseauNeuronalGen3 } from "../../lib/neural/core/network";
import { EspaceFiltreResonant } from "../../lib/neural/core/resonant-space";
import { GenerateurAutoOscillation } from "../../lib/neural/core/auto-oscillation";
import { NoyauCentralGen3 } from "../../lib/neural/core/central-core";
import { createRng } from "../../lib/neural/core/rng";

async function main() {
  const reseau = new ReseauNeuronalGen3({ seed: 3, density: 0.05 });
  const espace = new EspaceFiltreResonant();
  espace.registerInputPool("utilisateur_in", [38, 39]);
  enregistrerPoolsDIntention(espace);
  enregistrerPoolsDomaines(espace);
  const veille = new GenerateurAutoOscillation(reseau, 0.15, 0.15, createRng(77));
  const noyau = new NoyauCentralGen3(reseau, espace, veille);
  const entraineur = new NeuralTrainer(reseau, espace, veille, noyau);

  const phrases: Record<string, string[]> = {
    GENERER_IMAGE: ["dessine une montagne", "dessine un lac", "dessine le coucher", "dessine la foret", "dessine un lac gele", "dessine la montagne haute"],
    GENERER_AUDIO: ["joue une melodie", "joue un son de pluie", "joue du piano", "joue des vagues", "joue une berceuse", "joue le vent"],
    EXECUTER_OUTIL_OS: ["lance le calculateur", "lance le script", "lance la sonde", "lance le dossier", "lance le compilateur", "lance la sonde finale"],
  };
  const echantillons = Object.entries(phrases).flatMap(([label, liste]) => liste.map((text) => ({ text, label })));

  // (a) train() sur pools d'ACTION (chemin réussi du harnais)
  const avantAction = entraineur.evaluerEchantillons(echantillons, 3);
  await entraineur.train(echantillons, { epochs: 8, lrBoost: 0.12, testRatio: 0 });
  const apresAction = entraineur.evaluerEchantillons(echantillons, 3);
  console.log(`train() pools ACTION : ${(avantAction * 100).toFixed(0)} % → ${(apresAction * 100).toFixed(0)} %`);

  // (b) trainDomaines() sur les mêmes phrases (labels d'action ≠ DOM_*) :
  //     contrôle de capacité — devrait rester bas (labels hors pools DOM).
  // (c) trainDomaines() avec labels DOM_* SANS signe sémantique :
  const domPhrases = Object.entries(phrases).map(([label, liste], k) => {
    const doms = ["DOM_RECHERCHE_SCIENTIFIQUE", "DOM_MULTIMODAL", "DOM_DEVELOPPEMENT_WEB"];
    return [doms[k % 3], liste] as const;
  });
  const echDom = domPhrases.flatMap(([label, liste]) => liste.map((text) => ({ text, label })));
  const reseau2 = new ReseauNeuronalGen3({ seed: 9, density: 0.05 });
  const espace2 = new EspaceFiltreResonant();
  espace2.registerInputPool("utilisateur_in", [38, 39]);
  enregistrerPoolsDIntention(espace2);
  enregistrerPoolsDomaines(espace2);
  const veille2 = new GenerateurAutoOscillation(reseau2, 0.15, 0.15, createRng(9));
  const noyau2 = new NoyauCentralGen3(reseau2, espace2, veille2);
  const entraineur2 = new NeuralTrainer(reseau2, espace2, veille2, noyau2);
  const avantDom = entraineur2.evaluerEchantillonsDomaines(echDom, 4);
  for (let c = 0; c < 3; c++) await entraineur2.trainDomaines(echDom, { epochs: 8, lrBoost: 0.15, testRatio: 0 });
  const apresDom = entraineur2.evaluerEchantillonsDomaines(echDom, 4);
  console.log(`trainDomaines() labels DOM_* : ${(avantDom * 100).toFixed(0)} % → ${(apresDom * 100).toFixed(0)} %`);
}
main();
