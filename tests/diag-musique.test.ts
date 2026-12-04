import { expect, it } from "vitest";
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";

it("diag musique", { timeout: 240_000 }, async () => {
  const runtime = getNeuralRuntime();
  runtime.cortex.apprendre([
    { motif: "Qu'est-ce que la musique ?", reponse: "La musique est un art fait de sons organisés : des notes jouées dans le temps forment une mélodie.", theme: "diag2" },
    { motif: "Comment compose-t-on une musique ?", reponse: "Pour composer une musique, on choisit une gamme, un tempo et des notes : l'ensemble s'écrit dans une partition.", theme: "diag2" },
    { motif: "Qu'est-ce qu'une partition ?", reponse: "Une partition est un écrit musical : elle donne les notes, le tempo et les durées à jouer.", theme: "diag2" },
    { motif: "Qu'est-ce qu'un tempo ?", reponse: "Le tempo est la vitesse d'une musique : il dit si elle se joue vite ou lentement.", theme: "diag2" },
    { motif: "Qu'est-ce qu'une gamme ?", reponse: "Une gamme est une suite ordonnée de notes qui sert de base à une mélodie.", theme: "diag2" },
    { motif: "Qu'est-ce qu'une mélodie ?", reponse: "Une mélodie est une suite de notes jouées l'une après l'autre : c'est le chant d'une musique.", theme: "diag2" },
    { motif: "Qu'est-ce qu'une note de musique ?", reponse: "Une note de musique est un son de hauteur définie : les notes forment des gammes et des mélodies.", theme: "diag2" },
  ], { personnalisees: true });
  const paires = runtime.cortex.pairesPourConstruction() as never;
  for (const q of ["Comment produis-tu une musique ?", "Qu'est-ce que la musique ?", "Comment compose-t-on une musique ?", "Comment produis-tu ta musique ?"]) {
    const c = composerDepuisConstruction({ message: q, paires });
    console.log(`${q} → ${c ? `OK (${c.texte.slice(0, 60)})` : "REFUS"}`);
  }
  expect(true).toBe(true);
});
