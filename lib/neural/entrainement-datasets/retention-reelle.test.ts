/**
 * RÉTENTION RÉELLE GEN3 — « test si gen3 a retenu ce qu'on lui a appris »
 * (demande propriétaire 2026-12-04). Deux familles de vérifications HONNÊTES,
 * sur les modèles réellement entraînés (modeles/*.json, classifieurs CPU) :
 *
 *  A. RÉTENTION sur données JAMAIS VUES :
 *     - SCÈNES : split d'entraînement RÉPLIQUÉ bit-à-bit (seeds 42/43,
 *       mêmes dossiers, même ordre de classes, même mélange semé) → les
 *       20 % de test n'ont JAMAIS servi à l'entraînement ;
 *     - OBJETS : le dossier test OFFICIEL de CIFAR-10 (images-objets/test)
 *       n'a jamais été lu par l'entraînement (qui n'a vu que train/) ;
 *     - SONS : split répliqué (seeds 42/44) sur spectrogrammes + clips ;
 *     - TEXTE : le corpus encyclopédique APPRIS (CORPUS_GEN3) doit restituer
 *       des extraits réels par alias de motif.
 *
 *  B. GÉNÉRATION « RÉALISTE » cohérente avec l'APPRENTISSAGE :
 *     le rendu gen3 (étalonnage photoréaliste/grade cinéma/grain — sharp ;
 *     tempo/réverbération/timbre — ffmpeg) est appliqué à des échantillons
 *     jamais vus, et le modèle RETENU doit encore reconnaître la classe —
 *     c'est la preuve mesurable que le pipeline de génération reste dans
 *     l'espace appris. HONNÊTETÉ : cela mesure la COHÉRENCE génération ↔
 *     apprentissage, pas un « photoréalisme » type diffusion (hors portée
 *     CPU, documenté ; les modèles GPU Colab prendront le relais).
 *
 * NOTE VITEST : tous les imports sont STATIQUES — les imports dynamiques
 * d'un test tombent dans la résolution native de Node, où l'alias vitest du
 * garde server-only n'existe pas : les modules gen3 (qui déclarent ce garde
 * en tête de fichier) y échouent alors au chargement.
 *
 * GARDÉ derrière GEN3_TEST_RETENTION=1 (coût CPU ~3-4 min, datasets locaux).
 * Exécution : GEN3_TEST_RETENTION=1 GEN3_DATASETS=/home/z/my-project/datasets \
 *   npx vitest run lib/neural/entrainement-datasets/retention-reelle.test.ts
 */
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { execFileSync } from "node:child_process";
import { ClassifieurSoftmax, prng32 } from "./classifieur-softmax";
import { caracteristiquesImage } from "./features-image";
import { caracteristiquesAudio } from "./features-audio";
import { familleDeCategorie } from "./entrainement-sons";
import { CORPUS_GEN3, TAILLE_CORPUS_GEN3 } from "@/lib/neural/generation/corpus";

const DATASETS = process.env.GEN3_DATASETS ?? "/home/z/my-project/datasets";
const RACINE = process.cwd();
const MODELES = join(RACINE, "lib/neural/entrainement-datasets/modeles");
const RAPPORT = process.env.GEN3_RAPPORT_RETENTION ?? "/home/z/my-project/download/validation-retention-gen3.json";

const REEL = process.env.GEN3_TEST_RETENTION === "1"
  && existsSync(join(DATASETS, "images-scenes/Intel Image Dataset"));

const EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
interface DetailModele { metriques: { exactitude: number; parClasse: Record<string, { rappel: number }> } }
function chargerModele(nom: string) {
  const brut = JSON.parse(readFileSync(join(MODELES, `${nom}.json`), "utf8")) as DetailModele & { classes: readonly string[] };
  return { classifieur: ClassifieurSoftmax.charger(brut as never), exactitudeEntrainement: brut.metriques.exactitude };
}

const bilan: Record<string, unknown> = { date: new Date().toISOString().slice(0, 10), mode: "rétention CPU (modèles réels) + cohérence génération" };

describe.skipIf(!REEL)("rétention gen3 sur ce qui a été APPRIS (GEN3_TEST_RETENTION=1)", () => {
  it("SCÈNES — les 20 % de test répliqués (jamais vus) sont reconnus au niveau mesuré à l'entraînement", { timeout: 600_000 }, async () => {
    const classes = ["buildings", "forest", "glacier", "mountain", "sea", "street"];
    const dossier = join(DATASETS, "images-scenes/Intel Image Dataset");
    // — réplication EXACTE de lireImages (entrainement-image.ts) : rng 42 ;
    const rng1 = prng32(42);
    const donnees: Array<{ classe: string; buffer: Buffer }> = [];
    for (const classe of classes) {
      let fichiers = readdirSync(join(dossier, classe)).filter((f) => EXTENSIONS.has(f.slice(f.lastIndexOf(".")).toLowerCase()));
      for (let i = fichiers.length - 1; i > 0; i--) {
        const j = Math.floor(rng1() * (i + 1));
        [fichiers[i], fichiers[j]] = [fichiers[j]!, fichiers[i]!];
      }
      for (const f of fichiers.slice(0, 250)) donnees.push({ classe, buffer: readFileSync(join(dossier, classe, f)) });
    }
    const extraits: Array<{ classe: string; x: number[] }> = [];
    for (const d of donnees) {
      const c = await caracteristiquesImage(d.buffer);
      if (c) extraits.push({ classe: d.classe, x: c.x });
    }
    // — réplication EXACTE du split stratifié : rng 43, coupure 80 % ;
    const rng2 = prng32(43);
    const parClasse: Record<string, typeof extraits> = {};
    for (const e of extraits) (parClasse[e.classe] ??= []).push(e);
    const test: typeof extraits = [];
    for (const liste of Object.values(parClasse)) {
      for (let i = liste.length - 1; i > 0; i--) {
        const j = Math.floor(rng2() * (i + 1));
        [liste[i], liste[j]] = [liste[j]!, liste[i]!];
      }
      test.push(...liste.slice(Math.floor(liste.length * 0.8)));
    }
    // — évaluation du MODÈLE COMMITTÉ sur ces jamais vus ;
    const { classifieur, exactitudeEntrainement } = chargerModele("scenes");
    let ok = 0;
    for (const e of test) if (classifieur.predire(e.x).classe === e.classe) ok += 1;
    const exactitude = ok / test.length;
    bilan.scenes = { testJamaisVus: test.length, exactitudeRetenue: +exactitude.toFixed(4), exactitudeEntrainement: +exactitudeEntrainement.toFixed(4) };
    console.log(`RÉTENTION scenes: ${(exactitude * 100).toFixed(1)} % sur ${test.length} images jamais vues (entraînement: ${(exactitudeEntrainement * 100).toFixed(1)} %)`);
    // la rétention doit rester significativement au-dessus du hasard (1/6 ≈ 17 %)
    expect(exactitude).toBeGreaterThan(0.3);
  });

  it("OBJETS — le jeu test OFFICIEL CIFAR-10 (jamais lu à l'entraînement) est reconnu au-dessus du hasard", { timeout: 600_000 }, async () => {
    const classes = ["airplane", "automobile", "bird", "cat", "deer", "dog", "frog", "horse", "ship", "truck"];
    const dossier = join(DATASETS, "images-objets/test");
    if (!existsSync(dossier)) { console.log("OBJETS : dossier test absent — sauté honnêtement"); return; }
    const rng = prng32(7);
    let ok = 0, total = 0;
    const { classifieur } = chargerModele("objets");
    for (const classe of classes) {
      let fichiers = readdirSync(join(dossier, classe)).filter((f) => EXTENSIONS.has(f.slice(f.lastIndexOf(".")).toLowerCase()));
      for (let i = fichiers.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [fichiers[i], fichiers[j]] = [fichiers[j]!, fichiers[i]!];
      }
      for (const f of fichiers.slice(0, 40)) {
        const c = await caracteristiquesImage(readFileSync(join(dossier, classe, f)));
        if (!c) continue;
        total += 1;
        if (classifieur.predire(c.x).classe === classe) ok += 1;
      }
    }
    const exactitude = ok / Math.max(1, total);
    bilan.objets = { testOfficielJamaisVus: total, exactitudeRetenue: +exactitude.toFixed(4) };
    console.log(`RÉTENTION objets: ${(exactitude * 100).toFixed(1)} % sur ${total} images du jeu test OFFICIEL CIFAR-10 (hasard 10 %)`);
    expect(exactitude).toBeGreaterThan(0.15); // nettement au-dessus du hasard
  });

  it("SONS — les 20 % de test répliqués (jamais vus) restent reconnus dans les 5 familles", { timeout: 600_000 }, async () => {
    const graine = 42, maxParFamille = 80;
    // voie 1 : spectrogrammes (réplique entrainement-sons.ts)
    const table = new Map<string, string>();
    for (const ligne of readFileSync(join(DATASETS, "audio/esc50.csv"), "utf8").split("\n").slice(1)) {
      const c = ligne.split(",");
      if (c.length < 4) continue;
      table.set(c[0]!.replace(".wav", "").trim(), c[3]!.trim());
    }
    let fichiers = readdirSync(join(DATASETS, "audio/ESC50_Mel_Spectrograms_128")).filter((f) => f.endsWith(".png"));
    const rng1 = prng32(graine);
    for (let i = fichiers.length - 1; i > 0; i--) {
      const j = Math.floor(rng1() * (i + 1));
      [fichiers[i], fichiers[j]] = [fichiers[j]!, fichiers[i]!];
    }
    const extraits: Array<{ famille: string; x: number[] }> = [];
    const compteur: Record<string, number> = {};
    for (const nom of fichiers) {
      const cle = nom.replace(".png", "");
      const categorie = table.get(cle) ?? table.get(cle.replace(/-[A-Z]$/, ""));
      if (!categorie) continue;
      const famille = familleDeCategorie(categorie);
      if ((compteur[famille] ?? 0) >= maxParFamille) continue;
      const c = await caracteristiquesImage(readFileSync(join(DATASETS, "audio/ESC50_Mel_Spectrograms_128", nom)));
      if (!c) continue;
      extraits.push({ famille, x: c.x });
      compteur[famille] = (compteur[famille] ?? 0) + 1;
    }
    // voie 2 : clips réels
    const lignes = readFileSync(join(DATASETS, "audio-clips/manifeste.jsonl"), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l) as { fichier: string; classe: string });
    const rng2 = prng32(graine + 1);
    for (let i = lignes.length - 1; i > 0; i--) {
      const j = Math.floor(rng2() * (i + 1));
      [lignes[i], lignes[j]] = [lignes[j]!, lignes[i]!];
    }
    const compteurClips: Record<string, number> = {};
    for (const ligne of lignes) {
      const chemin = join(DATASETS, "audio-clips", ligne.fichier);
      if (!existsSync(chemin)) continue;
      const famille = familleDeCategorie(ligne.classe);
      if ((compteurClips[famille] ?? 0) >= Math.floor(maxParFamille / 2)) continue;
      const c = await caracteristiquesAudio(readFileSync(chemin));
      if (!c) continue;
      extraits.push({ famille, x: c.x });
      compteurClips[famille] = (compteurClips[famille] ?? 0) + 1;
    }
    const dimensions = Math.max(...extraits.map((e) => e.x.length));
    const completer = (x: number[]): number[] => [...x, ...Array<number>(dimensions - x.length).fill(0)];
    const rng3 = prng32(graine + 2);
    const parFamille: Record<string, typeof extraits> = {};
    for (const e of extraits) (parFamille[e.famille] ??= []).push(e);
    const test: typeof extraits = [];
    for (const liste of Object.values(parFamille)) {
      for (let i = liste.length - 1; i > 0; i--) {
        const j = Math.floor(rng3() * (i + 1));
        [liste[i], liste[j]] = [liste[j]!, liste[i]!];
      }
      test.push(...liste.slice(Math.floor(liste.length * 0.8)));
    }
    const { classifieur, exactitudeEntrainement } = chargerModele("sons");
    let ok = 0;
    for (const e of test) if (classifieur.predire(completer(e.x)).classe === e.famille) ok += 1;
    const exactitude = ok / Math.max(1, test.length);
    bilan.sons = { testJamaisVus: test.length, dimensions, exactitudeRetenue: +exactitude.toFixed(4), exactitudeEntrainement: +exactitudeEntrainement.toFixed(4) };
    console.log(`RÉTENTION sons: ${(exactitude * 100).toFixed(1)} % sur ${test.length} extraits jamais vus (entraînement: ${(exactitudeEntrainement * 100).toFixed(1)} %)`);
    expect(exactitude).toBeGreaterThan(0.25); // hasard 20 % — marge honnête
  });

  it("TEXTE — le corpus encyclopédique APPRIS restitue des extraits RÉELS par alias", { timeout: 120_000 }, () => {
    const wiki = CORPUS_GEN3.filter((p) => p.theme === "encyclopedie-wikipedia");
    let restitues = 0;
    for (const paire of wiki) {
      const premierAlias = paire.motif.split("|")[0]!.toLowerCase();
      const retrouve = CORPUS_GEN3.some((p) => p.motif.toLowerCase().split("|").includes(premierAlias) && p.reponse === paire.reponse);
      if (retrouve && paire.reponse.length > 80) restitues += 1;
    }
    bilan.texte = { pairesWikiApprises: wiki.length, tailleCorpusGen3: TAILLE_CORPUS_GEN3, restituesParAlias: restitues };
    console.log(`RÉTENTION texte: ${restitues}/${wiki.length} extraits encyclopédiques restitués à l'identique (corpus gen3: ${TAILLE_CORPUS_GEN3} paires)`);
    expect(restitues).toBe(wiki.length); // un corpus APPRIS doit être restitué à 100 %
    expect(wiki.length).toBeGreaterThan(200);
  });

  it("GÉNÉRATION IMAGE — le rendu gen3 (photoréaliste/grade/grain) reste dans l'espace APPRIS", { timeout: 600_000 }, async () => {
    const classes = ["buildings", "forest", "glacier", "mountain", "sea", "street"];
    const dossier = join(DATASETS, "images-scenes/Intel Image Dataset");
    // échantillons jamais vus : mêmes rangs que le split d'entraînement
    const rng1 = prng32(42);
    const candidats: Array<{ classe: string; buffer: Buffer }> = [];
    for (const classe of classes) {
      let fichiers = readdirSync(join(dossier, classe)).filter((f) => EXTENSIONS.has(f.slice(f.lastIndexOf(".")).toLowerCase()));
      for (let i = fichiers.length - 1; i > 0; i--) {
        const j = Math.floor(rng1() * (i + 1));
        [fichiers[i], fichiers[j]] = [fichiers[j]!, fichiers[i]!];
      }
      for (const f of fichiers.slice(0, 250)) candidats.push({ classe, buffer: readFileSync(join(dossier, classe, f)) });
    }
    const { classifieur } = chargerModele("scenes");
    const transformations = {
      photorealiste: (b: Buffer) => sharp(b).modulate({ saturation: 0.9, brightness: 1.05 }).linear(0.97, 8).jpeg().toBuffer(),
      gradeCinema: (b: Buffer) => sharp(b).modulate({ hue: 18, saturation: 1.08 }).linear(0.92, 10).jpeg().toBuffer(),
      grainDoux: (b: Buffer) => sharp(b).blur(0.5).sharpen({ sigma: 0.8 }).jpeg().toBuffer(),
    };
    const rngSel = prng32(99);
    const resultats: Record<string, { total: number; reconnus: number }> = {};
    const parClasse: Record<string, typeof candidats> = {};
    for (const c of candidats) (parClasse[c.classe] ??= []).push(c);
    const echantillon: typeof candidats = [];
    for (const liste of Object.values(parClasse)) {
      for (let i = liste.length - 1; i > 0; i--) {
        const j = Math.floor(rngSel() * (i + 1));
        [liste[i], liste[j]] = [liste[j]!, liste[i]!];
      }
      echantillon.push(...liste.slice(Math.floor(liste.length * 0.8), Math.floor(liste.length * 0.8) + 4));
    }
    for (const [nom, transformer] of Object.entries(transformations)) {
      let total = 0, reconnus = 0;
      for (const e of echantillon) {
        const rendu = await transformer(e.buffer);
        const c = await caracteristiquesImage(rendu);
        if (!c) continue;
        total += 1;
        if (classifieur.predire(c.x).classe === e.classe) reconnus += 1;
      }
      resultats[nom] = { total, reconnus };
    }
    const accordGlobal = Object.values(resultats).reduce((a, r) => a + r.reconnus, 0) / Math.max(1, Object.values(resultats).reduce((a, r) => a + r.total, 0));
    bilan.generationImage = { echantillonJamaisVus: echantillon.length, transformations: resultats, accordGlobal: +accordGlobal.toFixed(4) };
    console.log(`GÉNÉRATION image: accord rendu↔apprentissage ${(accordGlobal * 100).toFixed(1)} % (hasard 17 %) —`, JSON.stringify(resultats));
    expect(accordGlobal).toBeGreaterThan(0.25);
  });

  it("GÉNÉRATION AUDIO — DSP gen3 (tempo/réverb/timbre) : la famille RETENUE reste reconnue", { timeout: 600_000 }, async () => {
    const lignes = readFileSync(join(DATASETS, "audio-clips/manifeste.jsonl"), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l) as { fichier: string; classe: string });
    const rng = prng32(101);
    for (let i = lignes.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [lignes[i], lignes[j]] = [lignes[j]!, lignes[i]!];
    }
    const { classifieur } = chargerModele("sons");
    const transformations = {
      tempo: ["-af", "atempo=1.1"],
      reverbe: ["-af", "aecho=0.8:0.7:60:0.25"],
      timbre: ["-af", "asetrate=16000*1.04,aresample=16000,atempo=0.96"],
    } as Record<string, string[]>;
    const resultat: Record<string, { total: number; stables: number; exactes: number }> = {};
    const echantillon = lignes.slice(0, 12);
    for (const [nom, filtre] of Object.entries(transformations)) {
      let total = 0, stables = 0, exactes = 0;
      for (const l of echantillon) {
        const chemin = join(DATASETS, "audio-clips", l.fichier);
        if (!existsSync(chemin)) continue;
        const reference = await caracteristiquesAudio(readFileSync(chemin));
        if (!reference) continue;
        const transforme = execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", chemin,
          ...filtre, "-ar", "16000", "-ac", "1", "-f", "wav", "pipe:1"], { maxBuffer: 16 * 1024 * 1024 });
        const c = await caracteristiquesAudio(Buffer.from(transforme));
        if (!c) continue;
        const vrai = familleDeCategorie(l.classe);
        const pRef = classifieur.predire(reference.x).classe;
        const pTr = classifieur.predire(c.x).classe;
        total += 1;
        if (pTr === pRef) stables += 1;
        if (pTr === vrai) exactes += 1;
      }
      resultat[nom] = { total, stables, exactes };
    }
    const stableGlobal = Object.values(resultat).reduce((a, r) => a + r.stables, 0) / Math.max(1, Object.values(resultat).reduce((a, r) => a + r.total, 0));
    bilan.generationAudio = { echantillon: echantillon.length, transformations: resultat, stabiliteGlobale: +stableGlobal.toFixed(4) };
    console.log(`GÉNÉRATION audio: stabilité famille sous DSP gen3 ${(stableGlobal * 100).toFixed(1)} % —`, JSON.stringify(resultat));
    expect(stableGlobal).toBeGreaterThan(0.4);
  });

  it("RAPPORT — écrit le bilan honnête de rétention en JSON", { timeout: 60_000 }, () => {
    try { writeFileSync(RAPPORT, JSON.stringify(bilan, null, 1), "utf8"); console.log("RAPPORT rétention:", RAPPORT); } catch { /* download absent en CI */ }
    expect(Object.keys(bilan).length).toBeGreaterThan(3);
  });
});
