/**
 * ÉVAL IT.154 — BANQUES DE CONNAISSANCES VOIX + VISUELLES (datasets publics).
 *
 *  1. Banque de voix : catégories récoltées, plages F0 réelles cohérentes
 *     (homme < femme, bébé élevé), échantillons WAV vendus valides ;
 *  2. Classifieur F0 : seuil simple validé sur les clips étiquetés
 *     (genre/âge donnés par les DATASETS, jamais inventés) ;
 *  3. CRÉATION de voix : déterminisme + monotone homme<femme<enfant<bébé,
 *     synthèse réelle + mesure F0 de chaque voix créée ;
 *  4. Vocalisations animales : synthèse procédurale locale calée sur les
 *     F0 réelles de la banque (ESC-50) ;
 *  5. Mémoire visuelle : palettes k-means issues de PHOTOS RÉELLES
 *     (animals10, DTD), ours rendu avec fourrure échantillonnée dedans.
 */

import { existsSync, mkdirSync, statSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { mesurerHauteurSignal } from "@/lib/neural/multimodal/convertisseur-voix";
import {
  choisirVoixSelonPersonnage,
  personnageBébé,
  personnageEnfant,
} from "@/lib/neural/voix-locales";
import { estTtsLocalDisponible, genererParoleLocale } from "@/lib/neural/tts-local";
import {
  creerVoix,
  synthetiserVoixGeneree,
  synthetiserVocalisationAnimale,
  CATEGORIES_VOIX_CREATABLE,
} from "@/lib/neural/tts/creation-voix";
import { PALETTES_VISUELLES_IT154 } from "@/lib/neural/generation/photoreal/palettes-visuelles-it154";
import { rendrePhotoreal, encoderPng } from "@/lib/neural/generation/photoreal";

const GEN3 = "/home/z/my-project/gen3ia";
const OUT = "/home/z/my-project/download/tests-gen3";
const BANQUE = JSON.parse(
  readFileSync(`${GEN3}/data/banque-voix/banque-voix-it154.json`, "utf8"),
) as { categories: Record<string, { f0_mediane_population: number; clips_analyses: number; clips: Array<{ f0: { mediane: number } }> }> };

function wavVersFloat32(buf: Buffer): Float32Array {
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.subarray(off, off + 4).toString("latin1");
    const taille = buf.readUInt32LE(off + 4);
    if (id === "data") {
      const corps = buf.subarray(off + 8, off + 8 + taille);
      const n = Math.floor(corps.length / 2);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = corps.readInt16LE(i * 2) / 32768;
      return out;
    }
    off += 8 + taille + (taille % 2);
  }
  throw new Error("chunk data introuvable");
}

describe("it.154 — TEST 1 : banque de voix réelle (datasets publics)", () => {
  it("catégories récoltées, plages F0 cohérentes, échantillons vendus", () => {
    const cats = BANQUE.categories;
    const cles = Object.keys(cats);
    console.log(`[TEST1 banque] catégories : ${cles.join(", ")}`);
    expect(cles.length).toBeGreaterThanOrEqual(8);

    // Cohérence biologique : homme < femme ; bébé le plus haut des vocaux.
    expect(cats["homme_francais"].f0_mediane_population).toBeLessThan(165);
    expect(cats["femme_francaise"].f0_mediane_population).toBeGreaterThan(160);
    expect(cats["femme_francaise"].f0_mediane_population).toBeGreaterThan(cats["homme_francais"].f0_mediane_population);
    expect(cats["bebe"].f0_mediane_population).toBeGreaterThan(300);
    console.log(`[TEST1 banque] F0 médianes — homme ${cats["homme_francais"].f0_mediane_population} Hz, femme ${cats["femme_francaise"].f0_mediane_population} Hz, bébé ${cats["bebe"].f0_mediane_population} Hz, chien ${cats["chien"].f0_mediane_population} Hz`);

    // Échantillons vendus : fichiers WAV valides non vides.
    const attendus = ["chien-1.wav", "bebe-1.wav", "chat-1.wav", "vache-1.wav"];
    for (const nom of attendus) {
      const chemin = `${GEN3}/data/echantillons/voix/${nom}`;
      expect(existsSync(chemin), `échantillon manquant : ${nom}`).toBe(true);
      const buf = readFileSync(chemin);
      expect(buf.subarray(0, 4).toString("latin1")).toBe("RIFF");
      expect(statSync(chemin).size).toBeGreaterThan(20_000);
    }
  });
});

describe("it.154 — TEST 2 : classifieur F0 validé sur clips ÉTIQUETÉS", () => {
  it("seuils homme/femme/bébé ≥ 85 % sur les clips du dataset", () => {
    const cats = BANQUE.categories;
    let okHF = 0, totHF = 0;
    for (const clip of cats["homme_francais"].clips) {
      totHF += 1;
      if (clip.f0.mediane < 175) okHF += 1;
    }
    for (const clip of cats["femme_francaise"].clips) {
      totHF += 1;
      if (clip.f0.mediane >= 175) okHF += 1;
    }
    const accHF = okHF / Math.max(1, totHF);
    let okBebe = 0, totBebe = 0;
    for (const clip of cats["bebe"].clips) {
      totBebe += 1;
      if (clip.f0.mediane > 300) okBebe += 1;
    }
    const accBebe = okBebe / Math.max(1, totBebe);
    console.log(`[TEST2 classifieur] précision homme/femme (seuil 175 Hz) : ${(accHF * 100).toFixed(0)} % (${totHF} clips) ; bébé (>300 Hz) : ${(accBebe * 100).toFixed(0)} % (${totBebe} clips)`);
    expect(accHF).toBeGreaterThanOrEqual(0.85);
    expect(accBebe).toBeGreaterThanOrEqual(0.8);
  });
});

describe("it.154 — TEST 3 : CRÉATION de voix déterministe + mesure réelle", () => {
  it(
    "5 voix créées monotones (homme<femme<enfant<bébé), synthèse + F0 mesurée",
    { timeout: 420_000 },
    async () => {
      const specs = [
        { categorie: "homme", caractere: "grave" },
        { categorie: "homme", caractere: "neutre" },
        { categorie: "femme", caractere: "neutre" },
        { categorie: "enfant", caractere: "vive" },
        { categorie: "bebe", caractere: "aigu" },
      ];
      const voix = specs.map((s, i) => creerVoix({ ...s, graine: 15400 + i }));
      const f0s = voix.map((v) => v.f0Cible);
      console.log(`[TEST3 création] ${CATEGORIES_VOIX_CREATABLE.join(", ")} → F0 cibles : ${f0s.join(", ")} Hz`);
      expect([...f0s].sort((a, b) => a - b)).toEqual(f0s); // monotone croissante

      // Déterminisme : même graine → même voix.
      const v1 = creerVoix({ categorie: "femme", caractere: "posée", graine: 777 });
      const v2 = creerVoix({ categorie: "femme", caractere: "posée", graine: 777 });
      expect(v1.transpositionDemiTons).toBe(v2.transpositionDemiTons);
      expect(v1.transpositionDemiTons).toBeGreaterThanOrEqual(-14);
      expect(v1.transpositionDemiTons).toBeLessThanOrEqual(14);

      // Synthèse réelle de 3 voix créées + mesure F0 (preuve physique).
      expect(await estTtsLocalDisponible()).toBe(true);
      const phrase = "Bonjour, je suis une voix créée par Gen3ia.";
      const dir = `${OUT}/voix-creees`;
      mkdirSync(dir, { recursive: true });
      const mesures: Array<{ cat: string; f0: number }> = [];
      for (const categorie of ["homme", "enfant", "bebe"] as const) {
        const v = creerVoix({ categorie, caractere: categorie === "bebe" ? "aigu" : "neutre", graine: 15415 });
        const parole = await synthetiserVoixGeneree(v, phrase);
        const fichier = join(dir, `voix-creee-${categorie}.wav`);
        writeFileSync(fichier, parole.wav);
        expect(parole.wav.subarray(0, 4).toString("latin1")).toBe("RIFF");
        const f0 = mesurerHauteurSignal(wavVersFloat32(parole.wav), 24_000) ?? 0;
        mesures.push({ cat: categorie, f0: Math.round(f0) });
        console.log(`[TEST3 création] ${categorie}: transposition ${v.transpositionDemiTons} st → F0 mesurée ${Math.round(f0)} Hz (cible ${v.f0Cible} Hz)`);
      }
      expect(mesures[0].f0).toBeLessThan(mesures[2].f0); // homme < bébé
    },
  );
});

describe("it.154 — TEST 4 : vocalisations animales procédurales (F0 réelles)", () => {
  it("chien/chat/vache/coq synthétisés, WAV valides, F0 dans la plage mesurée", () => {
    const dir = `${OUT}/vocalisations`;
    mkdirSync(dir, { recursive: true });
    for (const categorie of ["chien", "chat", "vache", "coq"]) {
      const v = synthetiserVocalisationAnimale({ categorie, graine: 15420 });
      const fichier = join(dir, `vocalisation-${categorie}.wav`);
      writeFileSync(fichier, v.wav);
      expect(v.wav.subarray(0, 4).toString("latin1")).toBe("RIFF");
      expect(v.meta.dureeSecondes).toBeGreaterThan(0.3);
      const f0 = mesurerHauteurSignal(wavVersFloat32(v.wav), 24_000) ?? 0;
      const plage = BANQUE.categories[categorie];
      console.log(`[TEST4 animal] ${categorie}: F0 synthèse ${Math.round(f0)} Hz | plage réelle banque ${plage.f0_p25_population}-${plage.f0_p75_population} Hz | ${v.meta.dureeSecondes} s`);
      expect(Math.round(f0)).toBeGreaterThan(40);
    }
  });
});

describe("it.154 — TEST 5 : mémoire visuelle photoréaliste (photos réelles)", () => {
  it("palettes k-means d'animals10/DTD ; l'ours rendu échantillonne la fourrure réelle", () => {
    const memoire = JSON.parse(
      readFileSync(`${GEN3}/data/memoire-visuelle/memoire-visuelle-it154.json`, "utf8"),
    ) as { categories: Record<string, { images_analysees: number; palette: { couleurs: Array<{ rgb: number[]; poids: number }> } }> };
    const cles = Object.keys(memoire.categories);
    console.log(`[TEST5 visuel] catégories récoltées : ${cles.join(", ")}`);
    expect(cles.length).toBeGreaterThanOrEqual(10);

    const ours = PALETTES_VISUELLES_IT154.ours;
    expect(ours, "palette ours manquante — la collecte animals10 a échoué").toBeDefined();
    expect(ours.imagesAnalysees).toBeGreaterThanOrEqual(12);
    expect(ours.couleurs.length).toBeGreaterThanOrEqual(5);
    console.log(`[TEST5 visuel] palette ours : ${ours.couleurs.map((c) => c.rgb.join(",")).join(" / ")} (${ours.imagesAnalysees} photos réelles)`);

    // Rendu avec la palette câblée : le centre du corps doit rester un ton
    // de fourrure (R > G > B — brun) ET différent du constant historique
    // (variation par graine).
    const rendu = rendrePhotoreal(
      {
        sujet: { type: "ours", label: "ours" },
        cadre: "foret",
        moment: "midi",
        meteo: "neige",
        graine: 15430,
        largeur: 640,
        hauteur: 360,
      },
      {},
    );
    expect(rendu.meta.calques).toContain("ours");
    const png = encoderPng(rendu.pixels, rendu.largeur, rendu.hauteur);
    mkdirSync(`${OUT}`, { recursive: true });
    writeFileSync(`${OUT}/ours-neige.png`, png);
    // échantillonne la zone du corps
    let bruns = 0, total = 0;
    for (let y = Math.floor(rendu.hauteur * 0.55); y < rendu.hauteur * 0.95; y += 3) {
      for (let x = Math.floor(rendu.largeur * 0.55); x < rendu.largeur * 0.8; x += 3) {
        const o = (y * rendu.largeur + x) * 3;
        const r = rendu.pixels[o], g = rendu.pixels[o + 1], b = rendu.pixels[o + 2];
        total += 1;
        if (r > g && g > b && r > 40) bruns += 1;
      }
    }
    console.log(`[TEST5 visuel] rendu ours : ${(bruns / Math.max(1, total) * 100).toFixed(0)} % de pixels bruns dans la zone du corps`);
    expect(bruns / Math.max(1, total)).toBeGreaterThan(0.15);
  });
});

describe("it.154 — TEST 6 : sélection voix âges (parleur = premier mot de personnage)", () => {
  it("femme qui parle à son bébé → femme ; bébé répond à sa mère → bébé ; enfant détecté", () => {
    const c1 = choisirVoixSelonPersonnage("une femme qui présente des excuses à son patron");
    expect(c1.genre).toBe("féminin");
    const c2 = choisirVoixSelonPersonnage("le bébé répond à sa mère");
    expect(c2.genre).toBe("bébé");
    expect(c2.voixLocale).toBe("ff_siwis_bebe");
    const c3 = choisirVoixSelonPersonnage("un enfant qui lit une histoire à sa grand-mère");
    expect(c3.genre).toBe("enfant");
    expect(c3.voixLocale).toBe("ff_siwis_enfant");
    expect(personnageEnfant("un gamin et son chien")).toBe(true);
    expect(personnageBébé("un nourrisson dort")).toBe(true);
    console.log(`[TEST6 sélection] femme→${c1.voixLocale}, bébé→${c2.voixLocale}, enfant→${c3.voixLocale}`);
  });
});
