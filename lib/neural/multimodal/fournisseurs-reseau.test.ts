/**
 * FOURNISSEURS RÉSEAU + CONVERSION VOCALE — TESTS RÉELS.
 *
 * Les moteurs réels sont exécutés via une EXÉCUTION INJECTÉE (aucun réseau
 * dans les tests unitaires) : les arguments de commande, les fichiers
 * produits, la porte de consentement et la ressemblance MESURÉE sont
 * vérifiés. Les grandeurs acoustiques sont calculées, jamais déclarées.
 */

import { describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";

import { planifierScene, planifierVideo } from "./encodeur-prompt-scene";
import { enrichirPromptImage, enrichirPromptVideo } from "./enrichissement-prompt";
import { capturerProfilVoix, ecrireWAV, synthetiserVoix, type EchantillonWav, type ProfilVoix } from "./generateur-voix";
import {
  convertirVersProfil,
  convertirVersWAV,
  mesurerHauteurSignal,
  mesurerRessemblance,
} from "./convertisseur-voix";
import {
  creerFournisseursReseau,
  FournisseurImagesReseau,
  FournisseurVoixReseau,
  moteurReseauDisponible,
  trouverUrlVideo,
  vitessePourProfil,
  type ExecCommande,
} from "./fournisseurs-reseau";

/* ===================== Signaux synthétiques réels ===================== */

/** Somme d'harmoniques (voix synthétique déterministe). */
function synthetiserHarmoniques(f0: number, fs: number, dureeSecondes: number, pondération: (h: number) => number): EchantillonWav {
  const n = Math.floor(fs * dureeSecondes);
  const sortie = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    let v = 0;
    for (let h = 1; h <= 10; h++) v += pondération(h) * Math.sin(2 * Math.PI * f0 * h * t);
    sortie[i] = v / 10;
  }
  return { echantillons: sortie, frequenceEchantillonnage: fs };
}

const FS = 22050;
const PROFIL_LEGER = (e: EchantillonWav) => capturerProfilVoix(e, { accordee: true, source: "test-consentement-explicite" });

/* ===================== Enrichissement de prompt ===================== */

describe("enrichissement-prompt", () => {
  it("est déterministe et contient le vocabulaire photoréaliste", () => {
    const plan = planifierScene("un renard roux dans une forêt à l'heure dorée, plan large");
    const p1 = enrichirPromptImage(plan);
    const p2 = enrichirPromptImage(plan);
    expect(p1).toBe(p2);
    expect(p1).toContain("photorealistic");
    expect(p1).toContain("golden hour");
    expect(p1).toContain("24mm lens"); // plan-large
  });

  it("diffère selon l'éclairage et le cadrage", () => {
    const dorée = enrichirPromptImage(planifierScene("montagne à l'heure dorée"));
    const nuit = enrichirPromptImage(planifierScene("montagne la nuit"));
    const studio = enrichirPromptImage(planifierScene("montagne en studio, gros plan"));
    expect(dorée).not.toBe(nuit);
    expect(dorée).not.toBe(studio);
    expect(studio).toContain("85mm lens"); // gros-plan
  });

  it("le prompt vidéo décrit les mouvements de caméra de la séquence", () => {
    const plan = planifierVideo("un lion s'approche puis panoramique sur la savane", 6, 30);
    const p = enrichirPromptVideo(plan);
    expect(p).toContain("dolly-in");
    expect(p).toContain("lateral camera pan");
    expect(p).toContain("ambient sound design");
  });
});

/* ===================== Convertisseur de voix (clonage acoustique) ===================== */

describe("convertisseur-voix", () => {
  it("refuse la conversion SANS consentement enregistré (porte en profondeur)", () => {
    const source = synthetiserHarmoniques(180, FS, 1.2, (h) => 1 / h);
    const profil = PROFIL_LEGER(synthetiserHarmoniques(110, FS, 1.2, (h) => 1 / h));
    const sansConsentement: ProfilVoix = { ...profil, consentement: { accordee: false, source: "aucun" } };
    expect(() => convertirVersProfil(source, sansConsentement)).toThrow(/Consentement requis/);
  });

  it("mesure la hauteur d'un signal synthétique", () => {
    const signal = synthetiserHarmoniques(180, FS, 1.0, (h) => 1 / h);
    const f0 = mesurerHauteurSignal(signal.echantillons, FS);
    expect(f0).not.toBeNull();
    expect(f0!).toBeGreaterThan(160);
    expect(f0!).toBeLessThan(200);
  });

  it("convertit la hauteur ET le timbre vers le profil — ressemblance MESURÉE", () => {
    const sourceGrave = synthetiserHarmoniques(110, FS, 1.5, (h) => 1 / h); // voix cible (grave)
    const sourceAigue = synthetiserHarmoniques(180, FS, 1.5, (h) => 1 / (2 * h)); // voix TTS (aiguë, timbre différent)
    const profil = PROFIL_LEGER(sourceGrave);
    const avant = mesurerRessemblance(profil, sourceAigue.echantillons, FS);
    const { echantillons, frequenceEchantillonnage } = convertirVersProfil(sourceAigue, profil);
    const apres = mesurerRessemblance(profil, echantillons, frequenceEchantillonnage);
    // Hauteur convertie : ratio vers 1 (tolérance réaliste).
    expect(apres.hauteurRatio).toBeGreaterThan(0.8);
    expect(apres.hauteurRatio).toBeLessThan(1.25);
    // La conversion améliore la ressemblance globale MESURÉE.
    expect(apres.score).toBeGreaterThan(avant.score);
    expect(apres.timbreCosinus).toBeGreaterThan(0.7);
  });

  it("conversion déterministe : mêmes entrées → octets WAV identiques", () => {
    const sourceGrave = synthetiserHarmoniques(110, FS, 1.0, (h) => 1 / h);
    const source = synthetiserHarmoniques(180, FS, 1.0, (h) => 1 / h);
    const profil = PROFIL_LEGER(sourceGrave);
    const a = convertirVersWAV(source, profil).wav;
    const b = convertirVersWAV(source, profil).wav;
    expect(a.equals(b)).toBe(true);
  });
});

/* ===================== Fournisseurs réseau (exécution injectée) ===================== */

describe("fournisseurs-réseau", () => {
  it("image : prompt enrichi + taille par cadrage + fichier réel lu", async () => {
    const commandes: Array<{ cmd: string; args: string[] }> = [];
    const fauxPNG = Buffer.concat([Buffer.alloc(2048, 7)]);
    const exec: ExecCommande = async (cmd, args) => {
      commandes.push({ cmd, args });
      const indexSortie = args.indexOf("-o");
      await writeFile(args[indexSortie + 1], fauxPNG);
      return { stdout: "ok", stderr: "" };
    };
    const images = new FournisseurImagesReseau(exec);
    const plan = planifierScene("un portrait de femme, gros plan");
    const png = await images.generer(plan);
    expect(png.length).toBe(2048);
    expect(commandes[0].args[0]).toBe("image");
    expect(commandes[0].args).toContain("-s");
    expect(commandes[0].args).toContain("768x1344"); // gros-plan → portrait
    const prompt = commandes[0].args[commandes[0].args.indexOf("-p") + 1];
    expect(prompt).toContain("photorealistic");
  });

  it("image : échec du moteur → erreur honnête (jamais de sortie simulée)", async () => {
    const exec: ExecCommande = async () => {
      throw new Error("moteur indisponible");
    };
    const images = new FournisseurImagesReseau(exec);
    await expect(images.generer(planifierScene("test"))).rejects.toThrow("moteur indisponible");
  });

  it("voix : sans consentement → TTS brut SANS conversion (jamais d'imitation)", async () => {
    const sourceGrave = synthetiserHarmoniques(110, FS, 1.2, (h) => 1 / h);
    const profil = { ...PROFIL_LEGER(sourceGrave), consentement: { accordee: false, source: "aucun" } };
    const ttsBrut = ecrireWAV(synthetiserVoix("bonjour", PROFIL_LEGER(sourceGrave)).echantillons, FS);
    const exec: ExecCommande = async (_cmd, args) => {
      await writeFile(args[args.indexOf("-o") + 1], ttsBrut);
      return { stdout: "ok", stderr: "" };
    };
    const voix = new FournisseurVoixReseau(exec);
    const rendu = await voix.synthetiserAvecMesures("bonjour", profil);
    expect(rendu.fournisseur).toBe("gen3-tts-reseau");
    expect(rendu.ressemblance).toBeNull();
    expect(rendu.wav.equals(ttsBrut)).toBe(true);
  });

  it("voix : avec consentement → conversion vers le profil, ressemblance fournie", async () => {
    const sourceGrave = synthetiserHarmoniques(110, FS, 1.2, (h) => 1 / h);
    const profil = PROFIL_LEGER(sourceGrave);
    // TTS « brut » synthétique aigu : la conversion doit l'abaisser vers 110 Hz.
    const ttsAigu = ecrireWAV(synthetiserHarmoniques(180, FS, 1.2, (h) => 1 / (2 * h)).echantillons, FS);
    const exec: ExecCommande = async (_cmd, args) => {
      await writeFile(args[args.indexOf("-o") + 1], ttsAigu);
      return { stdout: "ok", stderr: "" };
    };
    const voix = new FournisseurVoixReseau(exec);
    const rendu = await voix.synthetiserAvecMesures("bonjour", profil);
    expect(rendu.fournisseur).toBe("gen3-voix-clonée");
    expect(rendu.ressemblance).not.toBeNull();
    expect(rendu.ressemblance!.hauteurRatio).toBeGreaterThan(0.8);
    expect(rendu.ressemblance!.hauteurRatio).toBeLessThan(1.25);
    expect(rendu.wav.length).toBeGreaterThan(1000);
  });

  it("vitesse TTS calibrée sur le débit du profil (bornée)", () => {
    const source = synthetiserHarmoniques(140, FS, 1.0, (h) => 1 / h);
    const profil = PROFIL_LEGER(source);
    const vitesse = vitessePourProfil(profil);
    expect(vitesse).toBeGreaterThanOrEqual(0.5);
    expect(vitesse).toBeLessThanOrEqual(1.5);
  });

  it("vidéo : prompt cinématographique + with-audio + URL téléchargée", async () => {
    const commandes: Array<{ cmd: string; args: string[] }> = [];
    const exec: ExecCommande = async (cmd, args) => {
      commandes.push({ cmd, args });
      const indexSortie = args.indexOf("-o");
      await writeFile(args[indexSortie + 1], JSON.stringify({ url: "https://exemple.com/video.mp4", statut: "succès" }));
      return { stdout: "ok", stderr: "" };
    };
    const telecharger = async (url: string) => Buffer.concat([Buffer.from(url, "ascii"), Buffer.alloc(4096, 1)]);
    const video = creerFournisseursReseau(exec, telecharger).video;
    const plan = planifierVideo("une ville futuriste la nuit, caméra panoramique", 5, 30);
    const mp4 = await video.generer(plan);
    expect(mp4.length).toBeGreaterThan(4096);
    expect(commandes[0].args).toContain("--with-audio");
    expect(commandes[0].args).toContain("1920x1080");
    expect(commandes[0].args).toContain("--poll");
    const prompt = commandes[0].args[commandes[0].args.indexOf("-p") + 1];
    expect(prompt).toContain("lateral camera pan");
  });

  it("URL vidéo trouvée dans une réponse tolérante", () => {
    expect(trouverUrlVideo('{"resultat":{"lien":"https://cdn.exemple.com/v/abc.mp4?sig=1"}}')).toContain("abc.mp4");
    expect(trouverUrlVideo('{"erreur":"échec"}')).toBeNull();
  });

  it("détection honnête du moteur : absent → false", async () => {
    const exec: ExecCommande = async () => {
      throw new Error("ENOENT");
    };
    expect(await moteurReseauDisponible(exec)).toBe(false);
  });
});
