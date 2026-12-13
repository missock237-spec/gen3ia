import { describe, it, expect } from "vitest";
import { rendrePixelsStructurel } from "./generateur-images";
import { planifierScene, detecterTypeSujet } from "./encodeur-prompt-scene";

/** SUJET TYPOS — demande utilisateur : « gen3 doit créer exactement ce qui
 *  est demandé ». Bug réel corrigé : « un homme » rendait le même trapèze
 *  qu'une tour. Chaque type de prompt → une silhouette canonique distincte. */

const estSombre = (r: number, g: number, b: number): boolean => r + g + b < 150;
const compteSombres = (pixels: Buffer, l: number, h: number, x0: number, y0: number, x1: number, y1: number): number => {
  let n = 0;
  // bornes ENTIÈRES : un index fractionnaire lit undefined (bug du composeur
  // corrigé côté rendu — le test applique la même hygiène)
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.floor(y1)); y++) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(l, Math.floor(x1)); x++) {
      const i = (y * l + x) * 3;
      if (estSombre(pixels[i], pixels[i + 1], pixels[i + 2])) n++;
    }
  }
  return n;
};

describe("silhouettes typées — le rendu suit le prompt", () => {
  it("« un homme » → figure humaine : tête détectée au sommet, jambes séparées, pas de trapèze plein", () => {
    const plan = planifierScene("un homme debout dans un champ, plein jour");
    expect(plan.typeSujet).toBe("personne");
    const { pixels, largeur, hauteur } = rendrePixelsStructurel(plan, 256, 192);
    const horizon = Math.floor(hauteur * 0.7);
    const baseY = horizon + Math.floor(hauteur * 0.06);
    const hSujet = Math.floor(hauteur * 0.34);
    const xSujet = Math.floor(largeur * 0.3);
    const u = hSujet / 7;
    // TÊTE : pixels sombres dans le disque en haut de la silhouette
    const yTete = baseY - hSujet;
    const rTete = Math.max(2, Math.round(u * 0.5));
    const sombresTete = compteSombres(pixels, largeur, hauteur, xSujet - rTete - 2, yTete, xSujet + rTete + 2, yTete + 2 * rTete + 2);
    expect(sombresTete).toBeGreaterThan(rTete); // un disque rempli
    // JAMBES : deux colonnes sombres en bas, ÉCART central clair entre elles
    const yTaille = baseY - 2 * u;
    const lJambe = Math.max(2, Math.round(largeurSujet0(largeur, plan.cadrage) * 0.14));
    const _ecart = Math.max(1, Math.round(largeurSujet0(largeur, plan.cadrage) * 0.08));
    const colGauche = compteSombres(pixels, largeur, hauteur, xSujet - lJambe - 2, yTaille + 2, xSujet - 2, baseY - 2);
    const colCentre = compteSombres(pixels, largeur, hauteur, xSujet - 1, yTaille + 2, xSujet + 1, baseY - 2);
    expect(colGauche).toBeGreaterThan(0); // jambe gauche présente
    expect(colCentre).toBeLessThan(colGauche / 2); // écart central largement plus clair
  });

  it("« un homme » et « une tour » donnent des silhouettes DIFFÉRENTES (bug réel corrigé)", () => {
    const homme = planifierScene("un homme dans un champ");
    const tour = planifierScene("une tour dans un champ");
    expect(homme.typeSujet).toBe("personne");
    expect(tour.typeSujet).toBe("batiment");
    const a = rendrePixelsStructurel(homme, 256, 192).pixels;
    const b = rendrePixelsStructurel(tour, 256, 192).pixels;
    expect(a.equals(b)).toBe(false);
  });

  it("types canoniques : lexique français déterministe", () => {
    expect(detecterTypeSujet("un chat endormi").type).toBe("animal");
    expect(detecterTypeSujet("une voiture rouge").type).toBe("vehicule");
    expect(detecterTypeSujet("une femme au marché").detail).toBe("robe");
    expect(detecterTypeSujet("un oiseau dans le ciel").detail).toBe("oiseau");
    expect(detecterTypeSujet("un arbre majestueux").type).toBe("arbre");
    expect(detecterTypeSujet("une maison au bord du lac").type).toBe("batiment");
    expect(detecterTypeSujet("un paysage abstrait").type).toBe("objet"); // défaut honnête
  });

  it("déterminisme : même plan → mêmes octets (contrat du composeur)", () => {
    const plan = planifierScene("un homme et son chien, heure dorée");
    const a = rendrePixelsStructurel(plan, 256, 192).pixels;
    const b = rendrePixelsStructurel(plan, 256, 192).pixels;
    expect(a.equals(b)).toBe(true);
  });
});

function largeurSujet0(largeur: number, cadrage: string): number {
  return Math.floor(largeur * (cadrage === "gros-plan" ? 0.16 : 0.1));
}
