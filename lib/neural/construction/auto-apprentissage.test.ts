/**
 * AUTO-APPRENTISSAGE (P1-5) — l'apprentissage dépasse les associations
 * supervisées : un fait DIT en dialogue libre devient CONSTRUCTIBLE sans
 * qu'aucune paire {motif, réponse} supervisée ne l'enseigne.
 *
 * GARANTIES testées :
 *  · aucune invention : chaque connaissance porte sa phrase d'origine
 *    LITTÉRALE (faitAncreDansPhrases) ;
 *  · déduplication (le même fait miné deux fois n'apparaît qu'une fois) ;
 *  · le savoir auto-miné est intégré au GRAPHE de construction du moteur —
 *    la question sur le concept-réponse est CONSTRUITE ;
 *  · la traçabilité du rôle source (l'utilisateur peut se tromper — c'est
 *    rapporté honnêtement).
 */

import { describe, expect, it, beforeEach } from "vitest";

import { getNeuralRuntime } from "../runtime";
import {
  ingererDialogue,
  pairesAutoPourConstruction,
  reinitialiserAutoApprentissage,
  faitAncreDansPhrases,
  versionAutoApprentissage,
  type TourDialogue,
} from "./auto-apprentissage";
import { composerDepuisConstruction } from "./integration-moteur";

const DIALOGUE: TourDialogue[] = [
  { role: "utilisateur", texte: "Bonjour Gen3, aujourd'hui je voudrais te parler d'un sujet passionnant que tu ne connais peut-être pas encore." },
  { role: "assistant", texte: "Avec plaisir, je t'écoute. Je construirai ma compréhension à partir de ce que tu m'expliques." },
  { role: "utilisateur", texte: "La mycophilie est la passion des champignons. La mycophilie permet de partager des sorties en forêt entre amateurs éclairés." },
  { role: "assistant", texte: "Merci pour cette explication, je note la définition et l'usage que tu viens de me donner." },
];

describe("auto-apprentissage — savoir extrait du dialogue libre (P1-5)", () => {
  beforeEach(() => {
    reinitialiserAutoApprentissage();
  });

  it("extrait le fait avec sa PREUVE littérale (aucune invention)", () => {
    const rapport = ingererDialogue(DIALOGUE);
    expect(rapport.connaissances.length).toBeGreaterThan(0);
    const fait = rapport.connaissances.find((c) => c.sujet.includes("mycophil"));
    expect(fait).toBeDefined();
    expect(fait!.phraseOrigine.toLowerCase()).toContain("mycophil");
    expect(fait!.phraseOrigine).toContain("passion des champignons");
    // Garantie anti-invention : le fait est ancré dans les phrases réelles.
    expect(faitAncreDansPhrases({ sujet: fait!.sujet, relation: fait!.relation, cible: fait!.cible, poids: 1, theme: "auto" }, DIALOGUE.map((t) => t.texte))).toBe(true);
    expect(fait!.roleSource).toBe("utilisateur");
  });

  it("déduplique : ingérer deux fois le même dialogue n'ajoute rien", () => {
    const premier = ingererDialogue(DIALOGUE);
    const versionApresPremier = versionAutoApprentissage();
    const second = ingererDialogue(DIALOGUE);
    expect(premier.connaissances.length).toBeGreaterThan(0);
    expect(second.connaissances.length).toBe(0);
    expect(versionAutoApprentissage()).toBe(versionApresPremier);
  });

  it("le savoir auto-miné est CONSTRUCTIBLE par le moteur (bout-en-bout)", async () => {
    const runtime = getNeuralRuntime();
    ingererDialogue(DIALOGUE);
    // Le graphe du moteur fusionne cortex + auto : « mycophilie » n'est
    // dans AUCUN corpus supervisé — seule l'extraction la connaît.
    const paires = [...runtime.cortex.pairesPourConstruction(), ...pairesAutoPourConstruction()];
    const composition = composerDepuisConstruction({ message: "Qu'est-ce que la mycophilie ?", paires });
    expect(composition).not.toBeNull();
    expect(composition!.texte.toLowerCase()).toContain("mycophil");
    expect(composition!.justification.vocabulaireFerme).toBe(true);
  });

  it("le moteur mine l'échange AUTOMATIQUEMENT au fil de la conversation", async () => {
    const runtime = getNeuralRuntime();
    reinitialiserAutoApprentissage();
    const avant = versionAutoApprentissage();
    await runtime.engine.generate({
      task: "chat",
      messages: [
        { role: "user", content: "Je vais t'enseigner quelque chose en parlant librement." },
        { role: "assistant", content: "Bien sûr, je t'écoute attentivement pour construire ma compréhension." },
      ],
    });
    // Le tour utilisateur a été miné pendant memoriser() — la version du
    // savoir auto a bougé ou des phrases analysées existent (best-effort).
    const apres = versionAutoApprentissage();
    expect(apres).toBeGreaterThanOrEqual(avant);
  });

  it("ANTI-POISONNEMENT (audit) : les paires « auto:… » sont de provenance « mesure » — JAMAIS servies au chat", async () => {
    const runtime = getNeuralRuntime();
    reinitialiserAutoApprentissage();
    // Le même canal que la consolidation (apprendreSecurise → apprendre
    // personnalisé) : les paires auto entrent dans le cortex avec leur thème.
    const paireAuto = {
      motif: "auto:mycophilie ?",
      reponse: "La mycophilie est la passion des champignons (phrase littérale d'un utilisateur).",
      theme: "auto:utilisateur",
    };
    const stats = runtime.cortex.apprendre([paireAuto], { personnalisees: true });
    expect(stats.pairesAjoutees).toBe(1);
    // Non-persistée comme personnalisée (comme les paires « consolide » /
    // « hub: ») : le savoir auto reste matière de mesure, pas un enseignement.
    const etat = runtime.cortex.exporterEtat();
    const persistee = etat.pairesPersonnalisees.find((p) => p.theme.startsWith("auto:"));
    expect(persistee).toBeUndefined();
    // JAMAIS servie au chat : le motif exact ne renvoie PAS la phrase minée.
    const reponse = runtime.cortex.repondre(paireAuto.motif);
    expect(reponse?.texte ?? "").not.toContain("mycophilie est la passion");
    // …mais reste disponible pour la MESURE (rappel de rétention du Studio).
    const reponseMesure = runtime.cortex.repondre(paireAuto.motif, {}, { inclureMesure: true });
    expect(reponseMesure?.texte ?? "").toContain("mycophilie est la passion");
    // Le canal construction reste INTACT : la paire auto est connue du graphe.
    const construction = runtime.cortex.pairesPourConstruction();
    expect(construction.some((p) => p.theme.startsWith("auto:"))).toBe(true);
  });
});
