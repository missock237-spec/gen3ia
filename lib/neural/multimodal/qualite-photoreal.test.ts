import { describe, expect, it } from "vitest";

import {
  agrandirDeterministe,
  evaluerPhotorealisme,
  SEUIL_PHOTOREALISME,
} from "./qualite-photoreal";

/** Image de test : `generateur(x, y) -> [r, g, b]`. */
function image(
  largeur: number,
  hauteur: number,
  generateur: (x: number, y: number) => [number, number, number],
): Uint8Array {
  const px = new Uint8Array(largeur * hauteur * 3);
  for (let y = 0; y < hauteur; y++) {
    for (let x = 0; x < largeur; x++) {
      const [r, g, b] = generateur(x, y);
      const i = (y * largeur + x) * 3;
      px[i] = r;
      px[i + 1] = g;
      px[i + 2] = b;
    }
  }
  return px;
}

/** Scène synthétique « riche » : dégradé, formes, couleurs variées. */
function sceneRiche(largeur = 128, hauteur = 128): Uint8Array {
  return image(largeur, hauteur, (x, y) => {
    const fond = 40 + (x / largeur) * 120;
    const cercle = (x - 70) ** 2 + (y - 60) ** 2 < 900;
    const bande = ((x + y) % 17) < 3;
    if (cercle) return [200, 120 + (y % 60), 80];
    if (bande) return [90, 60, 30];
    return [fond, fond * 0.7, fond * 0.4];
  });
}

describe("score de photoréalisme — barème aligné sur le service Python", () => {
  it("rejette un aplat uniforme comme dégénéré", () => {
    const rapport = evaluerPhotorealisme(image(64, 64, () => [128, 128, 128]), 64, 64);
    expect(rapport.verdict).toBe("dégénéré");
    expect(rapport.seuilAtteint).toBe(false);
    expect(rapport.metriques.entropieBits).toBe(0);
    // Le motif nomme désormais le manque de structure (gradients uniformes),
    // qui est le signal le plus fiable — l'entropie seule laissait passer du
    // bruit coloré à 100/100.
    expect(rapport.diagnostic).toContain("structure absente");
  });

  it("rejette un bruit faible amplitude (cas réel du sampler cassé)", () => {
    // Reproduit le rendu mesuré le 2026-12-14 : bruit lavé, entropie ~4,8,
    // netteté effondrée — la cascade le renvoyait sans le signaler.
    let graine = 7;
    const alea = () => {
      graine = (graine * 1103515245 + 12345) & 0x7fffffff;
      return graine / 0x7fffffff;
    };
    const px = image(128, 128, () => {
      const v = 118 + Math.round(alea() * 14);
      return [v, v, v];
    });
    const rapport = evaluerPhotorealisme(px, 128, 128);
    expect(rapport.verdict).toBe("dégénéré");
    expect(rapport.metriques.entropieBits).toBeLessThan(5.5);
  });

  it("accepte une scène structurée et colorée", () => {
    const rapport = evaluerPhotorealisme(sceneRiche(), 128, 128);
    expect(rapport.score).toBeGreaterThan(40);
    expect(rapport.seuilAtteint).toBe(rapport.score >= SEUIL_PHOTOREALISME);
    expect(rapport.metriques.entropieBits).toBeGreaterThan(5);
    expect(rapport.metriques.coloration).toBeGreaterThan(10);
  });

  it("respecte le barème : score borné à 100 et sur 80 sans profondeur", () => {
    const rapport = evaluerPhotorealisme(sceneRiche(), 128, 128);
    expect(rapport.score).toBeGreaterThanOrEqual(0);
    expect(rapport.score).toBeLessThanOrEqual(100);
    expect(rapport.seuil).toBe(55);
    expect(rapport.metriques.scoreProfondeur).toBeNull();
  });

  it("ajoute le sous-score de profondeur quand une carte est fournie", () => {
    const carte = new Float64Array(64 * 64);
    for (let i = 0; i < carte.length; i++) carte[i] = (i % 64) * 4;
    const avec = evaluerPhotorealisme(sceneRiche(), 128, 128, carte);
    const sans = evaluerPhotorealisme(sceneRiche(), 128, 128);
    expect(avec.metriques.scoreProfondeur).not.toBeNull();
    expect(avec.score).toBeLessThanOrEqual(100);
    expect(typeof sans.score).toBe("number");
  });

  it("rejette du bruit coloré que les anciens sous-scores notaient 100/100", () => {
    // Régression mesurée le 2026-12-14 : un rendu de diffusion cassé (bruit
    // coloré) maximisait netteté + entropie + contraste + couleur.
    let graine = 12345;
    const alea = () => {
      graine = (graine * 1103515245 + 12345) & 0x7fffffff;
      return graine / 0x7fffffff;
    };
    const px = image(160, 160, () => [
      Math.round(alea() * 255),
      Math.round(alea() * 255),
      Math.round(alea() * 255),
    ]);
    const rapport = evaluerPhotorealisme(px, 160, 160);
    expect(rapport.verdict).toBe("dégénéré");
    expect(rapport.score).toBeLessThan(30);
    expect(rapport.metriques.netteteRelative).toBeLessThan(5);
  });

  it("est déterministe : même image, même score", () => {
    const px = sceneRiche();
    const a = evaluerPhotorealisme(px, 128, 128);
    const b = evaluerPhotorealisme(px, 128, 128);
    expect(a.score).toBe(b.score);
    expect(a.metriques).toEqual(b.metriques);
  });
});

describe("agrandissement déterministe", () => {
  it("double les dimensions et garde les valeurs dans [0,255]", () => {
    const px = sceneRiche(64, 64);
    const sortie = agrandirDeterministe(px, 64, 64, 2);
    expect(sortie.largeur).toBe(128);
    expect(sortie.hauteur).toBe(128);
    expect(sortie.pixels).toHaveLength(128 * 128 * 3);
    expect(sortie.methode).toContain("x2");
    for (let i = 0; i < sortie.pixels.length; i++) {
      expect(sortie.pixels[i]).toBeGreaterThanOrEqual(0);
      expect(sortie.pixels[i]).toBeLessThanOrEqual(255);
    }
  });

  it("facteur 1 = copie sans transformation", () => {
    const px = sceneRiche(32, 32);
    const sortie = agrandirDeterministe(px, 32, 32, 1);
    expect(sortie.largeur).toBe(32);
    expect(Array.from(sortie.pixels)).toEqual(Array.from(px));
  });

  it("borne le facteur à 4", () => {
    const sortie = agrandirDeterministe(sceneRiche(16, 16), 16, 16, 99);
    expect(sortie.largeur).toBe(64);
  });
});
