import { describe, it, expect } from "vitest";
import { analyserObjetsEtPersonnes, blocObjetsEtPersonnes } from "./analyse-objets";

/** Construit une image de test réelle (sharp) : fond blanc, carré bleu,
 *  disque rouge, blob de tons chair (personne possible). */
async function imageTest(): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  const largeur = 120;
  const hauteur = 90;
  const brut = Buffer.alloc(largeur * hauteur * 3, 255);
  const pixel = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= largeur || y >= hauteur) return;
    const i = (y * largeur + x) * 3;
    brut[i] = r;
    brut[i + 1] = g;
    brut[i + 2] = b;
  };
  // carré bleu (gauche)
  for (let y = 15; y < 55; y++) for (let x = 10; x < 45; x++) pixel(x, y, 30, 90, 200);
  // disque rouge (droite)
  for (let y = 20; y < 70; y++)
    for (let x = 60; x < 110; x++) {
      const dx = x - 85;
      const dy = y - 45;
      if (dx * dx + dy * dy < 400) pixel(x, y, 220, 40, 40);
    }
  // blob de tons chair (haut, centre)
  for (let y = 5; y < 20; y++) for (let x = 50; x < 70; x++) pixel(x, y, 230, 180, 150);
  return sharp(brut, { raw: { width: largeur, height: hauteur, channels: 3 } }).png().toBuffer();
}

describe("vision interne — segmentation objets et personnes", () => {
  it("détecte les régions objets réelles (bleu, rouge) et une personne possible", async () => {
    const image = await imageTest();
    const analyse = await analyserObjetsEtPersonnes(image);
    expect(analyse).not.toBeNull();
    expect(analyse!.objets.length).toBeGreaterThanOrEqual(2);
    const couleurs = analyse!.objets.map((o) => o.couleur);
    expect(couleurs).toContain("bleu");
    expect(couleurs).toContain("rouge");
    expect(analyse!.personnesPossibles).toBeGreaterThanOrEqual(1);
    expect(analyse!.ratioChairPct).toBeGreaterThan(0);
    expect(analyse!.palette.length).toBeGreaterThanOrEqual(2);
  });

  it("produit un bloc honnête pour le contexte média", async () => {
    const image = await imageTest();
    const analyse = await analyserObjetsEtPersonnes(image);
    const bloc = blocObjetsEtPersonnes(analyse!);
    expect(bloc).toContain("Objets et personnes (segmentation interne");
    expect(bloc).toContain("région de couleur bleu");
    expect(bloc).toContain("présence humaine POSSIBLE");
    expect(bloc).toContain("heuristique de segmentation, pas une reconnaissance de visages");
  });

  it("échoue honnêtement sur un buffer illisible", async () => {
    const analyse = await analyserObjetsEtPersonnes(Buffer.from("pas-une-image"));
    expect(analyse).toBeNull();
  });
});
