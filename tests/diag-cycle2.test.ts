import { expect, it } from "vitest";
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";

it("diag", { timeout: 240_000 }, async () => {
  const runtime = getNeuralRuntime();
  runtime.cortex.apprendre([
    { motif: "Pourquoi l'ours polaire vit-il dans la neige ?", reponse: "L'ours polaire vit dans la neige car sa fourrure épaisse le protège du froid du pôle Nord.", theme: "diag" },
    { motif: "Quelle est la couleur de l'ours polaire ?", reponse: "L'ours polaire est blanc : sa fourrure le confond avec la neige.", theme: "diag" },
    { motif: "Que mange l'ours polaire ?", reponse: "L'ours polaire mange surtout des phoques qu'il chasse sur la banquise.", theme: "diag" },
    { motif: "Où se trouve le pôle Nord ?", reponse: "Le pôle Nord est la région glacée située au sommet du globe terrestre.", theme: "diag" },
    { motif: "Comment l'ours polaire résiste-t-il au froid ?", reponse: "Sa fourrure épaisse et sa couche de graisse protègent l'ours polaire du froid extrême.", theme: "diag" },
  ], { personnalisees: true });
  const paires = runtime.cortex.pairesPourConstruction() as never;
  const trouvee = JSON.stringify(paires).includes("ours polaire vit");
  console.log("paire dans pairesPourConstruction:", trouvee);
  const compo = composerDepuisConstruction({ message: "Pourquoi l'ours polaire vit-il dans la neige ?", paires });
  console.log("compo:", compo ? `OK ${compo.texte}` : "REFUS");
  console.log("alt:", composerDepuisConstruction({ message: "Où vit l'ours polaire ?", paires })?.texte ?? "REFUS alt");
  expect(trouvee).toBe(true);
});
